import type { LicenseModule } from '@rocket.chat/core-typings';
import { useQuery } from '@tanstack/react-query';

import { fetchFeatures } from '../lib/fetchFeatures';

export const useHasLicenseModule = (licenseName: LicenseModule | undefined): 'loading' | boolean => {
	const { data, isLoading } = useQuery(['fansclube.capabilities'], fetchFeatures, { staleTime: Infinity });
	if (isLoading) {
		return 'loading';
	}
	return Boolean(licenseName && data?.includes(licenseName));
};
