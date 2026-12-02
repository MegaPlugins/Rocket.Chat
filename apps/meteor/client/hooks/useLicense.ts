import type { Serialized } from '@rocket.chat/core-typings';
import type { OperationResult } from '@rocket.chat/rest-typings';
import type { UseQueryResult } from '@tanstack/react-query';
import { useQuery, useQueryClient } from '@tanstack/react-query';

type LicenseDataType = Serialized<Awaited<OperationResult<'GET', '/v1/licenses.info'>>>;
type LicenseParams = { loadValues?: boolean };

const COMMUNITY_DATA = { license: null, limits: null } as unknown as LicenseDataType;

/**
 * Compatibility adapter for UI components that still consume the old
 * license hook. FansClube has no Rocket.Chat subscription or seat license.
 */
export const useLicenseBase = <TData = LicenseDataType>({
	select,
}: {
	params?: LicenseParams;
	select: (data: LicenseDataType) => TData;
}): UseQueryResult<TData> =>
	useQuery(['fansclube.community-entitlements'], async () => COMMUNITY_DATA, {
		staleTime: Infinity,
		initialData: COMMUNITY_DATA,
		select,
	});

export const useLicense = (_params?: LicenseParams) =>
	useLicenseBase({ select: (data) => data.license });

export const useHasLicense = (): UseQueryResult<boolean> =>
	useLicenseBase({ select: (data) => Boolean(data.license) });

export const useLicenseName = (_params?: LicenseParams) =>
	useLicenseBase({ select: (data) => data.license?.tags?.map((tag) => tag.name).join(' ') || 'FansClube' });

export const useInvalidateLicense = () => {
	const queryClient = useQueryClient();
	return () => queryClient.invalidateQueries(['fansclube.community-entitlements']);
};
