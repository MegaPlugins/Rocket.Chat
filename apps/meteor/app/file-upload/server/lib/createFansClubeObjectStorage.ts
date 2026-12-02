import S3 from 'aws-sdk/clients/s3';
import { FansClubeObjectStorage, type StorageConfig } from './FansClubeObjectStorage';

export function createFansClubeObjectStorage(config: StorageConfig, ownerId: string): FansClubeObjectStorage {
	return new FansClubeObjectStorage(config, ownerId, (options) => {
		const client = new S3({ ...options, maxRetries: 0, httpOptions: { connectTimeout: 5000, timeout: 10000 } });
		return {
			getSignedUrlPromise: (operation, params) => client.getSignedUrlPromise(operation, params),
			headBucket: (params) => client.headBucket(params),
			headObject: (params) => client.headObject(params),
			getObject: (params) => client.getObject(params),
			copyObject: (params) => client.copyObject(params),
			deleteObject: (params) => client.deleteObject(params),
		};
	});
}
