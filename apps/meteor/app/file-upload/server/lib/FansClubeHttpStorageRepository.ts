import { createHash, createHmac } from 'crypto';
import { readFileSync } from 'fs';
import { request } from 'https';

import { Users } from '@rocket.chat/models';

export type StoragePublic = {
	id: string;
	ownerId: string;
	label: string;
	provider: 'r2' | 's3';
	bucket: string;
	accountId?: string;
	region?: string;
};
export type StorageRecord = StoragePublic & { sealed: string };
export type StorageState = { revision: number; defaultId?: string; records: StorageRecord[] };
export interface StorageRepository {
	read(ownerId: string): Promise<StorageState>;
	compareAndSwap(ownerId: string, expectedRevision: number, next: StorageState): Promise<boolean>;
}

const endpoint = 'https://automatizzebot.com/api/StorageRegistryFansClube.api.php';
const audience = 'fansclube-storage-registry-v1';
const secretPath = '/run/secrets/fansclube-storage-internal.key';
const maxBody = 1100000;
const owner = (id: string): number => {
	if (!/^[1-9][0-9]{0,9}$/.test(id) || Number(id) > 2147483647) {
		throw new Error('Invalid storage owner');
	}
	return Number(id);
};

/** Internal transport only. Never forward a mobile caller's owner ID or HMAC headers. */
export class FansClubeHttpStorageRepository implements StorageRepository {
	private readonly key: Buffer;

	constructor(keyHex: string) {
		if (!/^[a-f0-9]{64}$/.test(keyHex)) {
			throw new Error('Storage internal key not configured');
		}
		this.key = Buffer.from(keyHex, 'hex');
	}

	/** Lazy initialization: importing this module must not require storage configuration. */
	static fromMountedSecret(): FansClubeHttpStorageRepository {
		return new FansClubeHttpStorageRepository(readFileSync(secretPath, 'utf8').trim());
	}

	private call(input: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }> {
		const body = JSON.stringify(input);
		if (Buffer.byteLength(body) > maxBody) {
			throw new Error('Storage registry request too large');
		}
		const timestamp = String(Math.floor(Date.now() / 1000));
		const signature = createHmac('sha256', this.key)
			.update(audience + '\nPOST\n' + timestamp + '\n' + createHash('sha256').update(body).digest('hex'))
			.digest('hex');

		return new Promise((resolve, reject) => {
			const fail = (): void => reject(new Error('Storage registry unavailable'));
			const req = request(
				endpoint,
				{
					method: 'POST',
					rejectUnauthorized: true,
					headers: {
						'Content-Type': 'application/json',
						Accept: 'application/json',
						'Content-Length': Buffer.byteLength(body),
						'X-FC-Storage-Timestamp': timestamp,
						'X-FC-Storage-Signature': signature,
					},
				},
				(res) => {
					const status = res.statusCode ?? 0;
					if (![200, 403, 409].includes(status) || !/^application\/json(?:\s*;|$)/i.test(res.headers['content-type'] ?? '')) {
						res.destroy();
						fail();
						return;
					}
					const chunks: Buffer[] = [];
					let size = 0;
					res.on('data', (chunk: Buffer) => {
						size += chunk.length;
						if (size > maxBody) {
							res.destroy();
							fail();
							return;
						}
						chunks.push(chunk);
					});
					res.on('error', fail);
					res.on('aborted', fail);
					res.on('end', () => {
						try {
							const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
							if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
								throw new Error('Invalid response');
							}
							resolve({ status, body: parsed });
						} catch {
							fail();
						}
					});
				},
			);
			const deadline = setTimeout(() => req.destroy(new Error('timeout')), 15000);
			req.on('close', () => clearTimeout(deadline));
			req.on('error', fail);
			req.end(body);
		});
	}

	/** Only pass the ID of the authenticated session, never a user ID from request parameters. */
	async resolveOwnerForAuthenticatedUser(botId: number, authenticatedUserId: string): Promise<string> {
		if (!Number.isInteger(botId) || botId < 0 || botId > 2147483647 || !/^[A-Za-z0-9_-]{1,128}$/.test(authenticatedUserId)) {
			throw new Error('Storage owner denied');
		}
		const user = await Users.findOneById(authenticatedUserId, {
			projection: { _id: 1, active: 1, type: 1, username: 1, emails: 1, roles: 1 },
		});
		if (
			!user || user._id !== authenticatedUserId || !user.active || user.type !== 'user' || !user.username ||
			!user.roles.includes('user') || user.roles.includes('bot') || /^fansclube_(?:bot_)?[0-9]+$/i.test(user.username)
		) {
			throw new Error('Storage owner denied');
		}
		const emails = [...new Set((user.emails ?? [])
			.filter((email) => email.verified === true && typeof email.address === 'string')
			.map((email) => email.address.trim().toLowerCase()))];
		if (emails.length !== 1 || !emails[0] || emails[0].length > 254) {
			throw new Error('Storage owner denied');
		}
		const { status, body } = await this.call({
			action: 'resolve_owner',
			bot_id: botId,
			user_id: user._id,
			username: user.username,
			verified_email: emails[0],
		});
		if (status !== 200 || body.ok !== true || typeof body.owner_id !== 'number' || !Number.isInteger(body.owner_id) ||
			body.owner_id < 1 || body.owner_id > 2147483647) {
			throw new Error('Storage owner denied');
		}
		return String(body.owner_id);
	}

	/** Server-derived room ID only. Missing or inconsistent upstream responses fail closed. */
	async resolveRoomOwner(roomId: string): Promise<string | null> {
		if (!/^[A-Za-z0-9_-]{1,128}$/.test(roomId)) throw new Error('Invalid storage room');
		const { status, body } = await this.call({ action: 'resolve_room_owner', room_id: roomId });
		if (status !== 200 || body.ok !== true) throw new Error('Storage room unavailable');
		if (body.mapped === false && body.owner_id === undefined) return null;
		if (body.mapped !== true || typeof body.owner_id !== 'number' || !Number.isInteger(body.owner_id) ||
			body.owner_id < 1 || body.owner_id > 2147483647) throw new Error('Invalid storage room response');
		return String(body.owner_id);
	}

	/** Management-only mapping; does not grant media access or VIP entitlement. */
	async resolveManagedRoomOwner(roomId: string): Promise<string | null> {
		if (!/^[A-Za-z0-9_-]{1,128}$/.test(roomId)) throw new Error('Invalid storage room');
		const { status, body } = await this.call({ action: 'resolve_managed_room_owner', room_id: roomId });
		if (status !== 200 || body.ok !== true) throw new Error('Storage room unavailable');
		if (body.mapped === false && body.owner_id === undefined) return null;
		if (body.mapped !== true || typeof body.owner_id !== 'number' || !Number.isInteger(body.owner_id) ||
			body.owner_id < 1 || body.owner_id > 2147483647) throw new Error('Invalid storage room response');
		return String(body.owner_id);
	}

	async resolveVipEntitlement(roomId: string, userId: string): Promise<string> {
		if (!/^[A-Za-z0-9_-]{1,128}$/.test(roomId) || !/^[A-Za-z0-9_-]{1,128}$/.test(userId)) throw new Error('Invalid media identity');
		const { status, body } = await this.call({ action: 'resolve_vip_entitlement', room_id: roomId, user_id: userId });
		if (status !== 200 || body.ok !== true || typeof body.owner_id !== 'number' || !Number.isInteger(body.owner_id) || body.owner_id < 1 || body.owner_id > 2147483647) throw new Error('VIP entitlement denied');
		return String(body.owner_id);
	}

	async read(ownerId: string): Promise<StorageState> {
		const { status, body } = await this.call({ action: 'get', owner_id: owner(ownerId) });
		const state = body.state as StorageState;
		if (status !== 200 || body.ok !== true || !state || !Number.isInteger(state.revision) || state.revision < 0 ||
			state.revision > 4294967295 || !Array.isArray(state.records) ||
			state.records.some((record) => !record || record.ownerId !== ownerId || typeof record.sealed !== 'string')) {
			throw new Error('Invalid storage registry response');
		}
		return state;
	}

	async compareAndSwap(ownerId: string, expectedRevision: number, next: StorageState): Promise<boolean> {
		if (!Number.isInteger(expectedRevision) || expectedRevision < 0 || expectedRevision >= 4294967295 ||
			next.revision !== expectedRevision + 1 || !Array.isArray(next.records) || next.records.some((record) => record.ownerId !== ownerId)) {
			throw new Error('Invalid storage registry transition');
		}
		const { status, body } = await this.call({
			action: 'set',
			owner_id: owner(ownerId),
			expected_revision: expectedRevision,
			state: next,
		});
		if (status === 409 && body.ok === false && body.error === 'revision_conflict_or_owner_unavailable') {
			return false;
		}
		if (status !== 200 || body.ok !== true) {
			throw new Error('Invalid storage registry response');
		}
		return true;
	}
}
