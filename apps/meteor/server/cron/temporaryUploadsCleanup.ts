import { cronJobs } from '@rocket.chat/cron';
import { Uploads } from '@rocket.chat/models';

import { FileUpload } from '../../app/file-upload/server';
import { FansClubeMediaService } from '../../app/file-upload/server/lib/FansClubeMediaService';

async function temporaryUploadCleanup(): Promise<void> {
	const files = await Uploads.findExpiredTemporaryFiles({ projection: { _id: 1 } }).toArray();

	for await (const file of files) {
		await FileUpload.getStore('Uploads').deleteById(file._id);
	}
}

export async function temporaryUploadCleanupCron(): Promise<void> {
	await cronJobs.add('temporaryUploadCleanup', '31 * * * *', async () => temporaryUploadCleanup());
	await cronJobs.add('fansclubeMediaCleanup', '*/15 * * * *', async () => FansClubeMediaService.cleanup());
}
