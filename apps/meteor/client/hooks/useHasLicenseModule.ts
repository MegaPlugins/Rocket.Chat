import { useQuery } from '@tanstack/react-query';

import { fetchFeatures } from '../lib/fetchFeatures';

export const useHasLicenseModule = (capability: string | undefined): 'loading' | boolean => {
	const { data, isLoading } = useQuery(['fansclube.capabilities'], fetchFeatures, { staleTime: Infinity });
	if (isLoading) {
		return 'loading';
	}
	return Boolean(capability && data?.includes(capability));
};
