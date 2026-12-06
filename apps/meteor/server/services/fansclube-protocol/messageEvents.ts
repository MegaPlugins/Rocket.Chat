import { randomBytes } from 'node:crypto';

import type { IMessage, IRoom } from '@rocket.chat/core-typings';
import { Rooms, Subscriptions, Users } from '@rocket.chat/models';
import { check } from 'meteor/check';
import { Meteor } from 'meteor/meteor';

import { cleanRoomHistory } from '../../../app/lib/server/functions/cleanRoomHistory';
import { checkUrlForSsrf } from '../../../app/lib/server/functions/checkUrlForSsrf';
import { sendMessage } from '../../../app/lib/server/functions/sendMessage';
import { callbacks } from '../../../lib/callbacks';
import { db } from '../../database/utils';
import { SystemLogger } from '../../lib/logger/system';

const CALLBACK_ID = 'fansclube-protocol-message-received-v2';
const PROTOCOL_VERSION = 'fansclube.events.v1';
const REQUEST_TIMEOUT_MS = 8000;
const MAX_RESPONSE_BYTES = 64 * 1024;
const MAX_REPLY_MESSAGES = 5;
const MAX_REPLY_LENGTH = 4000;
const MAX_ATTACHMENTS = 8;
const MAX_ATTACHMENT_ACTIONS = 8;

type MessageEventContext = { room: IRoom };

type BotRegistryRecord = {
	_id: string;
	ownerId: string;
	botUserId: string;
	webhookUrl?: string;
	accessTokenSecret?: string;
	enabled: boolean;
	roomIds: string[];
};

type BotMessageEvent = {
	protocol: typeof PROTOCOL_VERSION;
	event_id: string;
	event_type: 'message.received' | 'conversation.opened';
	occurred_at: string;
	source: 'rocket.chat';
	workspace: { url: string | null };
	bot: { user_id: string; username: string | null; owner_user_id: string };
	conversation: { room_id: string; room_type: string; room_name: string | null; thread_id: string | null };
	message: { id: string; text: string; created_at: string | null };
	sender: { user_id: string; username: string | null; locale?: string };
};

const botRegistry = db.collection<BotRegistryRecord>('rocketchat_fansclube_bot_registry');

const isBotUser = (user: { roles?: string[]; type?: string } | null | undefined): boolean =>
	Boolean(user && (user.type === 'bot' || user.roles?.includes('bot')));

async function deliverBotMessageEvent(record: BotRegistryRecord, event: BotMessageEvent, bot: any, room: IRoom): Promise<boolean> {
	if (!record.webhookUrl || !record.accessTokenSecret || !(await checkUrlForSsrf(record.webhookUrl))) {
		SystemLogger.warn('[FansClubeBot] Stored webhook URL failed destination validation.');
		return false;
	}

	const body = JSON.stringify(event);
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

	let delivered = false;
	try {
		const response = await fetch(record.webhookUrl, {
			method: 'POST',
			redirect: 'error',
			signal: controller.signal,
			headers: {
				'Content-Type': 'application/json',
				Accept: 'application/json',
				'X-FansClube-Protocol': PROTOCOL_VERSION,
				'X-FansClube-Event-Id': event.event_id,
				Authorization: `Bearer ${record.botUserId}:${record.accessTokenSecret}`,
			},
			body,
		});

		if (!response.ok) {
			SystemLogger.warn(`[FansClubeBot] Webhook rejected: HTTP ${response.status}; event=${event.event_id}`);
			return false;
		}

		const responseText = await response.text();
		if (!responseText || Buffer.byteLength(responseText, 'utf8') > MAX_RESPONSE_BYTES) {
			return false;
		}

		let payload: unknown;
		try {
			payload = JSON.parse(responseText);
		} catch {
			SystemLogger.warn(`[FansClubeBot] Webhook returned invalid JSON; event=${event.event_id}`);
			return false;
		}

		if (!payload || typeof payload !== 'object') {
			return false;
		}
		const candidate = payload as { messages?: unknown; text?: unknown; msg?: unknown };
		const replies = Array.isArray(candidate.messages)
			? candidate.messages
			: typeof candidate.msg === 'string' || typeof candidate.text === 'string'
				? [candidate]
				: [];

		const safeHttpsUrl = (value: unknown): value is string => {
			if (typeof value !== 'string' || value.length > 2048) {
				return false;
			}
			try {
				const url = new URL(value);
				return url.protocol === 'https:' && !url.username && !url.password && !url.hash;
			} catch {
				return false;
			}
		};

		for (const reply of replies.slice(0, MAX_REPLY_MESSAGES)) {
			if (!reply || typeof reply !== 'object') {
				continue;
			}
			const item = reply as { msg?: unknown; text?: unknown; attachments?: unknown };
			const text = (typeof item.msg === 'string' ? item.msg : typeof item.text === 'string' ? item.text : '').trim();
			if (text.length > MAX_REPLY_LENGTH) {
				continue;
			}

			const attachments: any[] = [];
			if (Array.isArray(item.attachments)) {
				for (const source of item.attachments.slice(0, MAX_ATTACHMENTS)) {
					if (!source || typeof source !== 'object') {
						continue;
					}
					const raw = source as Record<string, unknown>;
					const attachment: Record<string, unknown> = {};
					for (const field of ['title', 'text'] as const) {
						if (typeof raw[field] === 'string') {
							attachment[field] = (raw[field] as string).slice(0, field === 'title' ? 200 : 2000);
						}
					}
					for (const field of ['image_url', 'thumb_url', 'title_link', 'video_url'] as const) {
						if (safeHttpsUrl(raw[field])) {
							attachment[field] = raw[field];
						}
					}
					if (typeof raw.color === 'string' && /^#[a-f0-9]{6}$/i.test(raw.color)) {
						attachment.color = raw.color;
					}
					if (raw.button_alignment === 'horizontal' || raw.button_alignment === 'vertical') {
						attachment.button_alignment = raw.button_alignment;
					}

					const actions: Record<string, unknown>[] = [];
					if (Array.isArray(raw.actions)) {
						for (const sourceAction of raw.actions.slice(0, MAX_ATTACHMENT_ACTIONS)) {
							if (!sourceAction || typeof sourceAction !== 'object') {
								continue;
							}
							const action = sourceAction as Record<string, unknown>;
							if (action.type !== 'button' || typeof action.text !== 'string' || !action.text.trim() || action.text.length > 80) {
								continue;
							}
							if (safeHttpsUrl(action.url)) {
								actions.push({ type: 'button', text: action.text, url: action.url });
							} else if (
								typeof action.msg === 'string' &&
								action.msg.trim().length > 0 &&
								action.msg.length <= 1000 &&
								!/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(action.msg)
							) {
								actions.push({
									type: 'button',
									text: action.text,
									msg: action.msg,
									msg_processing_type: 'sendMessage',
								});
							}
						}
					}
					if (actions.length) {
						attachment.actions = actions;
					}
					if (Object.keys(attachment).length) {
						attachments.push(attachment);
					}
				}
			}

			if (!text && !attachments.length) {
				continue;
			}
			await sendMessage(bot, { msg: text, ...(attachments.length ? { attachments } : {}) }, room);
			delivered = true;
		}
	} catch (error) {
		const reason = error instanceof Error && error.name === 'AbortError' ? 'timeout' : 'network_error';
		SystemLogger.warn(`[FansClubeBot] Webhook delivery failed: ${reason}; event=${event.event_id}`);
	} finally {
		clearTimeout(timeout);
	}
	return delivered;
}

/**
 * Delivers human messages to each enabled bot explicitly installed in the room.
 * Ownership and webhook configuration live in the server-side registry; neither
 * the webhook URL nor its signing material is exposed to the Android client.
 */
callbacks.add(
	'afterSaveMessage',
	(message: IMessage, { room }: MessageEventContext): void => {
		if (!message._id || !message.u?._id || !['d', 'c', 'p'].includes(room.t)) {
			return;
		}

		const senderId = message.u._id;
		void (async () => {
			const query =
				room.t === 'd' && Array.isArray((room as any).uids)
					? { enabled: true, botUserId: { $in: (room as any).uids } }
					: { enabled: true, roomIds: room._id };
			const records = await botRegistry.find(query).toArray();
			if (!records.length) {
				return;
			}

			const sender = await Users.findOneById(senderId, { projection: { username: 1, roles: 1, type: 1, language: 1 } });
			if (isBotUser(sender)) {
				return;
			}

			for (const record of records) {
				const [bot, membership] = await Promise.all([
					Users.findOneById(record.botUserId, { projection: { username: 1, name: 1, roles: 1, type: 1, active: 1 } }),
					Subscriptions.findOneByRoomIdAndUserId(room._id, record.botUserId, { projection: { _id: 1 } }),
				]);
				if (!bot || bot.active !== true || !isBotUser(bot) || !membership || !record.webhookUrl || !record.accessTokenSecret) {
					continue;
				}

				const event: BotMessageEvent = {
					protocol: PROTOCOL_VERSION,
					event_id: randomBytes(16).toString('hex'),
					event_type: 'message.received',
					occurred_at: new Date().toISOString(),
					source: 'rocket.chat',
					workspace: { url: process.env.ROOT_URL || null },
					bot: {
						user_id: record.botUserId,
						username: bot.username || null,
						owner_user_id: record.ownerId,
					},
					conversation: {
						room_id: room._id,
						room_type: room.t,
						room_name: room.name || room.fname || null,
						thread_id: message.tmid || null,
					},
					message: {
						id: message._id,
						text: message.msg || '',
						created_at: message.ts?.toISOString?.() || null,
					},
					sender: {
						user_id: senderId,
						username: sender?.username || message.u.username || null,
						locale: sender?.language,
					},
				};

				await deliverBotMessageEvent(record, event, bot, room);
			}
		})().catch(() => {
			SystemLogger.warn('[FansClubeBot] Could not prepare a bot message event.');
		});
	},
	callbacks.priority.MEDIUM,
	CALLBACK_ID,
);

// An authenticated member opens a one-to-one conversation with a native bot.
// No synthetic user message is persisted and no provider-specific command is injected.
// Persistent per-conversation presentation state; never removed with message history.
const conversationState = db.collection<{
	_id: string;
	presented?: boolean;
	lock?: string;
	lockUntil?: Date;
	language?: 'pt' | 'en' | 'es';
	deviceLocale?: string;
}>('rocketchat_fansclube_bot_conversation_state');

async function resolveBotConversation(roomId: string, senderId: string) {
	const room = await Rooms.findOneById(roomId);
	const uids: string[] | undefined = room && room.t === 'd' ? (room as any).uids : undefined;
	if (!room || !Array.isArray(uids) || uids.length !== 2 || !uids.includes(senderId)) return;
	const botId = uids.find((id) => id !== senderId);
	if (!botId) return;
	const record = await botRegistry.findOne({ botUserId: botId, enabled: true });
	if (!record?.webhookUrl || !record.accessTokenSecret) return;
	const [sender, bot, senderMembership, botMembership] = await Promise.all([
		Users.findOneById(senderId), Users.findOneById(botId),
		Subscriptions.findOneByRoomIdAndUserId(roomId, senderId),
		Subscriptions.findOneByRoomIdAndUserId(roomId, botId),
	]);
	if (!sender || sender.active !== true || isBotUser(sender) || !bot || bot.active !== true || !isBotUser(bot) || !senderMembership || !botMembership) return;
	return { room, record, sender, bot, botId };
}

type ConversationOperation = 'open' | 'clear' | 'restart';

function normalizeDeviceLocale(value: unknown): string | undefined {
	if (typeof value !== 'string' || !/^[a-z]{2,3}(?:-[A-Z]{2})?$/i.test(value)) return undefined;
	return value.toLowerCase();
}

async function operateBotConversation(roomId: string, senderId: string | null, operation: ConversationOperation, deviceLocale?: string) {
	check(roomId, String);
	if (!senderId || !roomId || roomId.length > 256) throw new Meteor.Error('error-not-allowed');
	const context = await resolveBotConversation(roomId, senderId);
	if (!context) {
		if (operation === 'open') return { dispatched: false };
		throw new Meteor.Error('error-not-allowed');
	}
	const { room, record, sender, bot, botId } = context;
	const key = roomId + ':' + senderId;
	const lock = randomBytes(16).toString('hex');
	const now = new Date();
	try {
		await conversationState.updateOne(
			{ _id: key, $or: [{ lockUntil: { $exists: false } }, { lockUntil: { $lte: now } }] },
			{ $set: { lock, lockUntil: new Date(now.getTime() + 300000) }, $setOnInsert: { presented: false } },
			{ upsert: true },
		);
	} catch (error) {
		if ((error as { code?: number }).code !== 11000) throw error;
		if (operation === 'open') return { dispatched: false };
		throw new Meteor.Error('error-fansclube-conversation-busy');
	}
	try {
		const state = await conversationState.findOne({ _id: key, lock });
		if (!state) throw new Meteor.Error('error-fansclube-conversation-busy');
		const locale = normalizeDeviceLocale(deviceLocale) || state.deviceLocale || sender.language;
		if (normalizeDeviceLocale(deviceLocale)) {
			await conversationState.updateOne({ _id: key, lock }, { $set: { deviceLocale: normalizeDeviceLocale(deviceLocale) } });
		}
		if (operation === 'open' && state.presented) return { dispatched: false };
		let deleted = 0;
		if (operation !== 'open') {
			// Suppress automatic presentation even if the user reopens an empty DM.
			await conversationState.updateOne({ _id: key, lock }, { $set: { presented: true } });
			deleted = await cleanRoomHistory({
				rid: roomId, excludePinned: false, ignoreDiscussion: true, ignoreThreads: false,
			});
			if (operation === 'clear') return { dispatched: false, deleted };
			// A failed restart is recoverable by reopening the conversation.
			await conversationState.updateOne({ _id: key, lock }, { $set: { presented: false } });
		}
		const eventId = randomBytes(16).toString('hex');
		const event: BotMessageEvent = {
			protocol: PROTOCOL_VERSION, event_id: eventId, event_type: 'conversation.opened',
			occurred_at: new Date().toISOString(), source: 'rocket.chat', workspace: { url: process.env.ROOT_URL || null },
			bot: { user_id: botId, username: bot.username || null, owner_user_id: record.ownerId },
			conversation: { room_id: roomId, room_type: 'd', room_name: null, thread_id: null },
			message: { id: eventId, text: '', created_at: null },
			sender: { user_id: senderId, username: sender.username || null, locale },
		};
		const dispatched = await deliverBotMessageEvent(record, event, bot, room);
		if (dispatched) await conversationState.updateOne({ _id: key, lock }, { $set: { presented: true } });
		return { dispatched, deleted };
	} finally {
		await conversationState.updateOne({ _id: key, lock }, { $unset: { lock: '', lockUntil: '' } });
	}
}

Meteor.methods({
	async 'fansclubeBots.openConversation'(roomId: string, deviceLocale?: string) {
		return operateBotConversation(roomId, Meteor.userId(), 'open', deviceLocale);
	},
	async 'fansclubeBots.clearConversation'(roomId: string) {
		return operateBotConversation(roomId, Meteor.userId(), 'clear');
	},
	async 'fansclubeBots.restartConversation'(roomId: string) {
		return operateBotConversation(roomId, Meteor.userId(), 'restart');
	},
	async 'fansclubeBots.sendCommand'(roomId: string, command: string) {
		const senderId = Meteor.userId();
		check(roomId, String);
		check(command, String);
		if (!senderId) throw new Meteor.Error('error-not-allowed');
		const context = await resolveBotConversation(roomId, senderId);
		if (!context || command.length > 300) throw new Meteor.Error('error-not-allowed');
		const text = command.trim();
		const allowed = /^!fc\s+(?:(?:[1-9][0-9]{0,9})\s+)?(?:start(?::[A-Z]{2}:(?:pt|en|es))?|menu(?::[A-Z]{2}:(?:pt|en|es))?|help(?::[A-Z]{2}:(?:pt|en|es))?|plans?(?::[A-Z]{2}:(?:pt|en|es))?|lang:(?:pt|en|es)(?::[A-Z]{2})?|country:[A-Z]{2}(?::(?:pt|en|es))?|plan:[1-9][0-9]*:[1-9][0-9]*:[A-Z]{2}:(?:pt|en|es)|pix:[1-9][0-9]*:[1-9][0-9]*:[A-Z]{2}:(?:pt|en|es)|card:[1-9][0-9]*:[A-Z]{2}:(?:pt|en|es)|status:[A-Za-z0-9_-]{1,255}(?::[A-Z]{2}:(?:pt|en|es))?|support(?::(?:pt|en|es)(?::[A-Z]{2})?)?|subscription(?::[A-Z]{2}:(?:pt|en|es))?)$/i;
		if (!allowed.test(text)) throw new Meteor.Error('error-not-allowed');
		const key = roomId + ':' + senderId;
		const languageMatch = /\blang:(pt|en|es)\b/i.exec(text);
		if (languageMatch) {
			await conversationState.updateOne({ _id: key }, { $set: { language: languageMatch[1].toLowerCase() as 'pt' | 'en' | 'es' } }, { upsert: true });
		}
		const savedState = await conversationState.findOne({ _id: key });
		const { record, sender, bot, botId } = context;
		const locale = savedState?.deviceLocale || sender.language;
		const dispatchedText = text;
		const eventId = randomBytes(16).toString('hex');
		const event: BotMessageEvent = {
			protocol: PROTOCOL_VERSION,
			event_id: eventId,
			event_type: 'message.received',
			occurred_at: new Date().toISOString(),
			source: 'rocket.chat',
			workspace: { url: process.env.ROOT_URL || null },
			bot: { user_id: botId, username: bot.username || null, owner_user_id: record.ownerId },
			conversation: { room_id: roomId, room_type: 'd', room_name: null, thread_id: null },
			message: { id: eventId, text: dispatchedText, created_at: null },
			sender: { user_id: senderId, username: sender.username || null, locale },
		};
		const dispatched = await deliverBotMessageEvent(record, event, bot, context.room);
		if (!dispatched) throw new Meteor.Error('error-fansclube-webhook-delivery-failed');
		return { dispatched: true };
	},

});
