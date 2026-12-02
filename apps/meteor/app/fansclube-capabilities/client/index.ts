import { fetchFeatures } from '../../../client/lib/fetchFeatures';
import { queryClient } from '../../../client/lib/queryClient';

export async function hasCapability(capability: string): Promise<boolean> {
	try {
		const capabilities = await queryClient.fetchQuery({
			queryKey: ['fansclube.capabilities'],
			queryFn: fetchFeatures,
		});
		return capabilities.includes(capability);
	} catch (error) {
		console.error('Error getting FansClube capabilities', error);
		return false;
	}
}
