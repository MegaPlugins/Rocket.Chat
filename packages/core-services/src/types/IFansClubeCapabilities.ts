import type { IServiceClass } from './ServiceClass';

/**
 * Product capabilities owned by FansClube.
 * This contract is independent of Rocket.Chat licensing and user-seat counts.
 */
export interface IFansClubeCapabilities extends IServiceClass {
	getCapabilities(): string[];
	hasCapability(capability: string): boolean;
}
