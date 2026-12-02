import type { IUpload } from '@rocket.chat/core-typings';
import { Messages, Subscriptions, Uploads, Users } from '@rocket.chat/models';
import sharp from 'sharp';

import { canAccessRoomIdAsync } from '../../../authorization/server/functions/canAccessRoom';
import { canSendMessageAsync } from '../../../authorization/server/functions/canSendMessage';
import { applyAirGappedRestrictionsValidation } from '../../../license/server/airGappedRestrictionsWrapper';
import { settings } from '../../../settings/server';
import { executeSendMessage } from '../../../lib/server/methods/sendMessage';
import { fileUploadIsValidContentType } from '../../../utils/server/restrictions';
import { FileUpload } from './FileUpload';
import { FansClubeMediaJournal, type MediaUploadRecord } from './FansClubeMediaJournal';
import { FansClubeStorageManagement } from './FansClubeStorageManagement';

export const externalStore = 'FansClubeExternal:Uploads';

function pilotEnabledForRoom(roomId: string): boolean {
	const allowedRoomId = process.env.FANSCLUBE_EXTERNAL_MEDIA_PILOT_ROOM_ID?.trim();
	return process.env.FANSCLUBE_EXTERNAL_MEDIA_PILOT === 'true' && !!allowedRoomId && allowedRoomId === roomId;
}

async function authorize(userId: string, roomId: string, write: boolean): Promise<void> {
	const user = await Users.findOneById(userId);
	if (!user?.active || !user.username || user.type !== 'user' ||
		!(await Subscriptions.findOneByRoomIdAndUserId(roomId, userId)) ||
		!(await canAccessRoomIdAsync(roomId, userId))) throw new Error('Media access denied');
	if (write) {
		const room = await canSendMessageAsync(roomId, { uid: userId, username: user.username, type: user.type });
		if (room.encrypted || room.t !== 'c') throw new Error('Unsupported media room');
	}
}

async function validate(record: Pick<MediaUploadRecord, 'roomId' | 'userId' | 'name' | 'type' | 'bytes'>) {
	await authorize(record.userId, record.roomId, true);
	// Support every file type accepted by Rocket.Chat's configured upload policy.
	// Keep a bounded transfer size; the limit is not a media-type restriction.
	const configuredMax = Number(settings.get('FileUpload_MaxFileSize'));
	if (!fileUploadIsValidContentType(record.type) || !Number.isSafeInteger(record.bytes) || record.bytes < 1 || (configuredMax > 0 && record.bytes > configuredMax) ||
		!record.name || record.name.length > 200 || /[\x00-\x1f\x7f/\\]/.test(record.name)) throw new Error('Unsupported file');
	if (settings.get('Message_Attachments_Strip_Exif')) throw new Error('Direct upload unavailable while EXIF processing is enabled');
}

export class FansClubeMediaService {
	static async eligibility(userId: string, roomId: string): Promise<{ eligible: boolean }> {
		await authorize(userId, roomId, true);
		const manager = FansClubeStorageManagement.fromMountedSecrets();
		// Native upload is allowed only when this room has no explicit external-storage binding.
		// A configured room must never silently fall back when the pilot is disabled or misconfigured.
		if (!(await manager.hasRoomStorageBinding(roomId))) return { eligible: false };
		if (!pilotEnabledForRoom(roomId)) throw new Error('External media pilot disabled for configured room');
		await manager.resolveRoomStorage(roomId);
		return { eligible: true };
	}
	static async begin(userId: string, roomId: string, name: string, type: string, bytes: number) {
		// Fail closed until byte-level moderation and native upload hooks are homologated.
		if (!pilotEnabledForRoom(roomId)) throw new Error('External media pilot disabled');
		await validate({ userId, roomId, name, type, bytes });
		const manager = FansClubeStorageManagement.fromMountedSecrets();
		const { ownerId, storageId, storage } = await manager.resolveRoomStorage(roomId);
		const record = await FansClubeMediaJournal.create({ userId, roomId, name, type, bytes, ownerId, storageId });
		const url = await storage.createStagedUploadUrl(roomId, record._id, type, bytes);
		return { uploadId: record._id, url, expiresIn: 300, headers: { 'Content-Type': type } };
	}

	static async confirm(userId: string, roomId: string, uploadId: string, caption: string, metadata: { tmid?: string; description?: string; width?: number; height?: number } = {}) {
		await authorize(userId, roomId, true);
		const prior = await FansClubeMediaJournal.find(uploadId, userId, roomId);
		if (!prior) throw new Error('Upload unavailable');
		const existing = await Messages.findOneById(prior.messageId);
		if (existing?.rid === roomId && existing.u._id === userId && existing.file?._id === prior.finalId) {
			if (prior.state === 'finalizing') await FansClubeMediaJournal.publish(prior);
			else if (prior.state !== 'published') throw new Error('Media unavailable');
			return { messageId: prior.messageId };
		}
		if (process.env.FANSCLUBE_EXTERNAL_MEDIA_PILOT !== 'true') throw new Error('External media pilot disabled');
		await validate(prior);
		const manager = FansClubeStorageManagement.fromMountedSecrets();
		const currentOwner = await manager.resolveRoomOwner(roomId);
		if (currentOwner !== prior.ownerId) throw new Error('Media ownership changed');
		const { storage } = await manager.resolveMediaStorage(prior.ownerId, prior.storageId);
		const record = await FansClubeMediaJournal.claim(uploadId, userId, roomId);
		if (!record) throw new Error('Upload already claimed or expired');
		try {
			await storage.finalizeStagedUpload(roomId, uploadId, record.finalId, record.type, record.bytes);
			await authorize(userId, roomId, true);
			const content = await storage.readFinalContent(roomId, record.finalId, record.type, record.bytes);
			if (!(await FileUpload.validateFileUpload({ _id: record.finalId, rid: roomId, userId, name: record.name, type: record.type, size: record.bytes }, content))) throw new Error('Media upload denied');
			const path = FileUpload.getPath(record.finalId + '/' + encodeURIComponent(record.name));
			const file: IUpload = {
				_id: record.finalId, rid: roomId, userId, name: record.name, type: record.type, size: record.bytes,
				store: externalStore, path, url: path, description: metadata.description, complete: true, uploading: false, progress: 1,
				typeGroup: record.type.startsWith('image/') ? 'image' : record.type.startsWith('video/') ? 'video' : 'file', uploadedAt: new Date(),
			};
			await Uploads.insertOne(file);
			const ref = { _id: file._id, name: record.name, type: record.type, size: record.bytes, format: '' };
			const description = typeof metadata.description === 'string' ? metadata.description.slice(0, 1000) : undefined;
			const attachment: Record<string, unknown> = {
				type: 'file', title: record.name, description, title_link: path, title_link_download: true, size: record.bytes,
			};
			if (record.type.startsWith('image/')) {
				attachment.image_url = path; attachment.image_type = record.type; attachment.image_size = record.bytes;
				try {
					const imageMetadata = await sharp(content, { failOn: 'none' }).metadata();
					if (imageMetadata.width && imageMetadata.height) attachment.image_dimensions = { width: imageMetadata.width, height: imageMetadata.height };
					attachment.image_preview = await sharp(content, { failOn: 'none' }).resize(32, 32, { fit: 'inside' }).jpeg({ quality: 35 }).toBuffer().then((preview) => preview.toString('base64'));
				} catch {
					// Keep the original protected image link if the image decoder cannot create a preview.
				}
			} else if (record.type.startsWith('video/')) {
				attachment.video_url = path; attachment.video_type = record.type; attachment.video_size = record.bytes;
			} else if (record.type.startsWith('audio/')) {
				attachment.audio_url = path; attachment.audio_type = record.type; attachment.audio_size = record.bytes;
			} else {
				attachment.format = record.name.includes('.') ? record.name.split('.').pop() : '';
			}
			await applyAirGappedRestrictionsValidation(() => executeSendMessage(userId, {
				_id: record.messageId, rid: roomId, msg: caption, groupable: false, ...(metadata.tmid ? { tmid: metadata.tmid } : {}),
				file: ref, files: [ref], attachments: [attachment as any],
			}));
			const message = await Messages.findOneById(record.messageId);
			if (!message || message.rid !== roomId || message.u._id !== userId || message.file?._id !== record.finalId) throw new Error('Media message not published');
			await FansClubeMediaJournal.publish(record);
			try { await storage.deleteStagedUpload(roomId, uploadId); } catch { /* durable cleanup still required */ }
			return { messageId: record.messageId };
		} catch {
			// Do not retry an ambiguous copy or delete a potentially published file.
			// Keep the durable claim for reconciliation by message ID.
			throw new Error('Media finalization incomplete');
		}
	}

	static async download(userId: string, fileId: string, forceDownload = false, filename = 'file') {
		const record = await FansClubeMediaJournal.findByFinalId(fileId);
		if (!record || record.state !== 'published') throw new Error('Media unavailable');
		await authorize(userId, record.roomId, false);
		// Recheck authoritative ownership and active VIP entitlement on every playback grant.
		if (await FansClubeStorageManagement.fromMountedSecrets().authorizePlaybackOwner(record.roomId, userId) !== record.ownerId) throw new Error('Media access denied');
		const file = await Uploads.findOneById(fileId);
		const message = await Messages.findOneById(record.messageId);
		if (!file || file.store !== externalStore || file.rid !== record.roomId || !message ||
			message.rid !== record.roomId || message.file?._id !== fileId || message._hidden) throw new Error('Media unavailable');
		const { storage } = await FansClubeStorageManagement.fromMountedSecrets().resolveMediaStorage(record.ownerId, record.storageId);
		return storage.createDownloadUrl(record.roomId, fileId, filename, forceDownload);
	}

	/** Recover proven publications; ambiguous missing messages are quarantined, never
	 * republished or destructively cleaned while a delayed writer could still exist.
	 */
	static async cleanup(): Promise<void> {
		for (const record of await FansClubeMediaJournal.cleanupCandidates(new Date())) {
			try {
				if (record.state === 'pending' && !(await FansClubeMediaJournal.expire(record))) continue;
				if (record.state === 'finalizing') {
					const message = await Messages.findOneById(record.messageId);
					const file = await Uploads.findOneById(record.finalId);
					if (message?.rid === record.roomId && message.u._id === record.userId &&
						message.file?._id === record.finalId && file?.store === externalStore &&
						file.rid === record.roomId && file.userId === record.userId) {
						await FansClubeMediaJournal.publish(record);
					} else {
						// A missing message is not proof that an in-flight writer is dead.
						// Preserve final object and journal for explicit reconciliation.
						await FansClubeMediaJournal.deferRecovery(record);
						continue;
					}
				}
				if (record.state === 'deleting') await this.remove(record.finalId);
				if (record.expiresAt <= new Date() && !record.stagingCleanedAt) {
					const { storage } = await FansClubeStorageManagement.fromMountedSecrets().resolveMediaStorage(record.ownerId, record.storageId);
					await storage.deleteStagedUpload(record.roomId, record._id);
					await FansClubeMediaJournal.markStagingCleaned(record);
				}
			} catch {
				// Keep durable record for next scheduled attempt; never log upstream URL/credentials.
			}
		}
	}

	static async remove(fileId: string): Promise<void> {
		const record = await FansClubeMediaJournal.findByFinalId(fileId);
		if (!record) throw new Error('Media identity unavailable');
		if (record.state === 'deleted') return;
		await FansClubeMediaJournal.markDeleting(record);
		const { storage } = await FansClubeStorageManagement.fromMountedSecrets().resolveMediaStorage(record.ownerId, record.storageId);
		await storage.deleteObject(record.roomId, fileId);
		await Uploads.deleteFile(fileId);
		await FansClubeMediaJournal.markDeleted(record);
	}
}
