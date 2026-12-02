import type { IFansClubeCapabilities } from '@rocket.chat/core-services';
import { ServiceClass } from '@rocket.chat/core-services';

/**
 * Server-owned capability registry.
 *
 * Core chat capabilities are always available. Optional capabilities can be
 * enabled by the operator through FANSCLUBE_CAPABILITIES. No user-seat,
 * subscription, Cloud registration, or external license check is performed.
 */
const CORE_CAPABILITIES = [
	'chat',
	'direct-messages',
	'groups',
	'channels',
	'threads',
	'file-uploads',
	'end-to-end-encryption',
	'presence',
	'reactions',
	'search',
] as const;

const OPTIONAL_CAPABILITIES = new Set<string>([
	'video-conference',
	'push-notifications',
	'custom-emoji',
]);

export class FansClubeCapabilitiesService extends ServiceClass implements IFansClubeCapabilities {
	protected name = 'fansclube-capabilities';

	private getConfiguredCapabilities(): string[] {
		return (process.env.FANSCLUBE_CAPABILITIES || '')
			.split(',')
			.map((value) => value.trim())
			.filter((value) => OPTIONAL_CAPABILITIES.has(value));
	}

	async getCapabilities(): Promise<string[]> {
		return [...new Set([...CORE_CAPABILITIES, ...this.getConfiguredCapabilities()])];
	}

	async hasCapability(capability: string): Promise<boolean> {
		return (await this.getCapabilities()).includes(capability);
	}
}
