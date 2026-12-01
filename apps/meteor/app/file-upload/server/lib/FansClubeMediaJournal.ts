import { randomUUID } from 'crypto';

import { db } from '../../../../server/database/utils';

export type MediaUploadRecord = {
	_id: string;
	ownerId: string;
	storageId: string;
	roomId: string;
	userId: string;
	name: string;
	type: string;
	bytes: number;
	finalId: string;
	messageId: string;
	state: 'pending' | 'finalizing' | 'published' | 'failed' | 'deleting' | 'deleted';
	createdAt: Date;
	expiresAt: Date;
	updatedAt: Date;
	stagingCleanedAt?: Date;
};

type NewMediaUpload = Pick<MediaUploadRecord, 'ownerId' | 'storageId' | 'roomId' | 'userId' | 'name' | 'type' | 'bytes'>;

/** Server-only journal. Never expose this collection via a Meteor publication.
 * A confirmation is claimed exactly once via a conditional MongoDB update.
 * Ambiguous copies/publications must be reconciled, never retried against the same final key.
 */
export class FansClubeMediaJournal {
	private static collection() {
		return db.collection<MediaUploadRecord>('fansclube_media_uploads');
	}

	static async create(input: NewMediaUpload): Promise<MediaUploadRecord> {
		const now = new Date();
		const record: MediaUploadRecord = {
			...input, _id: randomUUID(), finalId: randomUUID(), messageId: randomUUID(),
			state: 'pending', createdAt: now, updatedAt: now,
			expiresAt: new Date(now.getTime() + 10 * 60 * 1000),
		};
		await this.collection().insertOne(record);
		return record;
	}

	static async find(uploadId: string, userId: string, roomId: string): Promise<MediaUploadRecord | null> {
		return this.collection().findOne({ _id: uploadId, userId, roomId });
	}

	static async claim(uploadId: string, userId: string, roomId: string): Promise<MediaUploadRecord | null> {
		const now = new Date();
		const filter = { _id: uploadId, userId, roomId, state: 'pending' as const, expiresAt: { $gt: now } };
		const result = await this.collection().updateOne(filter, { $set: { state: 'finalizing', updatedAt: now } });
		if (result.modifiedCount !== 1) return null;
		return this.collection().findOne({ _id: uploadId, userId, roomId, state: 'finalizing' });
	}

	static async publish(record: MediaUploadRecord): Promise<void> {
		const result = await this.collection().updateOne(
			{ _id: record._id, userId: record.userId, roomId: record.roomId, finalId: record.finalId, messageId: record.messageId, state: 'finalizing' },
			{ $set: { state: 'published', updatedAt: new Date() } },
		);
		if (result.modifiedCount !== 1) throw new Error('Media publication conflict');
	}

	static async findByFinalId(finalId: string): Promise<MediaUploadRecord | null> {
		return this.collection().findOne({ finalId });
	}

	static async cleanupCandidates(now: Date, limit = 100): Promise<MediaUploadRecord[]> {
		return this.collection().find({
			$or: [
				{ state: 'pending', expiresAt: { $lte: now } },
				{ state: 'finalizing', updatedAt: { $lte: new Date(now.getTime() - 60 * 60 * 1000) } },
				{ state: 'deleting' },
				{ state: { $in: ['published', 'failed', 'deleted'] }, expiresAt: { $lte: now }, stagingCleanedAt: { $exists: false } },
			],
		}).sort({ updatedAt: 1 }).limit(limit).toArray();
	}

	static async expire(record: MediaUploadRecord): Promise<boolean> {
		const result = await this.collection().updateOne(
			{ _id: record._id, state: 'pending', expiresAt: { $lte: new Date() } },
			{ $set: { state: 'failed', updatedAt: new Date() } },
		);
		return result.modifiedCount === 1;
	}

	static async markStagingCleaned(record: MediaUploadRecord): Promise<void> {
		await this.collection().updateOne(
			{ _id: record._id, expiresAt: { $lte: new Date() }, state: { $in: ['published', 'failed', 'deleted'] } },
			{ $set: { stagingCleanedAt: new Date(), updatedAt: new Date() } },
		);
	}

	static async deferRecovery(record: MediaUploadRecord): Promise<void> {
		await this.collection().updateOne(
			{ _id: record._id, state: 'finalizing', updatedAt: record.updatedAt },
			{ $set: { updatedAt: new Date() } },
		);
	}

	static async markDeleting(record: MediaUploadRecord): Promise<void> {
		const result = await this.collection().updateOne(
			{ _id: record._id, finalId: record.finalId, state: { $in: ['published', 'deleting'] } },
			{ $set: { state: 'deleting', updatedAt: new Date() } },
		);
		if (result.matchedCount !== 1) throw new Error('Media deletion conflict');
	}

	static async markDeleted(record: MediaUploadRecord): Promise<void> {
		await this.collection().updateOne(
			{ _id: record._id, finalId: record.finalId, state: 'deleting' },
			{ $set: { state: 'deleted', updatedAt: new Date() } },
		);
	}

	static async fail(record: MediaUploadRecord): Promise<void> {
		await this.collection().updateOne(
			{ _id: record._id, finalId: record.finalId, state: 'finalizing' },
			{ $set: { state: 'failed', updatedAt: new Date() } },
		);
	}
}
