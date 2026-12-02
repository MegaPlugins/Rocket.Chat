import type { Logger } from '@rocket.chat/logger';

/**
 * Rocket.Chat Cloud usage reporting is intentionally disabled in FansClube.
 * Keep the export for older internal imports; no data is persisted or sent.
 */
export function sendUsageReport(logger: Logger): Promise<string | undefined> {
	logger.debug('Rocket.Chat Cloud usage reporting is disabled in FansClube');
	return Promise.resolve(undefined);
}
