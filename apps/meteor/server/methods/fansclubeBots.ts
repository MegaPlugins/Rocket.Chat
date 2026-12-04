import { createHash, randomBytes } from 'node:crypto';

import { Rooms, Subscriptions, Users } from '@rocket.chat/models';
import { Accounts } from 'meteor/accounts-base';
import { check } from 'meteor/check';
import { Meteor } from 'meteor/meteor';

import { hasPermissionAsync } from '../../app/authorization/server/functions/hasPermission';
import { addUserToRoom } from '../../app/lib/server/functions/addUserToRoom';
import { checkUrlForSsrf } from '../../app/lib/server/functions/checkUrlForSsrf';
import { checkUsernameAvailability } from '../../app/lib/server/functions/checkUsernameAvailability';
import { removeUserFromRoom } from '../../app/lib/server/functions/removeUserFromRoom';
import { addUserRolesAsync } from '../lib/roles/addUserRoles';
import { db } from '../database/utils';

type BotRegistryRecord = {
	_id: string;
	ownerId: string;
	botUserId: string;
	webhookUrl?: string;
	webhookSecret?: string;
	accessTokenHash?: string;
	accessTokenPrefix?: string;
	pendingOwnerId?: string;
	ownershipTransferRequestedAt?: Date;
	enabled: boolean;
	roomIds: string[];
	createdAt: Date;
	updatedAt: Date;
};

const botRegistry = db.collection<BotRegistryRecord>('rocketchat_fansclube_bot_registry');
void botRegistry.createIndex({ botUserId: 1 }, { unique: true });
void botRegistry.createIndex({ ownerId: 1, createdAt: -1 });
void botRegistry.createIndex({ enabled: 1, roomIds: 1 });


const createBotAccessToken = (): { token: string; hash: string; prefix: string } => {
	const token = `fcb_${randomBytes(32).toString('base64url')}`;
	return { token, hash: createHash('sha256').update(token).digest('hex'), prefix: token.slice(0, 12) };
};

const requireUser = (): string => {
	const userId = Meteor.userId();
	if (!userId) {
		throw new Meteor.Error('error-invalid-user', 'Authentication required');
	}
	return userId;
};

const requireOwnedBot = async (ownerId: string, botUserId: string): Promise<BotRegistryRecord> => {
	const record = await botRegistry.findOne({ _id: botUserId, ownerId });
	if (!record) {
		throw new Meteor.Error('error-not-allowed', 'This bot does not belong to the current account');
	}
	return record;
};

Meteor.methods({
	/**
	 * Creates a Rocket.Chat bot identity owned by the current account.
	 * The generated password is never returned and cannot be used by the owner.
	 */
	async 'fansclubeBots.create'(name: string, username: string) {
		const ownerId = requireUser();
		check(name, String);
		check(username, String);

		const normalizedName = name.trim();
		const normalizedUsername = username.trim().toLowerCase();
		if (normalizedName.length < 2 || normalizedName.length > 80) {
			throw new Meteor.Error('error-invalid-name', 'Bot name must contain between 2 and 80 characters');
		}
		if (!/^[a-z0-9][a-z0-9._-]{2,30}$/.test(normalizedUsername)) {
			throw new Meteor.Error('error-invalid-username', 'Bot username must contain 3 to 31 lowercase letters, numbers, dots, underscores or hyphens');
		}
		if (!(await checkUsernameAvailability(normalizedUsername))) {
			throw new Meteor.Error('error-field-unavailable', 'This bot username is already in use');
		}

		const accessToken = createBotAccessToken();
		const botUserId = await Accounts.createUserAsync({
			username: normalizedUsername,
			password: randomBytes(48).toString('hex'),
		});

		try {
			await addUserRolesAsync(botUserId, ['bot']);
			await Users.updateOne(
				{ _id: botUserId },
				{ $set: { type: 'bot', name: normalizedName, active: true } },
			);
			const now = new Date();
			await botRegistry.insertOne({
				_id: botUserId,
				ownerId,
				botUserId,
				accessTokenHash: accessToken.hash,
				accessTokenPrefix: accessToken.prefix,
				enabled: false,
				roomIds: [],
				createdAt: now,
				updatedAt: now,
			});
		} catch (error) {
			await Users.updateOne({ _id: botUserId }, { $set: { active: false } });
			throw error;
		}

		return { botUserId, name: normalizedName, username: normalizedUsername, accessToken: accessToken.token, enabled: false, webhookConfigured: false, roomIds: [] };
	},


	/**
	 * Rotates the API credential. The plaintext token is returned exactly once.
	 * Existing credentials stop working as soon as the hash is replaced.
	 */
	async 'fansclubeBots.rotateAccessToken'(botUserId: string) {
		const ownerId = requireUser();
		check(botUserId, String);
		await requireOwnedBot(ownerId, botUserId);
		const credential = createBotAccessToken();
		const result = await botRegistry.updateOne(
			{ _id: botUserId, ownerId },
			{ $set: { accessTokenHash: credential.hash, accessTokenPrefix: credential.prefix, updatedAt: new Date() } },
		);
		if (result.matchedCount !== 1) {
			throw new Meteor.Error('error-not-allowed', 'Bot ownership changed before the credential operation completed');
		}
		return { botUserId, accessToken: credential.token, tokenPrefix: credential.prefix };
	},

	/** Immediately invalidates the current API credential. */
	async 'fansclubeBots.revokeAccessToken'(botUserId: string) {
		const ownerId = requireUser();
		check(botUserId, String);
		await requireOwnedBot(ownerId, botUserId);
		const result = await botRegistry.updateOne(
			{ _id: botUserId, ownerId },
			{ $unset: { accessTokenHash: '', accessTokenPrefix: '' }, $set: { updatedAt: new Date() } },
		);
		if (result.matchedCount !== 1) {
			throw new Meteor.Error('error-not-allowed', 'Bot ownership changed before the credential operation completed');
		}
		return { botUserId, revoked: true };
	},

	/**
	 * The current owner proposes a transfer. The recipient must accept it
	 * while authenticated as the target account.
	 */
	async 'fansclubeBots.requestOwnershipTransfer'(botUserId: string, newOwnerId: string) {
		const ownerId = requireUser();
		check(botUserId, String);
		check(newOwnerId, String);
		if (ownerId === newOwnerId) {
			throw new Meteor.Error('error-invalid-user', 'The recipient is already the owner');
		}
		await requireOwnedBot(ownerId, botUserId);
		const recipient = await Users.findOneById(newOwnerId, { projection: { _id: 1, type: 1, active: 1 } });
		if (!recipient || recipient.type === 'bot' || recipient.active === false) {
			throw new Meteor.Error('error-invalid-user', 'The new owner account is not eligible');
		}
		await botRegistry.updateOne(
			{ _id: botUserId, ownerId },
			{ $set: { pendingOwnerId: newOwnerId, ownershipTransferRequestedAt: new Date(), updatedAt: new Date() } },
		);
		return { botUserId, transferPending: true };
	},

	/** Accepts a pending transfer and revokes credentials belonging to the former owner. */
	async 'fansclubeBots.acceptOwnershipTransfer'(botUserId: string) {
		const newOwnerId = requireUser();
		check(botUserId, String);
		const record = await botRegistry.findOne({ _id: botUserId, pendingOwnerId: newOwnerId });
		if (!record) {
			throw new Meteor.Error('error-not-allowed', 'No ownership transfer is pending for this account');
		}
		const result = await botRegistry.updateOne(
			{ _id: botUserId, ownerId: record.ownerId, pendingOwnerId: newOwnerId },
			{
				$set: { ownerId: newOwnerId, enabled: false, updatedAt: new Date() },
				$unset: {
					pendingOwnerId: '', ownershipTransferRequestedAt: '',
					accessTokenHash: '', accessTokenPrefix: '', webhookSecret: '',
				},
			},
		);
		if (result.modifiedCount !== 1) {
			throw new Meteor.Error('error-transfer-conflict', 'The bot ownership changed before this transfer could be completed');
		}
		return { botUserId, ownerId: newOwnerId, transferred: true, requiresNewCredentials: true };
	},

	/** The current owner may cancel a transfer before it is accepted. */
	async 'fansclubeBots.cancelOwnershipTransfer'(botUserId: string) {
		const ownerId = requireUser();
		check(botUserId, String);
		await requireOwnedBot(ownerId, botUserId);
		await botRegistry.updateOne(
			{ _id: botUserId, ownerId },
			{ $unset: { pendingOwnerId: '', ownershipTransferRequestedAt: '' }, $set: { updatedAt: new Date() } },
		);
		return { botUserId, transferPending: false };
	},

	async 'fansclubeBots.listMine'() {
		const ownerId = requireUser();
		const records = await botRegistry.find({ ownerId }).sort({ createdAt: -1 }).toArray();
		const botUsers = await Users.find({ _id: { $in: records.map((record) => record.botUserId) } }, {
			projection: { _id: 1, name: 1, username: 1, active: 1 },
		}).toArray();
		const byId = new Map(botUsers.map((user) => [user._id, user]));
		return records.map((record) => {
			const bot = byId.get(record.botUserId);
			return {
				botUserId: record.botUserId,
				name: bot?.name || '',
				username: bot?.username || '',
				active: bot?.active === true,
				enabled: record.enabled,
				webhookConfigured: Boolean(record.webhookUrl && record.webhookSecret),
				tokenConfigured: Boolean(record.accessTokenHash),
				tokenPrefix: record.accessTokenPrefix,
				ownershipTransferPending: Boolean(record.pendingOwnerId),
				roomIds: record.roomIds,
				createdAt: record.createdAt,
			};
		});
	},

	async 'fansclubeBots.configureWebhook'(botUserId: string, webhookUrl: string, webhookSecret: string) {
		const ownerId = requireUser();
		check(botUserId, String);
		check(webhookUrl, String);
		check(webhookSecret, String);
		await requireOwnedBot(ownerId, botUserId);

		let endpoint: URL;
		try {
			endpoint = new URL(webhookUrl.trim());
		} catch {
			throw new Meteor.Error('error-invalid-url', 'Invalid webhook URL');
		}
		if (webhookUrl.length > 2048 || endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.hash) {
			throw new Meteor.Error('error-invalid-url', 'Webhook must be an HTTPS URL without embedded credentials or fragment');
		}
		if (!(await checkUrlForSsrf(endpoint.toString()))) {
			throw new Meteor.Error('error-invalid-url', 'Webhook destination is not allowed');
		}
		if (!/^[A-Za-z0-9_-]{32,128}$/.test(webhookSecret)) {
			throw new Meteor.Error('error-invalid-webhook-secret', 'Webhook signing secret must contain 32 to 128 URL-safe characters');
		}

		await botRegistry.updateOne(
			{ _id: botUserId, ownerId },
			{ $set: { webhookUrl: endpoint.toString(), webhookSecret, enabled: true, updatedAt: new Date() } },
		);
		return { botUserId, enabled: true, webhookConfigured: true };
	},

	async 'fansclubeBots.setEnabled'(botUserId: string, enabled: boolean) {
		const ownerId = requireUser();
		check(botUserId, String);
		check(enabled, Boolean);
		const record = await requireOwnedBot(ownerId, botUserId);
		if (enabled && (!record.webhookUrl || !record.webhookSecret)) {
			throw new Meteor.Error('error-webhook-not-configured', 'Configure a webhook before enabling this bot');
		}
		await botRegistry.updateOne({ _id: botUserId, ownerId }, { $set: { enabled, updatedAt: new Date() } });
		return { botUserId, enabled };
	},

	async 'fansclubeBots.attachToRoom'(botUserId: string, roomId: string) {
		const ownerId = requireUser();
		check(botUserId, String);
		check(roomId, String);
		const record = await requireOwnedBot(ownerId, botUserId);
		const [room, bot, owner, ownerSubscription] = await Promise.all([
			Rooms.findOneById(roomId),
			Users.findOneById(botUserId),
			Users.findOneById(ownerId),
			Subscriptions.findOneByRoomIdAndUserId(roomId, ownerId),
		]);
		if (!room || !bot || bot.type !== 'bot' || !owner || !ownerSubscription) {
			throw new Meteor.Error('error-not-allowed', 'The owner must belong to the target channel and the bot must exist');
		}
		if (room.t !== 'c' && room.t !== 'p') {
			throw new Meteor.Error('error-invalid-room', 'Bots can only be attached to channels and groups');
		}
		if (!(await hasPermissionAsync(ownerId, 'add-user-to-joined-room', roomId))) {
			throw new Meteor.Error('error-not-allowed', 'You do not have permission to add members to this channel');
		}
		const existingBotMembership = await Subscriptions.findOneByRoomIdAndUserId(roomId, botUserId, { projection: { _id: 1 } });
		if (!existingBotMembership) {
			const result = await addUserToRoom(roomId, bot, { _id: owner._id, username: owner.username || '' });
			if (result !== true) {
				throw new Meteor.Error('error-bot-could-not-join', 'The channel rejected the bot membership');
			}
		}
		await botRegistry.updateOne(
			{ _id: botUserId, ownerId },
			{ $addToSet: { roomIds: roomId }, $set: { updatedAt: new Date() } },
		);
		return { botUserId, roomId, attached: true, enabled: record.enabled };
	},

	async 'fansclubeBots.detachFromRoom'(botUserId: string, roomId: string) {
		const ownerId = requireUser();
		check(botUserId, String);
		check(roomId, String);
		await requireOwnedBot(ownerId, botUserId);
		const [bot, owner] = await Promise.all([Users.findOneById(botUserId), Users.findOneById(ownerId)]);
		if (!bot || !owner) {
			throw new Meteor.Error('error-invalid-user', 'Bot not found');
		}
		await removeUserFromRoom(roomId, bot, { byUser: owner });
		await botRegistry.updateOne(
			{ _id: botUserId, ownerId },
			{ $pull: { roomIds: roomId }, $set: { updatedAt: new Date() } },
		);
		return { botUserId, roomId, detached: true };
	},

	async 'fansclubeBots.removeWebhook'(botUserId: string) {
		const ownerId = requireUser();
		check(botUserId, String);
		await requireOwnedBot(ownerId, botUserId);
		await botRegistry.updateOne(
			{ _id: botUserId, ownerId },
			{ $unset: { webhookUrl: '', webhookSecret: '' }, $set: { enabled: false, updatedAt: new Date() } },
		);
		return { botUserId, enabled: false, webhookConfigured: false };
	},
});
