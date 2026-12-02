import type { IWorkspaceToken } from '@rocket.chat/apps-engine/definition/cloud/IWorkspaceToken';
import { CloudWorkspaceBridge } from '@rocket.chat/apps-engine/server/bridges/CloudWorkspaceBridge';

/**
 * FansClube does not register with Rocket.Chat Cloud or issue workspace tokens.
 * Keep the Apps Engine bridge contract available, but fail explicitly when an
 * app requests a Cloud workspace token.
 */
export class AppCloudBridge extends CloudWorkspaceBridge {
	public async getWorkspaceToken(_scope: string, _appId: string): Promise<IWorkspaceToken> {
		throw new Error('Cloud workspace tokens are unavailable in FansClube');
	}
}
