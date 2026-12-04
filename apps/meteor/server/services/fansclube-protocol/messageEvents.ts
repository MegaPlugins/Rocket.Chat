import { createHmac, randomBytes } from 'node:crypto';

import type { IMessage, IRoom } from '@rocket.chat/core-typings';
import { Users } from '@rocket.chat/models';

import { callbacks } from '../../../lib/callbacks';
import { SystemLogger } from '../../lib/logger/system';

const CALLBACK_ID = 'fansclube-protocol-message-received-v1';
const PROTOCOL_VERSION = 'fansclube.events.v1';
const REQUEST_TIMEOUT_MS = 8000;

type MessageEventContext = {
	room: IRoom;
	uid?: string;
};

type BotMessageEvent = {
	protocol: typeof PROTOCOL_VERSION;
	event_id: string;
	event_type: 'message.received';
	occurred_at: string;
	source: 'rocket.chat';
	workspace: {
		url: string | null;
	};
	bot: {
		user_id: string;
		username: string | null;
	};
	conversation: {
		room_id: string;
		type: 'direct';
		thread_id: string | null;
	};
	message: {
		id: string;
		text: string;
		created_at: string | null;
	};
	sender: {
		user_id: string;
		username: string | null;
	};
};

const getProtocolConfig = (): { endpoint: URL; secret: string } | undefined => {
	const endpointValue = process.env.FANSCLUBE_PROTOCOL_URL?.trim();
	const secret = process.env.FANSCLUBE_PROTOCOL_SECRET?.trim();

	if (!endpointValue && !secret) {
		return;
	}

	if (!endpointValue || !secret || secret.length < 32) {
		SystemLogger.error('[FansClubeProtocol] Configure FANSCLUBE_PROTOCOL_URL and FANSCLUBE_PROTOCOL_SECRET (minimum 32 characters).');
		return;
	}

	try {
		const endpoint = new URL(endpointValue);
		if (endpoint.protocol !== 'https:' && endpoint.hostname !== 'localhost' && endpoint.hostname !== '127.0.0.1') {
			SystemLogger.error('[FansClubeProtocol] The protocol endpoint must use HTTPS.');
			return;
		}
		return { endpoint, secret };
	} catch {
		SystemLogger.error('[FansClubeProtocol] FANSCLUBE_PROTOCOL_URL is not a valid URL.');
		return;
	}
};

const isBotUser = (user: { roles?: string[]; type?: string } | null | undefined): boolean =>
	Boolean(user && (user.type === 'bot' || user.roles?.includes('bot')));

const signPayload = (secret: string, timestamp: string, body: string): string =>
	`sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`, 'utf8').digest('hex')}`;

async function deliverBotMessageEvent(event: BotMessageEvent): Promise<void> {
	const config = getProtocolConfig();
	if (!config) {
		return;
	}

	const body = JSON.stringify(event);
	const timestamp = Math.floor(Date.now() / 1000).toString();
	const signature = signPayload(config.secret, timestamp, body);
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

	try {
		const response = await fetch(config.endpoint, {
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
			SystemLogger.warn(`[FansClubeProtocol] Delivery rejected: HTTP ${response.status}; event=${event.event_id}`);
		}
	} catch (error) {
		const reason = error instanceof Error && error.name === 'AbortError' ? 'timeout' : 'network_error';
		SystemLogger.warn(`[FansClubeProtocol] Delivery failed: ${reason}; event=${event.event_id}`);
	} finally {
		clearTimeout(timeout);
	}
}

/**
 * Forwards only messages sent by a human to a bot in a one-to-one DM.
 * Bot replies, group DMs, channels and messages without a configured endpoint
 * are deliberately excluded to prevent loops and accidental data disclosure.
 */
callbacks.add(
	'afterSaveMessage',
	(message: IMessage, { room }: MessageEventContext): void => {
		if (room.t !== 'd' || !Array.isArray(room.uids) || room.uids.length !== 2 || !message._id || !message.u?._id) {
			return;
		}

		const senderId = message.u._id;
		const botId = room.uids.find((userId) => userId !== senderId);
		if (!botId) {
			return;
		}

		void (async () => {
			const [sender, bot] = await Promise.all([
				Users.findOneById(senderId, { projection: { username: 1, roles: 1, type: 1 } }),
				Users.findOneById(botId, { projection: { username: 1, roles: 1, type: 1 } }),
			]);

			if (!bot || !isBotUser(bot) || isBotUser(sender)) {
				return;
			}

			const event: BotMessageEvent = {
				protocol: PROTOCOL_VERSION,
				event_id: randomBytes(16).toString('hex'),
				event_type: 'message.received',
				occurred_at: new Date().toISOString(),
				source: 'rocket.chat',
				workspace: {
					url: process.env.ROOT_URL || null,
				},
				bot: {
					user_id: botId,
					username: bot.username || null,
				},
				conversation: {
					room_id: room._id,
					type: 'direct',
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

			await deliverBotMessageEvent(event);
		})().catch(() => {
			SystemLogger.warn('[FansClubeProtocol] Could not prepare a bot message event.');
		});
	},
	callbacks.priority.MEDIUM,
	CALLBACK_ID,
);
