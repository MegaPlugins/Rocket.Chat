import { makeFunction } from '@rocket.chat/patch-injection';

/**
 * Community/FansClube compatibility boundary.
 *
 * Air-gapped Enterprise restrictions are not part of this distribution. Keep
 * the call contract for Community code without loading the removed License
 * Manager or any Enterprise implementation.
 */
export const applyAirGappedRestrictionsValidation = makeFunction(async <T>(fn: () => Promise<T>): Promise<T> => fn());
