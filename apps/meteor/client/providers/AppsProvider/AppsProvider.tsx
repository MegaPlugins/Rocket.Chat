import { useStream } from '@rocket.chat/ui-contexts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import React, { useEffect } from 'react';

import { AppClientOrchestratorInstance } from '../../apps/orchestrator';
import { AppsContext } from '../../contexts/AppsContext';
import type { AsyncState } from '../../lib/asyncState';
import { AsyncStatePhase } from '../../lib/asyncState';
import type { App } from '../../apps/@types/App';
import { storeQueryFunction } from './storeQueryFunction';

const getAppState = (
	loading: boolean,
	apps: App[] | undefined,
	error?: Error,
): AsyncState<{
	apps: App[];
}> => {
	if (error) {
		return {
			phase: AsyncStatePhase.REJECTED,
			value: undefined,
			error,
		};
	}

	return {
		phase: loading ? AsyncStatePhase.LOADING : AsyncStatePhase.RESOLVED,
		value: { apps: apps || [] },
		error,
	};
};

type AppsProviderProps = {
	children: ReactNode;
};

const AppsProvider = ({ children }: AppsProviderProps) => {
	const queryClient = useQueryClient();
	const stream = useStream('apps');

	const instance = useQuery(
		['fansclube', 'apps-installed'],
		async () => (await AppClientOrchestratorInstance.getInstalledApps()).map((app: App) => ({ ...app, installed: true })),
		{ staleTime: Infinity },
	);

	useEffect(() => {
		return stream('apps', ([key]) => {
			if (['app/added', 'app/removed', 'app/updated', 'app/statusUpdate', 'app/settingUpdated'].includes(key)) {
				void queryClient.invalidateQueries(['fansclube', 'apps-installed']);
			}
		});
	}, [queryClient, stream]);

	const apps = instance.data || [];
	const installedApps = apps.filter((app) => !app.private);
	const privateApps = apps.filter((app) => app.private);

	return (
		<AppsContext.Provider
			children={children}
			value={{
				installedApps: getAppState(instance.isLoading, installedApps, instance.error instanceof Error ? instance.error : undefined),
				marketplaceApps: getAppState(false, []),
				privateApps: getAppState(instance.isLoading, privateApps, instance.error instanceof Error ? instance.error : undefined),
				reload: async () => {
					await queryClient.invalidateQueries(['fansclube', 'apps-installed']);
				},
				orchestrator: AppClientOrchestratorInstance,
				privateAppsEnabled: true,
			}}
		/>
	);
};
export default AppsProvider;
