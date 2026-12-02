import type { IInternalFederationBridge } from '@rocket.chat/apps-engine/server/bridges/IInternalFederationBridge';

/**
 * FansClube does not expose Rocket.Chat Federation keys to Apps Engine apps.
 * Keep the Community bridge contract but explicitly report no federation keys.
 */
export class AppInternalFederationBridge implements IInternalFederationBridge {
	async getPrivateKey(): Promise<string | null> {
		return null;
	}

	async getPublicKey(): Promise<string | null> {
		return null;
	}
}
