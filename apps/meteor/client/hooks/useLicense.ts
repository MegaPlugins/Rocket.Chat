import type { UseQueryResult } from '@tanstack/react-query';
import { useQuery, useQueryClient } from '@tanstack/react-query';

type CommunityEntitlements = { license: null; limits: null };
type LicenseParams = { loadValues?: boolean };

const COMMUNITY_DATA: CommunityEntitlements = { license: null, limits: null };

/**
 * Compatibility adapter for old UI consumers.
 * FansClube has no Rocket.Chat subscription, license validation or seat count.
 */
export const useLicenseBase = <TData = CommunityEntitlements>({
	select,
}: {
	params?: LicenseParams;
	select: (data: CommunityEntitlements) => TData;
}): UseQueryResult<TData> =>
	useQuery(['fansclube.community-entitlements'], async () => COMMUNITY_DATA, {
		staleTime: Infinity,
		initialData: COMMUNITY_DATA,
		select,
	});

export const useLicense = (_params?: LicenseParams) => useLicenseBase({ select: (data) => data.license });

export const useHasLicense = (): UseQueryResult<boolean> =>
	useLicenseBase({ select: (data) => Boolean(data.license) });

export const useLicenseName = (_params?: LicenseParams) =>
	useLicenseBase({ select: () => 'FansClube' });

export const useInvalidateLicense = () => {
	const queryClient = useQueryClient();
	return () => queryClient.invalidateQueries(['fansclube.community-entitlements']);
};
