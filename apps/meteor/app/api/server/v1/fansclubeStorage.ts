import { Meteor } from 'meteor/meteor';

import { FansClubeStorageManagement } from '../../../file-upload/server/lib/FansClubeStorageManagement';
import type { StorageConfig } from '../../../file-upload/server/lib/FansClubeObjectStorage';
import { FansClubeMediaService } from '../../../file-upload/server/lib/FansClubeMediaService';
import { API } from '../api';

function invalid(): never {
	throw new Meteor.Error('fansclube-storage-invalid-request');
}

function parse(input: unknown, keys: string[]): Record<string, unknown> {
	if (!input || typeof input !== 'object' || Array.isArray(input)) return invalid();
	const body = input as Record<string, unknown>;
	if (Object.keys(body).some((key) => !keys.includes(key))) return invalid();
	return body;
}

function botId(value: unknown, central = false): number {
	if (typeof value !== 'number' || !Number.isInteger(value) || value < (central ? 0 : 1) || value > 2147483647) return invalid();
	return value;
}

function string(value: unknown, max: number): string {
	if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1f\x7f]/.test(value)) return invalid();
	return value;
}

function config(input: unknown): StorageConfig {
	const body = parse(input, ['provider', 'bucket', 'accessKeyId', 'secretAccessKey', 'accountId', 'region']);
	const provider = body.provider;
	if (provider !== 'r2' && provider !== 's3') return invalid();
	const common = {
		bucket: string(body.bucket, 63),
		accessKeyId: string(body.accessKeyId, 256),
		secretAccessKey: string(body.secretAccessKey, 512),
	};
	if (provider === 'r2') {
		if ('region' in body) return invalid();
		const accountId = string(body.accountId, 32);
		if (!/^[a-f0-9]{32}$/.test(accountId)) return invalid();
		return { ...common, provider, accountId };
	}
	if ('accountId' in body) return invalid();
	const region = string(body.region, 40);
	if (!/^[a-z]{2}(-[a-z]+)+-[0-9]+$/.test(region)) return invalid();
	return { ...common, provider, region };
}

// Do not expose upstream errors, credentials, encrypted envelopes or signed URLs in management responses.
async function safe<T>(operation: () => Promise<T>): Promise<T> {
	try {
		return await operation();
	} catch {
		throw new Meteor.Error('fansclube-storage-operation-failed');
	}
}

API.v1.addRoute(
	'fansclube.storage.list',
	{ authRequired: true, rateLimiterOptions: { numRequestsAllowed: 20, intervalTimeInMS: 60000 } },
	{
		async post() {
			this.response.setHeader('Cache-Control', 'no-store');
			const body = parse(this.bodyParams, ['botId']);
			const id = botId(body.botId, true);
			const result = await safe(() => FansClubeStorageManagement.fromMountedSecrets().list(this.userId, id));
			return API.v1.success({ defaultId: result.defaultId, records: result.records.map(({ ownerId: _ownerId, ...record }) => record) });
		},
	},
);

API.v1.addRoute(
	'fansclube.storage.register',
	{ authRequired: true, rateLimiterOptions: { numRequestsAllowed: 5, intervalTimeInMS: 60000 } },
	{
		async post() {
			this.response.setHeader('Cache-Control', 'no-store');
			const body = parse(this.bodyParams, ['botId', 'label', 'config']);
			const id = botId(body.botId, true);
			const label = string(body.label, 100);
			const settings = config(body.config);
			const { ownerId: _ownerId, ...record } = await safe(() => FansClubeStorageManagement.fromMountedSecrets().register(this.userId, id, label, settings));
			return API.v1.success({ record });
		},
	},
);

API.v1.addRoute(
	'fansclube.storage.setDefault',
	{ authRequired: true, rateLimiterOptions: { numRequestsAllowed: 10, intervalTimeInMS: 60000 } },
	{
		async post() {
			this.response.setHeader('Cache-Control', 'no-store');
			const body = parse(this.bodyParams, ['botId', 'storageId']);
			const id = botId(body.botId, true);
			const storageId = string(body.storageId, 128);
			if (!/^[A-Za-z0-9_-]{1,128}$/.test(storageId)) return invalid();
			await safe(() => FansClubeStorageManagement.fromMountedSecrets().setDefault(this.userId, id, storageId));
			return API.v1.success();
		},
	},
);

function mediaId(value: unknown): string {
	const id = string(value, 128);
	if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) return invalid();
	return id;
}

API.v1.addRoute(
	'fansclube.media.eligibility',
	{ authRequired: true, rateLimiterOptions: { numRequestsAllowed: 30, intervalTimeInMS: 60000 } },
	{
		async post() {
			this.response.setHeader('Cache-Control', 'no-store, private');
			const body = parse(this.bodyParams, ['roomId']);
			const roomId = mediaId(body.roomId);
			return API.v1.success(await FansClubeMediaService.eligibility(this.userId, roomId));
		},
	},
);

API.v1.addRoute(
	'fansclube.media.begin',
	{ authRequired: true, rateLimiterOptions: { numRequestsAllowed: 10, intervalTimeInMS: 60000 } },
	{
		async post() {
			this.response.setHeader('Cache-Control', 'no-store, private');
			const body = parse(this.bodyParams, ['roomId', 'name', 'type', 'bytes']);
			const roomId = mediaId(body.roomId);
			const name = string(body.name, 200);
			const type = string(body.type, 80);
			const bytes = body.bytes;
			if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes)) return invalid();
			return API.v1.success(await safe(() => FansClubeMediaService.begin(this.userId, roomId, name, type, bytes)));
		},
	},
);

API.v1.addRoute(
	'fansclube.media.confirm',
	{ authRequired: true, rateLimiterOptions: { numRequestsAllowed: 10, intervalTimeInMS: 60000 } },
	{
		async post() {
			this.response.setHeader('Cache-Control', 'no-store, private');
			const body = parse(this.bodyParams, ['roomId', 'uploadId', 'caption', 'tmid', 'description', 'width', 'height']);
			const roomId = mediaId(body.roomId);
			const uploadId = mediaId(body.uploadId);
			const caption = body.caption ?? '';
			if (typeof caption !== 'string' || caption.length > 10000) return invalid();
			const width = body.width;
			const height = body.height;
			if ((width !== undefined && (typeof width !== 'number' || !Number.isSafeInteger(width) || width <= 0)) ||
				(height !== undefined && (typeof height !== 'number' || !Number.isSafeInteger(height) || height <= 0))) return invalid();
			const metadata = {
				...(body.tmid === undefined ? {} : { tmid: mediaId(body.tmid) }),
				...(body.description === undefined ? {} : { description: string(body.description, 1000) }),
				...(typeof width === 'number' ? { width } : {}),
				...(typeof height === 'number' ? { height } : {}),
			};
			return API.v1.success(await safe(() => FansClubeMediaService.confirm(this.userId, roomId, uploadId, caption, metadata)));
		},
	},
);

API.v1.addRoute(
	'fansclube.media.download',
	{ authRequired: true, rateLimiterOptions: { numRequestsAllowed: 60, intervalTimeInMS: 60000 } },
	{
		async post() {
			this.response.setHeader('Cache-Control', 'no-store, private');
			const body = parse(this.bodyParams, ['fileId']);
			const fileId = mediaId(body.fileId);
			const url = await safe(() => FansClubeMediaService.download(this.userId, fileId));
			return API.v1.success({ url, expiresIn: 300 });
		},
	},
);

API.v1.addRoute(
	'fansclube.storage.roomList',
	{ authRequired: true, rateLimiterOptions: { numRequestsAllowed: 20, intervalTimeInMS: 60000 } },
	{
		async post() {
			this.response.setHeader('Cache-Control', 'no-store, private');
			const body = parse(this.bodyParams, ['botId', 'roomId']);
			const id = botId(body.botId, true);
			const roomId = mediaId(body.roomId);
			const result = await safe(() => FansClubeStorageManagement.fromMountedSecrets().listRoomStorage(this.userId, id, roomId));
			return API.v1.success({ selectedId: result.selectedId, records: result.records.map(({ ownerId: _ownerId, ...record }) => record) });
		},
	},
);

API.v1.addRoute(
	'fansclube.storage.roomSelect',
	{ authRequired: true, rateLimiterOptions: { numRequestsAllowed: 10, intervalTimeInMS: 60000 } },
	{
		async post() {
			this.response.setHeader('Cache-Control', 'no-store, private');
			const body = parse(this.bodyParams, ['botId', 'roomId', 'storageId']);
			const id = botId(body.botId, true);
			const roomId = mediaId(body.roomId);
			const storageId = mediaId(body.storageId);
			await safe(() => FansClubeStorageManagement.fromMountedSecrets().selectRoomStorage(this.userId, id, roomId, storageId));
			return API.v1.success();
		},
	},
);
