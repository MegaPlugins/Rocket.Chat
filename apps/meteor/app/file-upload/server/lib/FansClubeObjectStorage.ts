/** S3-compatible adapter; only callable after server-side authorization. */
export type StorageConfig = {
	provider: 'r2' | 's3';
	bucket: string;
	accessKeyId: string;
	secretAccessKey: string;
	accountId?: string;
	region?: string;
};
export type ObjectMetadata = { ContentLength?: number; ContentType?: string; ETag?: string };
export interface ObjectStorageClient {
	getSignedUrlPromise(operation: string, params: Record<string, unknown>): Promise<string>;
	headBucket(params: { Bucket: string }): { promise(): Promise<unknown> };
	headObject(params: { Bucket: string; Key: string }): { promise(): Promise<ObjectMetadata> };
	deleteObject(params: { Bucket: string; Key: string }): { promise(): Promise<unknown> };
}
export type ClientFactory = (options: {
	accessKeyId: string; secretAccessKey: string; region: string; endpoint?: string;
	signatureVersion: 'v4'; s3ForcePathStyle: boolean;
}) => ObjectStorageClient;
const validId = /^[a-zA-Z0-9_-]{1,128}$/;
const validMime = /^(image\/(jpeg|png|gif|webp)|video\/mp4)$/;
const bucketPattern = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const maxBytes = 100 * 1024 * 1024;
export class FansClubeObjectStorage {
	private readonly client: ObjectStorageClient;
	private readonly bucket: string;
	constructor(config: StorageConfig, private readonly ownerId: string, factory: ClientFactory) {
		if (!validId.test(ownerId) || !bucketPattern.test(config.bucket) || !config.accessKeyId?.trim() || !config.secretAccessKey?.trim()) {
			throw new Error('Invalid storage configuration');
		}
		if (config.provider !== 'r2' && config.provider !== 's3') throw new Error('Unsupported storage provider');
		const r2 = config.provider === 'r2';
		if (r2 && !/^[a-f0-9]{32}$/.test(config.accountId ?? '')) throw new Error('Invalid R2 account ID');
		if (!r2 && !/^[a-z]{2}(-[a-z]+)+-[0-9]+$/.test(config.region ?? '')) throw new Error('Invalid S3 region');
		this.bucket = config.bucket;
		this.client = factory({ accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey,
			region: r2 ? 'auto' : config.region!, signatureVersion: 'v4', s3ForcePathStyle: r2,
			...(r2 ? { endpoint: `https://${config.accountId}.r2.cloudflarestorage.com` } : {}) });
	}
	private key(roomId: string, objectId: string): string {
		if (!validId.test(roomId) || !validId.test(objectId)) throw new Error('Invalid object identity');
		return `fansclube/${this.ownerId}/${roomId}/${objectId}`;
	}
	private validate(type: string, bytes: number): void {
		if (!validMime.test(type) || !Number.isSafeInteger(bytes) || bytes <= 0 || bytes > maxBytes) throw new Error('Unsupported media or size');
	}
	async testConnection(): Promise<void> {
		await this.client.headBucket({ Bucket: this.bucket }).promise();
	}
	async createUploadUrl(roomId: string, objectId: string, type: string, bytes: number): Promise<string> {
		this.validate(type, bytes);
		return this.client.getSignedUrlPromise('putObject', { Bucket: this.bucket, Key: this.key(roomId, objectId), ContentType: type, ContentLength: bytes, Expires: 300 });
	}
	async confirmUpload(roomId: string, objectId: string, type: string, bytes: number): Promise<ObjectMetadata> {
		this.validate(type, bytes);
		const result = await this.client.headObject({ Bucket: this.bucket, Key: this.key(roomId, objectId) }).promise();
		if (result.ContentLength !== bytes || result.ContentType !== type) throw new Error('Uploaded object metadata mismatch');
		return result;
	}
	async createDownloadUrl(roomId: string, objectId: string): Promise<string> {
		return this.client.getSignedUrlPromise('getObject', { Bucket: this.bucket, Key: this.key(roomId, objectId), Expires: 300 });
	}
	async deleteObject(roomId: string, objectId: string): Promise<void> {
		await this.client.deleteObject({ Bucket: this.bucket, Key: this.key(roomId, objectId) }).promise();
	}
}
