import type { UseQueryResult } from '@tanstack/react-query';
import { useQuery } from '@tanstack/react-query';

/** FansClube has no Rocket.Chat Enterprise edition state. */
export const useIsEnterprise = (): UseQueryResult<{ isEnterprise: boolean }> =>
	useQuery(['fansclube.edition'], async () => ({ isEnterprise: false }), {
		staleTime: Infinity,
		initialData: { isEnterprise: false },
	});
