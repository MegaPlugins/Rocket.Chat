import { readFileSync } from 'fs';

import { FansClubeHttpStorageRepository } from './FansClubeHttpStorageRepository';
import type { StorageConfig } from './FansClubeObjectStorage';
import { FansClubeStorageRegistry, StorageCredentialVault } from './FansClubeStorageRegistry';
import { createFansClubeObjectStorage } from './createFansClubeObjectStorage';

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

	async resolveRoomStorage(roomId: string) {
		const ownerId = await this.resolveRoomOwner(roomId);
		return { ownerId, ...(await this.registry.resolve(ownerId)) };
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
