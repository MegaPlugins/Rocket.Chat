import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'crypto';

import type { StoragePublic, StorageRecord, StorageRepository, StorageState } from './FansClubeHttpStorageRepository';
import type { FansClubeObjectStorage, StorageConfig } from './FansClubeObjectStorage';

export type StorageBuilder = (config: StorageConfig, ownerId: string) => FansClubeObjectStorage;

const aad = (record: StoragePublic): Buffer =>
	Buffer.from(JSON.stringify([record.ownerId, record.id, record.provider, record.bucket, record.accountId ?? '', record.region ?? '']));

const publicRecord = (record: StorageRecord): StoragePublic => ({
	id: record.id, ownerId: record.ownerId, label: record.label, provider: record.provider, bucket: record.bucket,
	...(record.provider === 'r2' ? { accountId: record.accountId } : { region: record.region }),
});

export class StorageCredentialVault {
	private readonly key: Buffer;

	constructor(key: Buffer) {
		if (key.length !== 32) {
			throw new Error('Storage encryption key invalid');
		}
		this.key = Buffer.from(key);
	}

	seal(record: StoragePublic, config: StorageConfig): string {
		const iv = randomBytes(12);
		const cipher = createCipheriv('aes-256-gcm', this.key, iv);
		cipher.setAAD(aad(record));
		const data = Buffer.concat([cipher.update(JSON.stringify({
			accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey,
		}), 'utf8'), cipher.final()]);
		return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join('.');
	}

	open(record: StorageRecord): StorageConfig {
		try {
			const parts = record.sealed.split('.');
			if (parts.length !== 4 || parts[0] !== 'v1') {
				throw new Error('Invalid envelope');
			}
			const iv = Buffer.from(parts[1], 'base64');
			const tag = Buffer.from(parts[2], 'base64');
			if (iv.length !== 12 || tag.length !== 16) {
				throw new Error('Invalid envelope');
			}
			const decipher = createDecipheriv('aes-256-gcm', this.key, iv);
			decipher.setAAD(aad(record));
			decipher.setAuthTag(tag);
			const credentials = JSON.parse(Buffer.concat([decipher.update(Buffer.from(parts[3], 'base64')), decipher.final()]).toString('utf8'));
			if (typeof credentials.accessKeyId !== 'string' || typeof credentials.secretAccessKey !== 'string') {
				throw new Error('Invalid credentials');
			}
			return { provider: record.provider, bucket: record.bucket, accountId: record.accountId, region: record.region,
				accessKeyId: credentials.accessKeyId, secretAccessKey: credentials.secretAccessKey };
		} catch {
			throw new Error('Storage credentials unavailable');
		}
	}
}

/** Internal registry. Do not accept owner IDs directly from public requests. */
export class FansClubeStorageRegistry {
	constructor(private readonly repository: StorageRepository, private readonly vault: StorageCredentialVault, private readonly build: StorageBuilder) {}

	private async state(ownerId: string): Promise<StorageState> {
		if (!/^[1-9][0-9]{0,9}$/.test(ownerId) || Number(ownerId) > 2147483647) {
			throw new Error('Invalid owner');
		}
		const state = await this.repository.read(ownerId);
		if (state.records.some((record) => record.ownerId !== ownerId)) {
			throw new Error('Storage ownership mismatch');
		}
		return state;
	}

	private async write(ownerId: string, change: (state: StorageState) => StorageState): Promise<void> {
		for (let attempt = 0; attempt < 5; attempt++) {
			const old = await this.state(ownerId);
			const next = change(old);
			if (await this.repository.compareAndSwap(ownerId, old.revision, { ...next, revision: old.revision + 1 })) {
				return;
			}
		}
		throw new Error('Storage configuration conflict');
	}

	async list(ownerId: string): Promise<{ defaultId?: string; records: StoragePublic[] }> {
		const state = await this.state(ownerId);
		return { defaultId: state.defaultId, records: state.records.map(publicRecord) };
	}

	async register(ownerId: string, label: string, config: StorageConfig): Promise<StoragePublic> {
		await this.state(ownerId);
		if (typeof label !== 'string' || !label.trim() || label.length > 100 || Buffer.byteLength(label.trim()) > 400 ||
			typeof config.accessKeyId !== 'string' || !config.accessKeyId.trim() || config.accessKeyId.length > 256 ||
			typeof config.secretAccessKey !== 'string' || !config.secretAccessKey.trim() || config.secretAccessKey.length > 512) {
			throw new Error('Invalid storage configuration');
		}
		const record: StoragePublic = {
			id: randomUUID(), ownerId, label: label.trim(), provider: config.provider, bucket: config.bucket,
			...(config.provider === 'r2' ? { accountId: config.accountId } : { region: config.region }),
		};
		try {
			await this.build(config, ownerId).testConnection();
		} catch {
			throw new Error('Storage connection test failed');
		}
		const stored = { ...record, sealed: this.vault.seal(record, config) };
		await this.write(ownerId, (state) => {
			if (state.records.length >= 50) {
				throw new Error('Storage registration limit reached');
			}
			const existing = state.records.find((item) => item.id === state.defaultId);
			return { ...state, records: [...state.records, stored], defaultId: existing?.id ?? (record.provider === 'r2' ? record.id : undefined) };
		});
		return record;
	}

	async setDefault(ownerId: string, id: string): Promise<void> {
		await this.write(ownerId, (state) => {
			if (!state.records.some((record) => record.id === id)) {
				throw new Error('Storage not found');
			}
			return { ...state, defaultId: id };
		});
	}

	/** Explicit storage ID is mandatory for existing media. Default is for new uploads only. */
	async resolve(ownerId: string, id?: string): Promise<{ storageId: string; storage: FansClubeObjectStorage }> {
		const state = await this.state(ownerId);
		const record = state.records.find((item) => item.id === (id ?? state.defaultId));
		if (!record) {
			throw new Error('Storage not configured');
		}
		return { storageId: record.id, storage: this.build(this.vault.open(record), ownerId) };
	}
}
