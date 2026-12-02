import { Apps } from '@rocket.chat/apps';
import type { AppSignatureManager } from '@rocket.chat/apps-engine/server/managers/AppSignatureManager';
import type { IAppStorageItem } from '@rocket.chat/apps-engine/server/storage';

import { addMigration } from '../../lib/migrations';

type FansClubeAppStorage = {
	retrieveAllPrivate(): Promise<Map<string, IAppStorageItem>>;
	update(app: IAppStorageItem): Promise<void>;
};

addMigration({
	version: 307,
	name: "Mark all installed private apps as 'migrated'",
	async up() {
		if (!Apps.self) {
			throw new Error('Apps Orchestrator not registered.');
		}

		Apps.initialize();

		const sigMan = Apps.getManager()?.getSignatureManager() as AppSignatureManager | undefined;
		const appsStorage = Apps.getStorage() as unknown as Partial<FansClubeAppStorage> | undefined;
		if (!sigMan || !appsStorage || typeof appsStorage.retrieveAllPrivate !== 'function' || typeof appsStorage.update !== 'function') {
			return;
		}
		const apps = await appsStorage.retrieveAllPrivate();

		for await (const app of apps.values()) {
			const updatedApp = {
				...app,
				migrated: true,
			} as IAppStorageItem;

			await appsStorage.update({
				...updatedApp,
				signature: await sigMan.signApp(updatedApp),
			});
		}
	},
});
