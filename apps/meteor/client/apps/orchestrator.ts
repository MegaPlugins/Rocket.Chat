import { AppClientManager } from '@rocket.chat/apps-engine/client/AppClientManager';
import type { AppsEngineUIHost } from '@rocket.chat/apps-engine/client/AppsEngineUIHost';
import type { IPermission } from '@rocket.chat/apps-engine/definition/permissions/IPermission';
import type { ISetting } from '@rocket.chat/apps-engine/definition/settings';
import type { Serialized } from '@rocket.chat/core-typings';

import { hasAtLeastOnePermission } from '../../app/authorization/client';
import { sdk } from '../../app/utils/client/lib/SDKClient';
import { dispatchToastMessage } from '../lib/toast';
import type { App } from './@types/App';
import type { IAppExternalURL, ICategory } from './@types/IOrchestrator';
import { RealAppsEngineUIHost } from './RealAppsEngineUIHost';

const isErrorObject = (e: unknown): e is { error: string } =>
	typeof e === 'object' && e !== null && 'error' in e && typeof e.error === 'string';

class AppClientOrchestrator {
	private _appClientUIHost: AppsEngineUIHost;

	private _manager: AppClientManager;

	private _isLoaded: boolean;

	constructor() {
		this._appClientUIHost = new RealAppsEngineUIHost();
		this._manager = new AppClientManager(this._appClientUIHost);
		this._isLoaded = false;
	}

	public async load(): Promise<void> {
		if (!this._isLoaded) {
			this._isLoaded = true;
		}
	}

	public getAppClientManager(): AppClientManager {
		return this._manager;
	}

	public handleError(error: unknown): void {
		if (hasAtLeastOnePermission(['manage-apps'])) {
			dispatchToastMessage({
				type: 'error',
				message: error,
			});
		}
	}

	public async getInstalledApps(): Promise<App[]> {
		const result = await sdk.rest.get<'/apps/installed'>('/apps/installed');

		if ('apps' in result) {
			// TODO: chapter day: multiple results are returned, but we only need one
			return result.apps as App[];
		}
		throw new Error('Invalid response from API');
	}

	public async getAppsFromMarketplace(_isAdminUser?: boolean): Promise<{ apps: App[]; error?: unknown }> {
		return { apps: [], error: undefined };
	}

	public async getAppsOnBundle(bundleId: string): Promise<App[]> {
		void bundleId;
		return [];
	}

	public async getApp(appId: string): Promise<App> {
		const { app } = await sdk.rest.get(`/apps/${appId}` as any);
		return app;
	}

	public async setAppSettings(appId: string, settings: ISetting[]): Promise<void> {
		await sdk.rest.post(`/apps/${appId}/settings`, { settings });
	}

	public async installApp(_appId: string, _version: string, _permissionsGranted?: IPermission[]): Promise<App> {
		throw new Error('FansClube app catalog and installer are not available yet');
	}

	public async updateApp(_appId: string, _version: string, _permissionsGranted?: IPermission[]): Promise<App> {
		throw new Error('FansClube app catalog and updater are not available yet');
	}

	public async buildExternalUrl(_appId: string): Promise<IAppExternalURL> {
		throw new Error('External Rocket.Chat app commerce is disabled in FansClube');
	}

	public async buildExternalAppRequest(_appId: string): Promise<IAppExternalURL> {
		throw new Error('External Rocket.Chat app requests are disabled in FansClube');
	}

	public async buildIncompatibleExternalUrl(_appId: string, _appVersion: string, _action: string): Promise<IAppExternalURL> {
		throw new Error('External Rocket.Chat app commerce is disabled in FansClube');
	}

	public async getCategories(): Promise<Serialized<ICategory[]>> {
		return [];
	}
}

export const AppClientOrchestratorInstance = new AppClientOrchestrator();
