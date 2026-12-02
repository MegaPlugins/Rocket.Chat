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

/**
 * Legacy Community endpoint contracts still used by the existing admin and
 * Omnichannel clients. These declarations describe existing server routes;
 * they do not register new routes or restore Enterprise services.
 */
export type LegacyCommunityEndpoints = {
	'/v1/roles.create': {
		POST: (params: { name: string; scope?: string; description?: string }) => { role: any };
	};
	'/v1/roles.update': {
		POST: (params: { roleId: string; data: Record<string, unknown> }) => { role: any };
	};
	'/v1/livechat/units': {
		GET: (params?: Record<string, unknown>) => { units: any[]; total: number };
		POST: (params: Record<string, unknown>) => { unit: any };
	};
	'/v1/livechat/units/:id': {
		GET: () => { unit: any };
		POST: (params: Record<string, unknown>) => { unit: any };
		DELETE: () => void;
	};
	'/v1/livechat/units/:unitId/monitors': {
		GET: (params?: Record<string, unknown>) => { monitors: any[]; total: number };
		POST: (params: Record<string, unknown>) => void;
	};
	'/v1/livechat/business-hours': {
		GET: (params?: Record<string, unknown>) => { businessHours: any[]; total: number };
		POST: (params: Record<string, unknown>) => { businessHour: any };
	};
	'/v1/livechat/business-hours/:_id': {
		GET: () => { businessHour: any };
		PUT: (params: Record<string, unknown>) => { businessHour: any };
		DELETE: () => void;
	};
};
