import { createHmac, randomBytes } from 'node:crypto';

import type { IMessage, IRoom } from '@rocket.chat/core-typings';
import { Rooms, Subscriptions, Users } from '@rocket.chat/models';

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

type MessageEventContext = { room: IRoom };

type BotRegistryRecord = {
	_id: string;
	ownerId: string;
	botUserId: string;
	webhookUrl?: string;
	webhookSecret?: string;
	enabled: boolean;
	roomIds: string[];
};

type BotMessageEvent = {
	protocol: typeof PROTOCOL_VERSION;
	event_id: string;
	event_type: 'message.received';
	occurred_at: string;
	source: 'rocket.chat';
	workspace: { url: string | null };
	bot: { user_id: string; username: string | null; owner_user_id: string };
	conversation: { room_id: string; room_type: string; room_name: string | null; thread_id: string | null };
	message: { id: string; text: string; created_at: string | null };
	sender: { user_id: string; username: string | null };
};

const botRegistry = db.collection<BotRegistryRecord>('rocketchat_fansclube_bot_registry');

const isBotUser = (user: { roles?: string[]; type?: string } | null | undefined): boolean =>
	Boolean(user && (user.type === 'bot' || user.roles?.includes('bot')));

const signPayload = (webhookSecret: string, timestamp: string, body: string): string =>
	`sha256=${createHmac('sha256', webhookSecret).update(`${timestamp}.${body}`, 'utf8').digest('hex')}`;

async function deliverBotMessageEvent(record: BotRegistryRecord, event: BotMessageEvent, bot: any, room: IRoom): Promise<void> {
	if (!record.webhookUrl || !record.webhookSecret || !(await checkUrlForSsrf(record.webhookUrl))) {
		SystemLogger.warn('[FansClubeBot] Stored webhook URL failed destination validation.');
		return;
	}

	const body = JSON.stringify(event);
	const timestamp = Math.floor(Date.now() / 1000).toString();
	const signature = signPayload(record.webhookSecret, timestamp, body);
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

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
				'X-FansClube-Timestamp': timestamp,
				'X-FansClube-Signature': signature,
			},
			body,
		});

		if (!response.ok) {
			SystemLogger.warn(`[FansClubeBot] Webhook rejected: HTTP ${response.status}; event=${event.event_id}`);
			return;
		}

		const responseText = await response.text();
		if (!responseText || Buffer.byteLength(responseText, 'utf8') > MAX_RESPONSE_BYTES) {
			return;
		}

		let payload: unknown;
		try {
			payload = JSON.parse(responseText);
		} catch {
			SystemLogger.warn(`[FansClubeBot] Webhook returned invalid JSON; event=${event.event_id}`);
			return;
		}

		if (!payload || typeof payload !== 'object') {
			return;
		}
		const candidate = payload as { messages?: unknown; text?: unknown };
		const replies = Array.isArray(candidate.messages)
			? candidate.messages
			: typeof candidate.text === 'string'
				? [{ text: candidate.text }]
				: [];

		for (const reply of replies.slice(0, MAX_REPLY_MESSAGES)) {
			if (!reply || typeof reply !== 'object' || typeof (reply as { text?: unknown }).text !== 'string') {
				continue;
			}
			const text = (reply as { text: string }).text.trim();
			if (!text || text.length > MAX_REPLY_LENGTH) {
				continue;
			}
			await sendMessage(bot, { msg: text }, room);
		}
	} catch (error) {
		const reason = error instanceof Error && error.name === 'AbortError' ? 'timeout' : 'network_error';
		SystemLogger.warn(`[FansClubeBot] Webhook delivery failed: ${reason}; event=${event.event_id}`);
	} finally {
		clearTimeout(timeout);
	}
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

			const sender = await Users.findOneById(senderId, { projection: { username: 1, roles: 1, type: 1 } });
			if (isBotUser(sender)) {
				return;
			}

			for (const record of records) {
				const [bot, membership] = await Promise.all([
					Users.findOneById(record.botUserId, { projection: { username: 1, name: 1, roles: 1, type: 1, active: 1 } }),
					Subscriptions.findOneByRoomIdAndUserId(room._id, record.botUserId, { projection: { _id: 1 } }),
				]);
				if (!bot || bot.active !== true || !isBotUser(bot) || !membership || !record.webhookUrl || !record.webhookSecret) {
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
