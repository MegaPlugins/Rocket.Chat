import type { IIntegration, INewIncomingIntegration, INewOutgoingIntegration } from '@rocket.chat/core-typings';
import { Integrations, IntegrationHistory, Rooms, Subscriptions, Users } from '@rocket.chat/models';
import { Random } from '@rocket.chat/random';
import {
	isIntegrationsCreateProps,
	isIntegrationsHistoryProps,
	isIntegrationsRemoveProps,
	isIntegrationsGetProps,
	isIntegrationsUpdateProps,
	isIntegrationsListProps,
} from '@rocket.chat/rest-typings';
import { escapeRegExp } from '@rocket.chat/string-helpers';
import { Accounts } from 'meteor/accounts-base';
import { Match, check } from 'meteor/check';
import { Meteor } from 'meteor/meteor';
import type { Filter } from 'mongodb';

import { checkUrlForSsrf } from '../../../lib/server/functions/checkUrlForSsrf';
import { checkUsernameAvailability } from '../../../lib/server/functions/checkUsernameAvailability';
import { getRoomByNameOrIdWithOptionToJoin } from '../../../lib/server/functions/getRoomByNameOrIdWithOptionToJoin';
import { addUsersToRoomMethod } from '../../../lib/server/methods/addUsersToRoom';
import { validateNameChars } from '../../../lib/server/functions/validateNameChars';
import { validateUsername } from '../../../lib/server/functions/validateUsername';
import { getURL } from '../../../utils/server/getURL';
import {
	mountIntegrationHistoryQueryBasedOnPermissions,
	mountIntegrationQueryBasedOnPermissions,
} from '../../../integrations/server/lib/mountQueriesBasedOnPermission';
import { addIncomingIntegration } from '../../../integrations/server/methods/incoming/addIncomingIntegration';
import { deleteIncomingIntegration } from '../../../integrations/server/methods/incoming/deleteIncomingIntegration';
import { addOutgoingIntegration } from '../../../integrations/server/methods/outgoing/addOutgoingIntegration';
import { deleteOutgoingIntegration } from '../../../integrations/server/methods/outgoing/deleteOutgoingIntegration';
import { assertFansClubeBotCredential } from '../../../integrations/server/lib/assertFansClubeBotIdentity';
import { API } from '../api';
import { getPaginationItems } from '../helpers/getPaginationItems';
import { findOneIntegration } from '../lib/integrations';

const assertProvisionedBotCredentialIfNeeded = async (userId: string): Promise<void> => {
	const user = await Users.findOneById(userId, { projection: { roles: 1 } });
	if (user?.roles?.includes('bot')) {
		await assertFansClubeBotCredential(userId);
	}
};

const issueFansClubeBotCredential = async (botId: string): Promise<string> => {
	const stampedToken = await Accounts._generateStampedLoginToken();
	await Accounts._insertLoginToken(botId, stampedToken);
	return stampedToken.token;
};

const getOwnedFansClubeBot = async (ownerId: string, botId: string) => {
	const bot = await Users.findOne({
		_id: botId,
		fansclubeBotOwnerId: ownerId,
		roles: 'bot',
	}, { projection: { _id: 1, username: 1, name: 1, roles: 1, fansclubeBotOwnerId: 1, active: 1 } });

	if (!bot) {
		throw new Meteor.Error('error-fansclube-bot-not-owned', 'Bot not found or not owned by the authenticated user.');
	}
	return bot;
};

// Create an independent Rocket.Chat bot identity. The credential is returned once.
API.v1.addRoute(
	'fansclube.bots.create',
	{ authRequired: true, rateLimiterOptions: { numRequestsAllowed: 10, intervalTimeInMS: 60000 } },
	{
		async post() {
			const requester = await Users.findOneById(this.userId, { projection: { _id: 1, roles: 1 } });
			if (!requester || requester.roles?.includes('bot') || !(requester.roles?.includes('user') || requester.roles?.includes('admin'))) {
				throw new Meteor.Error('error-fansclube-human-owner-required', 'Only a human account can own a provisioned bot.');
			}
			check(this.bodyParams, Match.ObjectIncluding({ username: String, name: String }));
			const username = this.bodyParams.username.trim().toLowerCase();
			const name = this.bodyParams.name.trim();
			if (!validateUsername(username) || username.length < 2 || username.length > 32 || !name || name.length > 80 || !validateNameChars(name)) {
				throw new Meteor.Error('error-invalid-bot-profile', 'Invalid bot username or display name.');
			}
			if (!(await checkUsernameAvailability(username))) {
				throw new Meteor.Error('error-username-already-in-use', 'The bot username is already in use.');
			}

			const botId = await Accounts.insertUserDoc(
				{ username, profile: { name } },
				{ globalRoles: ['bot'], active: true },
			);
			await Users.setName(botId, name);
			await Users.updateOne({ _id: botId }, { $set: { fansclubeBotOwnerId: this.userId } });
			const accessToken = await issueFansClubeBotCredential(botId);
			this.response.setHeader('Cache-Control', 'no-store');
			return API.v1.success({ bot: { _id: botId, username, name }, accessToken });
		},
	},
);

// The owner can list bot identities, but never retrieve an already-issued secret.
API.v1.addRoute(
	'fansclube.bots.list',
	{ authRequired: true },
	{
		async get() {
			const bots = await Users.find(
				{ fansclubeBotOwnerId: this.userId, roles: 'bot' },
				{ projection: { _id: 1, username: 1, name: 1, active: 1, createdAt: 1 }, sort: { createdAt: -1 } },
			).toArray();
			return API.v1.success({ bots });
		},
	},
);

// Rotation invalidates every previous login credential for this dedicated bot account.
API.v1.addRoute(
	'fansclube.bots.rotateCredential',
	{ authRequired: true, rateLimiterOptions: { numRequestsAllowed: 10, intervalTimeInMS: 60000 } },
	{
		async post() {
			check(this.bodyParams, Match.ObjectIncluding({ botId: String }));
			const bot = await getOwnedFansClubeBot(this.userId, this.bodyParams.botId);
			await Users.unsetLoginTokens(bot._id);
			const accessToken = await issueFansClubeBotCredential(bot._id);
			this.response.setHeader('Cache-Control', 'no-store');
			return API.v1.success({ bot: { _id: bot._id, username: bot.username }, accessToken });
		},
	},
);

// Revoke all bot-account login credentials. Webhook secrets remain separate credentials
// and must be revoked by removing their respective native integrations.
API.v1.addRoute(
	'fansclube.bots.revokeCredential',
	{ authRequired: true },
	{
		async post() {
			check(this.bodyParams, Match.ObjectIncluding({ botId: String }));
			const bot = await getOwnedFansClubeBot(this.userId, this.bodyParams.botId);
			await Users.unsetLoginTokens(bot._id);
			return API.v1.success({ revoked: true, botId: bot._id });
		},
	},
);

// The human owner can invite their own bot into a channel using normal room permissions.
API.v1.addRoute(
	'fansclube.bots.joinChannel',
	{ authRequired: true, rateLimiterOptions: { numRequestsAllowed: 30, intervalTimeInMS: 60000 } },
	{
		async post() {
			check(this.bodyParams, Match.ObjectIncluding({ botId: String, channel: String }));
			const bot = await getOwnedFansClubeBot(this.userId, this.bodyParams.botId);
			if (!bot.username) {
				throw new Meteor.Error('error-invalid-bot-identity', 'Bot username is unavailable.');
			}
			const channel = this.bodyParams.channel.trim().replace(/^#/, '');
			const room = await Rooms.findOneByIdOrName(channel);
			if (!room || room.t === 'd') {
				throw new Meteor.Error('error-invalid-room', 'A channel or private group is required.');
			}
			if (!(await Subscriptions.findOneByRoomIdAndUserId(room._id, this.userId, { projection: { _id: 1 } }))) {
				throw new Meteor.Error('error-owner-not-in-channel', 'The owner must already be a member of the channel.');
			}
			const owner = await Users.findOneById(this.userId, { projection: { _id: 1, username: 1 } });
			if (!owner?.username) {
				throw new Meteor.Error('error-invalid-user', 'Authenticated owner not found.');
			}
			await addUsersToRoomMethod(this.userId, { rid: room._id, users: [bot.username] }, owner);
			return API.v1.success({ joined: true, botId: bot._id, roomId: room._id, roomName: room.name });
		},
	},
);

const fansClubeIncomingScript = `class Script {
	process_incoming_request({ request }) {
		const payload = request && request.content;
		if (!payload || payload.protocol !== "fansclube.bot.ui.v1") return { error: "invalid-fansclube-protocol" };
		const message = payload.message;
		if (!message || typeof message !== "object") return { error: "invalid-fansclube-message" };
		const text = typeof message.text === "string" ? message.text.slice(0, 4000) : "";
		const source = Array.isArray(message.attachments) ? message.attachments.slice(0, 8) : [];
		const attachments = [];
		for (const item of source) {
			if (!item || typeof item !== "object") continue;
			const attachment = {};
			for (const key of ["color", "title", "text", "author_name", "author_icon", "thumb_url", "image_url"]) {
				if (typeof item[key] !== "string") continue;
				if (["author_icon", "thumb_url", "image_url"].includes(key) && !item[key].startsWith("https://")) continue;
				attachment[key] = item[key].slice(0, 2000);
			}
			if (Array.isArray(item.actions)) {
				attachment.actions = item.actions.slice(0, 8).filter((action) =>
					action && action.type === "button" &&
					typeof action.text === "string" && action.text.length > 0 && action.text.length <= 120 &&
					typeof action.msg === "string" && action.msg.length > 0 && action.msg.length <= 512
				).map((action) => ({ type: "button", text: action.text, msg: action.msg }));
			}
			if (attachment.text || attachment.title || attachment.actions?.length) attachments.push(attachment);
		}
		if (!text && attachments.length === 0) return { error: "empty-fansclube-message" };
		return { content: { text, attachments } };
	}
}`;

const fansClubeResponseScript = `class Script {
	prepare_outgoing_request({ request }) {
		// Ignore messages emitted by bots/integrations to prevent webhook feedback loops.
		if (request.data && request.data.bot) return false;
		return request;
	}
	process_outgoing_response({ response }) {
		if (!response) return false;
		// Leave non-2xx responses unhandled so Rocket.Chat native retry logic runs.
		if (response.status_code < 200 || response.status_code >= 300) return;
		let payload;
		try { payload = JSON.parse(response.content || ""); } catch (_error) { return false; }
		if (!payload || payload.protocol !== "fansclube.bot.ui.v1") return false;
		const message = payload.message;
		if (!message || typeof message !== "object") return false;
		const text = typeof message.text === "string" ? message.text.slice(0, 4000) : "";
		const source = Array.isArray(message.attachments) ? message.attachments.slice(0, 8) : [];
		const attachments = [];
		for (const item of source) {
			if (!item || typeof item !== "object") continue;
			const attachment = {};
			for (const key of ["color", "title", "text", "author_name", "author_icon", "thumb_url", "image_url"]) {
				if (typeof item[key] !== "string") continue;
				if (["author_icon", "thumb_url", "image_url"].includes(key) && !item[key].startsWith("https://")) continue;
				attachment[key] = item[key].slice(0, 2000);
			}
			if (Array.isArray(item.actions)) {
				attachment.actions = item.actions.slice(0, 8).filter((action) =>
					action && action.type === "button" &&
					typeof action.text === "string" && action.text.length > 0 && action.text.length <= 120 &&
					typeof action.msg === "string" && action.msg.length > 0 && action.msg.length <= 512
				).map((action) => ({ type: "button", text: action.text, msg: action.msg }));
			}
			if (attachment.text || attachment.title || attachment.actions?.length) attachments.push(attachment);
		}
		if (!text && attachments.length === 0) return false;
		return { content: { text, attachments } };
	}
}`;

const fansClubeResponseScript = `class Script {
	prepare_outgoing_request({ request }) {
		// Ignore messages emitted by bots/integrations to prevent webhook feedback loops.
		if (request.data && request.data.bot) return false;
		return request;
	}
	process_outgoing_response({ response }) {
		if (!response || response.status_code < 200 || response.status_code >= 300) return false;
		let payload;
		try { payload = JSON.parse(response.content || ""); } catch (_error) { return false; }
		if (!payload || payload.protocol !== "fansclube.bot.ui.v1") return false;
		const message = payload.message;
		if (!message || typeof message !== "object") return false;
		const text = typeof message.text === "string" ? message.text.slice(0, 4000) : "";
		const attachments = Array.isArray(message.attachments) ? message.attachments.slice(0, 8) : [];
		if (!text && attachments.length === 0) return false;
		return { content: { text, attachments } };
	}
}`;

// One call provisions the native Incoming + Outgoing pair for this bot and room.
API.v1.addRoute(
	'fansclube.bots.createIntegrationPair',
	{ authRequired: true, rateLimiterOptions: { numRequestsAllowed: 20, intervalTimeInMS: 60000 } },
	{
		async post() {
			check(this.bodyParams, Match.ObjectIncluding({ name: String, channel: String, providerUrl: String }));
			const bot = await Users.findOneById(this.userId, {
				projection: { _id: 1, username: 1, name: 1, roles: 1, fansclubeBotOwnerId: 1 },
			});
			if (!bot?.roles?.includes('bot') || !bot.fansclubeBotOwnerId || !bot.username) {
				throw new Meteor.Error('error-fansclube-bot-credential-required', 'Authenticate with a provisioned FansClube bot credential.');
			}

			const name = this.bodyParams.name.trim().slice(0, 80);
			const channel = this.bodyParams.channel.trim();
			if (!name || !channel.startsWith('#') || channel.length < 2 || channel.includes(',')) {
				throw new Meteor.Error('error-invalid-integration-pair', 'A name and one channel beginning with # are required.');
			}
			let providerUrl: URL;
			try {
				providerUrl = new URL(this.bodyParams.providerUrl);
			} catch (_error) {
				throw new Meteor.Error('error-invalid-provider-url', 'Invalid provider URL.');
			}
			if (
				providerUrl.protocol !== 'https:' ||
				providerUrl.username ||
				providerUrl.password ||
				(providerUrl.port && providerUrl.port !== '443') ||
				!(await checkUrlForSsrf(providerUrl.toString()))
			) {
				throw new Meteor.Error('error-invalid-provider-url', 'Provider URL must be a public HTTPS endpoint.');
			}

			const room = await getRoomByNameOrIdWithOptionToJoin({ user: bot, nameOrId: channel, joinChannel: true });
			if (!room || !(await Subscriptions.findOneByRoomIdAndUserId(room._id, bot._id, { projection: { _id: 1 } }))) {
				throw new Meteor.Error('error-fansclube-bot-not-in-channel', 'Invite the bot to this channel before creating its webhook pair.');
			}

			let incoming: Awaited<ReturnType<typeof addIncomingIntegration>> | undefined;
			try {
				incoming = await addIncomingIntegration(this.userId, {
					type: 'webhook-incoming',
					name,
					enabled: true,
					username: bot.username,
					channel,
					scriptEnabled: true,
					scriptEngine: 'isolated-vm',
					script: fansClubeIncomingScript,
					overrideDestinationChannelEnabled: false,
				});
				const outgoing = await addOutgoingIntegration(this.userId, {
					type: 'webhook-outgoing',
					name,
					enabled: true,
					username: bot.username,
					channel,
					urls: [providerUrl.toString()],
					event: 'sendMessage',
					triggerWords: ['!fc'],
					triggerWordAnywhere: false,
					token: Random.id(48),
					scriptEnabled: true,
					scriptEngine: 'isolated-vm',
					script: fansClubeResponseScript,
					retryFailedCalls: true,
					retryCount: 4,
					retryDelay: 'powers-of-ten',
				});
				this.response.setHeader('Cache-Control', 'no-store');
				return API.v1.success({
					bot: { _id: bot._id, username: bot.username },
					incoming: {
						integrationId: incoming._id,
						webhookUrl: getURL(`/hooks/${incoming._id}/${incoming.token}`, { full: true, cdn: false }),
					},
					outgoing: {
						integrationId: outgoing._id,
						secret: outgoing.token,
					},
				});
			} catch (error) {
				if (incoming?._id) {
					await deleteIncomingIntegration(incoming._id, this.userId);
				}
				throw error;
			}
		},
	},
);

API.v1.addRoute(
	'integrations.create',
	{ authRequired: true, validateParams: isIntegrationsCreateProps },
	{
		async post() {
			switch (this.bodyParams.type) {
				case 'webhook-outgoing':
					return API.v1.success({ integration: await addOutgoingIntegration(this.userId, this.bodyParams as INewOutgoingIntegration) });
				case 'webhook-incoming':
					return API.v1.success({ integration: await addIncomingIntegration(this.userId, this.bodyParams as INewIncomingIntegration) });
			}

			return API.v1.failure('Invalid integration type.');
		},
	},
);

API.v1.addRoute(
	'integrations.history',
	{
		authRequired: true,
		validateParams: isIntegrationsHistoryProps,
		permissionsRequired: {
			GET: { permissions: ['manage-outgoing-integrations', 'manage-own-outgoing-integrations'], operation: 'hasAny' },
		},
	},
	{
		async get() {
			const { userId, queryParams } = this;
			await assertProvisionedBotCredentialIfNeeded(userId);

			if (!queryParams.id || queryParams.id.trim() === '') {
				return API.v1.failure('Invalid integration id.');
			}

			const { id } = queryParams;
			const { offset, count } = await getPaginationItems(this.queryParams);
			const { sort, fields: projection, query } = await this.parseJsonQuery();
			const ourQuery = Object.assign(await mountIntegrationHistoryQueryBasedOnPermissions(userId, id), query);

			const { cursor, totalCount } = IntegrationHistory.findPaginated(ourQuery, {
				sort: sort || { _updatedAt: -1 },
				skip: offset,
				limit: count,
				projection,
			});

			const [history, total] = await Promise.all([cursor.toArray(), totalCount]);

			return API.v1.success({
				history,
				offset,
				items: history.length,
				count: history.length,
				total,
			});
		},
	},
);

API.v1.addRoute(
	'integrations.list',
	{
		authRequired: true,
		validateParams: isIntegrationsListProps,
		permissionsRequired: {
			GET: {
				permissions: [
					'manage-outgoing-integrations',
					'manage-own-outgoing-integrations',
					'manage-incoming-integrations',
					'manage-own-incoming-integrations',
				],
				operation: 'hasAny',
			},
		},
	},
	{
		async get() {
			await assertProvisionedBotCredentialIfNeeded(this.userId);
			const { offset, count } = await getPaginationItems(this.queryParams);
			const { sort, fields, query } = await this.parseJsonQuery();
			const { name, type } = this.queryParams;

			const filter = {
				...query,
				...(name ? { name: { $regex: escapeRegExp(name as string), $options: 'i' } } : {}),
				...(type ? { type } : {}),
			};

			const ourQuery = Object.assign(await mountIntegrationQueryBasedOnPermissions(this.userId), filter) as Filter<IIntegration>;

			const { cursor, totalCount } = Integrations.findPaginated(ourQuery, {
				sort: sort || { ts: -1 },
				skip: offset,
				limit: count,
				projection: fields,
			});

			const [integrations, total] = await Promise.all([cursor.toArray(), totalCount]);

			return API.v1.success({
				integrations,
				offset,
				items: integrations.length,
				count: integrations.length,
				total,
			});
		},
	},
);

API.v1.addRoute(
	'integrations.remove',
	{
		authRequired: true,
		validateParams: isIntegrationsRemoveProps,
		permissionsRequired: {
			POST: {
				permissions: [
					'manage-outgoing-integrations',
					'manage-own-outgoing-integrations',
					'manage-incoming-integrations',
					'manage-own-incoming-integrations',
				],
				operation: 'hasAny',
			},
		},
	},
	{
		async post() {
			await assertProvisionedBotCredentialIfNeeded(this.userId);
			const { bodyParams } = this;

			let integration: IIntegration | null = null;
			switch (bodyParams.type) {
				case 'webhook-outgoing':
					if (!bodyParams.target_url && !bodyParams.integrationId) {
						return API.v1.failure('An integrationId or target_url needs to be provided.');
					}

					if (bodyParams.target_url) {
						integration = await Integrations.findOne({ urls: bodyParams.target_url });
					} else if (bodyParams.integrationId) {
						integration = await Integrations.findOne({ _id: bodyParams.integrationId });
					}

					if (!integration) {
						return API.v1.failure('No integration found.');
					}

					const outgoingId = integration._id;

					await deleteOutgoingIntegration(outgoingId, this.userId);

					return API.v1.success({
						integration,
					});
				case 'webhook-incoming':
					check(
						bodyParams,
						Match.ObjectIncluding({
							integrationId: String,
						}),
					);

					integration = await Integrations.findOne({ _id: bodyParams.integrationId });

					if (!integration) {
						return API.v1.failure('No integration found.');
					}

					const incomingId = integration._id;
					await deleteIncomingIntegration(incomingId, this.userId);

					return API.v1.success({
						integration,
					});
				default:
					return API.v1.failure('Invalid integration type.');
			}
		},
	},
);

API.v1.addRoute(
	'integrations.get',
	{ authRequired: true, validateParams: isIntegrationsGetProps },
	{
		async get() {
			await assertProvisionedBotCredentialIfNeeded(this.userId);
			const { integrationId, createdBy } = this.queryParams;
			if (!integrationId) {
				return API.v1.failure('The query parameter "integrationId" is required.');
			}

			return API.v1.success({
				integration: await findOneIntegration({
					userId: this.userId,
					integrationId,
					createdBy,
				}),
			});
		},
	},
);

API.v1.addRoute(
	'integrations.update',
	{ authRequired: true, validateParams: isIntegrationsUpdateProps },
	{
		async put() {
			const { bodyParams } = this;

			let integration;
			switch (bodyParams.type) {
				case 'webhook-outgoing':
					if (bodyParams.target_url) {
						integration = await Integrations.findOne({ urls: bodyParams.target_url });
					} else if (bodyParams.integrationId) {
						integration = await Integrations.findOne({ _id: bodyParams.integrationId });
					}

					if (!integration) {
						return API.v1.failure('No integration found.');
					}

					await Meteor.callAsync('updateOutgoingIntegration', integration._id, bodyParams);

					return API.v1.success({
						integration: await Integrations.findOne({ _id: integration._id }),
					});
				case 'webhook-incoming':
					integration = await Integrations.findOne({ _id: bodyParams.integrationId });

					if (!integration) {
						return API.v1.failure('No integration found.');
					}

					await Meteor.callAsync('updateIncomingIntegration', integration._id, bodyParams);

					return API.v1.success({
						integration: await Integrations.findOne({ _id: integration._id }),
					});
				default:
					return API.v1.failure('Invalid integration type.');
			}
		},
	},
);
