import { hasCapability } from '../../fansclube-capabilities/client';

/**
 * Compatibility shim for older UI imports.
 * The implementation now uses FansClube capabilities, not Rocket.Chat licenses.
 */
export { hasCapability };
export const hasLicense = hasCapability;
