import { appendFile } from 'fs/promises';
import { randomUUID } from 'crypto';

const LOG_PATH = process.env.FANSCLUBE_MEDIA_LOG_PATH || '/app/logs/fansclube-media.log';

type MediaLogContext = {
	operationId?: string;
	stage: string;
	status: 'start' | 'success' | 'failure' | 'skip';
	userId?: string;
	roomId?: string;
	uploadId?: string;
	fileId?: string;
	provider?: string;
	bucket?: string;
	elapsedMs?: number;
	details?: Record<string, unknown>;
	error?: unknown;
};

function safeError(error: unknown): Record<string, unknown> {
	if (!error || typeof error !== 'object') return { message: String(error).slice(0, 500) };
	const value = error as Record<string, unknown>;
	const result: Record<string, unknown> = {};
	for (const key of ['name', 'message', 'code', 'statusCode', 'status', 'retryable', 'time', 'region', 'requestId', 'extendedRequestId', 'cfId']) {
		const item = value[key];
		if (item === undefined || item === null || typeof item === 'object') continue;
		result[key] = String(item).slice(0, 500);
	}
	return result;
}

export class FansClubeMediaLogger {
	static operationId(): string {
		return randomUUID();
	}

	static async write(context: MediaLogContext): Promise<void> {
		const entry = {
			timestamp: new Date().toISOString(),
			service: 'FansClubeMedia',
			...context,
			...(context.error === undefined ? {} : { error: safeError(context.error) }),
		};
		delete (entry as Partial<MediaLogContext>).error;
		try {
			await appendFile(LOG_PATH, `${JSON.stringify(entry)}\\n`, { encoding: 'utf8', mode: 0o600 });
		} catch (error) {
			// Preserve diagnostics in Docker stdout if the persistent log mount is unavailable.
			console.error('[FansClubeMediaLogger] persistent log write failed', safeError(error), {
				requestedPath: LOG_PATH,
				stage: context.stage,
				operationId: context.operationId,
			});
		}
	}
}
