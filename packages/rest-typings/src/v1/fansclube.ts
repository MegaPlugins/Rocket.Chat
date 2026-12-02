export type FansClubeStorageRecord = {
	id: string;
	label: string;
	provider: 'r2' | 's3';
	bucket: string;
	accountId?: string;
	region?: string;
};

export type FansClubeEndpoints = {
	'/v1/fansclube.verifyOwnerTotp': {
		GET: () => { enabled: boolean; userId: string };
		POST: () => { verified: boolean; userId: string };
	};
	'/v1/fansclube.storage.list': {
		POST: (params: { botId: number }) => { defaultId?: string; records: FansClubeStorageRecord[] };
	};
	'/v1/fansclube.storage.register': {
		POST: (params: {
			botId: number;
			label: string;
			config: { provider: 'r2'; bucket: string; accessKeyId: string; secretAccessKey: string; accountId: string } |
				{ provider: 's3'; bucket: string; accessKeyId: string; secretAccessKey: string; region: string };
		}) => { record: FansClubeStorageRecord };
	};
	'/v1/fansclube.storage.setDefault': {
		POST: (params: { botId: number; storageId: string }) => void;
	};
	'/v1/fansclube.storage.roomList': {
		POST: (params: { botId: number; roomId: string }) => { selectedId?: string; defaultId?: string; records: FansClubeStorageRecord[] };
	};
	'/v1/fansclube.storage.roomSelect': {
		POST: (params: { botId: number; roomId: string; storageId: string }) => void;
	};
	'/v1/fansclube.media.eligibility': {
		POST: (params: { roomId: string }) => { eligible: boolean };
	};
	'/v1/fansclube.media.begin': {
		POST: (params: { roomId: string; name: string; type: string; bytes: number }) => {
			uploadId: string; url: string; expiresIn: number; headers: Record<string, string>;
		};
	};
	'/v1/fansclube.media.confirm': {
		POST: (params: {
			roomId: string; uploadId: string; caption?: string; tmid?: string; description?: string; width?: number; height?: number;
		}) => { messageId: string };
	};
	'/v1/fansclube.media.download': {
		POST: (params: { fileId: string }) => { url: string; expiresIn: number };
	};
};
