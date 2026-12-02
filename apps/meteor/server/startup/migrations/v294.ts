import { Apps } from '@rocket.chat/apps';
import type { AppSignatureManager } from '@rocket.chat/apps-engine/server/managers/AppSignatureManager';
import type { IAppStorageItem } from '@rocket.chat/apps-engine/server/storage';

import { addMigration } from '../../lib/migrations';

type FansClubeAppStorage = {
	retrieveAll(): Promise<Map<string, IAppStorageItem>>;
	update(app: IAppStorageItem): Promise<void>;
};

addMigration({
	version: 294,
	async up() {
		if (!Apps.self) {
			throw new Error('Apps Orchestrator not registered.');
		}

		Apps.initialize();

		const sigMan = Apps.getManager()?.getSignatureManager() as AppSignatureManager | undefined;
		const appsStorage = Apps.getStorage() as unknown as Partial<FansClubeAppStorage> | undefined;
		if (!sigMan || !appsStorage || typeof appsStorage.retrieveAll !== 'function' || typeof appsStorage.update !== 'function') {
			return;
		}

		const apps = await appsStorage.retrieveAll();

		for await (const app of apps.values()) {
			if (app.installationSource && app.signature) {
				continue;
			}

			const updatedApp = {
				...app,
				migrated: true,
				installationSource: 'marketplaceInfo' in app ? 'marketplace' : 'private',
			} as IAppStorageItem;

			await appsStorage.update({
				...updatedApp,
				signature: await sigMan.signApp(updatedApp),
			});
		}
	},
});
