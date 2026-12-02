import type { Logger } from '@rocket.chat/logger';

/**
 * Usage reporting and air-gapped license restrictions are Rocket.Chat Cloud /
 * Enterprise integrations. FansClube collects no telemetry and schedules no
 * outbound usage-report job.
 */
export function usageReportCron(logger: Logger): Promise<void> {
	logger.debug('Rocket.Chat Cloud usage reporting is disabled in FansClube');
	return Promise.resolve();
}
