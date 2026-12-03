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
	getObject?(params: { Bucket: string; Key: string; IfMatch: string; Range: string }): { promise(): Promise<{ Body?: unknown; ContentLength?: number }> };
	copyObject?(params: { Bucket: string; Key: string; CopySource: string; CopySourceIfMatch: string; MetadataDirective: 'COPY' }): { promise(): Promise<unknown> };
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
const validMime = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i;
const bucketPattern = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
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
		if (!validMime.test(type) || !Number.isSafeInteger(bytes) || bytes <= 0) throw new Error('Unsupported media metadata');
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
	/** A public PUT is restricted to the staging namespace. The final key is never signed for writes. */
	async createStagedUploadUrl(roomId: string, uploadId: string, type: string, bytes: number): Promise<string> {
		this.validate(type, bytes);
		return this.client.getSignedUrlPromise('putObject', {
			Bucket: this.bucket, Key: this.stagingKey(roomId, uploadId), ContentType: type, Expires: 300,
		});
	}

	private stagingKey(roomId: string, uploadId: string): string {
		return `${this.key(roomId, uploadId)}/staging`;
	}

	/** Caller must exclusively claim the upload in durable storage and allocate a fresh final ID.
	 * A conditional server-side copy prevents a concurrent staging overwrite between HEAD and COPY.
	 * Never call twice with the same destination, including after an ambiguous timeout.
	 */
	async finalizeStagedUpload(roomId: string, uploadId: string, finalId: string, type: string, bytes: number): Promise<ObjectMetadata> {
		this.validate(type, bytes);
		if (uploadId === finalId || !this.client.copyObject) throw new Error('Invalid finalization');
		const source = this.stagingKey(roomId, uploadId);
		const target = this.key(roomId, finalId);
		let metadata: ObjectMetadata;
		try {
			metadata = await this.client.headObject({ Bucket: this.bucket, Key: source }).promise();
		} catch (error) {
			const detail = error && typeof error === 'object' ? error as Record<string, unknown> : {};
			throw new Error(`Staged object HEAD failed: ${String(detail.code ?? detail.statusCode ?? detail.message ?? 'unknown error').slice(0, 160)}`);
		}
		const failedChecks: string[] = [];
		if (metadata.ContentLength !== bytes) failedChecks.push('contentLength');
		if (metadata.ContentType !== type) failedChecks.push('contentType');
		if (typeof metadata.ETag !== 'string' || !metadata.ETag.trim()) failedChecks.push('etag');
		if (failedChecks.length) {
			throw new Error(`Staged object metadata mismatch: failedChecks=${failedChecks.join(',')}; expectedBytes=${bytes}; actualBytes=${String(metadata.ContentLength)}; expectedContentType=${type}; actualContentType=${String(metadata.ContentType)}; etagPresent=${Boolean(metadata.ETag)}`);
		}
		await this.client.copyObject({
			Bucket: this.bucket, Key: target, CopySource: [this.bucket, ...source.split('/')].map(encodeURIComponent).join('/'),
			CopySourceIfMatch: metadata.ETag!, MetadataDirective: 'COPY',
		}).promise();
		return this.confirmUpload(roomId, finalId, type, bytes);
	}

	/** Read only the immutable promoted object, never the reusable staging URL. */
	async readFinalContent(roomId: string, finalId: string, type: string, bytes: number): Promise<Buffer> {
		const metadata = await this.confirmUpload(roomId, finalId, type, bytes);
		if (!metadata.ETag || !this.client.getObject) throw new Error('Content validation unavailable');
		const result = await this.client.getObject({ Bucket: this.bucket, Key: this.key(roomId, finalId), IfMatch: metadata.ETag, Range: 'bytes=0-' + (bytes - 1) }).promise();
		if (!Buffer.isBuffer(result.Body) || result.Body.length !== bytes || result.ContentLength !== bytes) throw new Error('Invalid object content');
		return result.Body;
	}

	/** Schedule cleanup after the signed PUT expires as well as immediately after completion. */
	async deleteStagedUpload(roomId: string, uploadId: string): Promise<void> {
		await this.client.deleteObject({ Bucket: this.bucket, Key: this.stagingKey(roomId, uploadId) }).promise();
	}

	async createDownloadUrl(roomId: string, objectId: string, filename = 'file', forceDownload = false): Promise<string> {
		const safeName = filename.replace(/[\\\"\\r\\n]/g, '_').slice(0, 200) || 'file';
		return this.client.getSignedUrlPromise('getObject', {
			Bucket: this.bucket, Key: this.key(roomId, objectId), Expires: 300,
			ResponseContentDisposition: `${forceDownload ? 'attachment' : 'inline'}; filename=\\\"${safeName}\\\"`,
		});
	}
	async deleteObject(roomId: string, objectId: string): Promise<void> {
		await this.client.deleteObject({ Bucket: this.bucket, Key: this.key(roomId, objectId) }).promise();
	}
}
