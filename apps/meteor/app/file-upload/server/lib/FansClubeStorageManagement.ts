import { readFileSync } from 'fs';

import { db } from '../../../../server/database/utils';

import { FansClubeHttpStorageRepository } from './FansClubeHttpStorageRepository';
import type { StorageConfig } from './FansClubeObjectStorage';
import { FansClubeStorageRegistry, StorageCredentialVault } from './FansClubeStorageRegistry';
import { createFansClubeObjectStorage } from './createFansClubeObjectStorage';

type RoomStorageBinding = { _id: string; ownerId: string; storageId: string; updatedAt: Date };
const bindings = () => db.collection<RoomStorageBinding>('fansclube_room_storage_bindings');

const encryptionKeyPath = '/run/secrets/fansclube-storage-encryption.key';

/** Server-only management facade. The user ID must originate from a verified API session. */
export class FansClubeStorageManagement {
	constructor(private readonly repository: FansClubeHttpStorageRepository, private readonly registry: FansClubeStorageRegistry) {}

	static fromMountedSecrets(): FansClubeStorageManagement {
		const keyHex = readFileSync(encryptionKeyPath, 'utf8').trim();
		if (!/^[a-f0-9]{64}$/.test(keyHex)) {
			throw new Error('Storage encryption key invalid');
		}
		const repository = FansClubeHttpStorageRepository.fromMountedSecret();
		const registry = new FansClubeStorageRegistry(repository, new StorageCredentialVault(Buffer.from(keyHex, 'hex')), createFansClubeObjectStorage);
		return new FansClubeStorageManagement(repository, registry);
	}

	/** Internal media callers must independently authorize the session and room. */
	async resolveRoomOwner(roomId: string) {
		const ownerId = await this.repository.resolveRoomOwner(roomId);
		if (!ownerId) throw new Error('Room storage unavailable');
		return ownerId;
	}

	/** Playback only: a valid subscription is required whenever the FREE resolver denies access. */
	async authorizePlaybackOwner(roomId: string, userId: string): Promise<string> {
		try { return await this.resolveRoomOwner(roomId); } catch {
			return this.repository.resolveVipEntitlement(roomId, userId);
		}
	}

	async hasRoomStorageBinding(roomId: string): Promise<boolean> {
		return Boolean(await bindings().findOne({ _id: roomId }));
	}

	async resolveRoomStorage(roomId: string) {
		const ownerId = await this.resolveRoomOwner(roomId);
		const binding = await bindings().findOne({ _id: roomId });
		if (!binding || binding.ownerId !== ownerId) throw new Error('Room storage not explicitly configured');
		return { ownerId, ...(await this.registry.resolve(ownerId, binding.storageId)) };
	}

	private async authorizeRoomManagement(userId: string, botId: number, roomId: string) {
		const ownerId = await this.repository.resolveOwnerForAuthenticatedUser(botId, userId);
		if (botId > 0 && roomId === 'bot_' + botId) return ownerId;
		if (await this.repository.resolveManagedRoomOwner(roomId) !== ownerId) throw new Error('Room management denied');
		return ownerId;
	}

	async listRoomStorage(userId: string, botId: number, roomId: string) {
		const ownerId = await this.authorizeRoomManagement(userId, botId, roomId);
		const list = await this.registry.list(ownerId);
		const binding = await bindings().findOne({ _id: roomId });
		if (binding && binding.ownerId !== ownerId) throw new Error('Room storage ownership conflict');
		return { ...list, selectedId: binding?.storageId };
	}

	async selectRoomStorage(userId: string, botId: number, roomId: string, storageId: string) {
		const ownerId = await this.authorizeRoomManagement(userId, botId, roomId);
		const list = await this.registry.list(ownerId);
		if (!list.records.some(record => record.id === storageId)) throw new Error('Storage not found');
		await bindings().updateOne({ _id: roomId, ownerId }, { $set: { storageId, updatedAt: new Date() }, $setOnInsert: { ownerId } }, { upsert: true });
	}

	async resolveMediaStorage(ownerId: string, storageId: string) {
		return this.registry.resolve(ownerId, storageId);
	}

	async list(authenticatedUserId: string, botId: number) {
		const ownerId = await this.repository.resolveOwnerForAuthenticatedUser(botId, authenticatedUserId);
		return this.registry.list(ownerId);
	}

	async register(authenticatedUserId: string, botId: number, label: string, config: StorageConfig) {
		const ownerId = await this.repository.resolveOwnerForAuthenticatedUser(botId, authenticatedUserId);
		return this.registry.register(ownerId, label, config);
	}

	async setDefault(authenticatedUserId: string, botId: number, storageId: string): Promise<void> {
		const ownerId = await this.repository.resolveOwnerForAuthenticatedUser(botId, authenticatedUserId);
		await this.registry.setDefault(ownerId, storageId);
	}
}
