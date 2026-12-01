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
