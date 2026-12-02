import type { IPresence } from '@rocket.chat/core-services';
import { ServiceClassInternal } from '@rocket.chat/core-services';
import type { IUser } from '@rocket.chat/core-typings';
import { UserStatus } from '@rocket.chat/core-typings';
import { Users, UsersSessions } from '@rocket.chat/models';

/**
 * FansClube's first-party, single-process presence implementation.
 * It stores active sessions in the existing user-session model and broadcasts
 * status changes through the local service broker. It has no license ceiling.
 */
export class FansClubePresenceService extends ServiceClassInternal implements IPresence {
	protected name = 'presence';

	private broadcastEnabled = true;
	private readonly activeConnections = new Map<string, string>();
	private peakConnections = 0;

	async newConnection(
		uid: string | undefined,
		session: string | undefined,
		nodeId: string,
	): Promise<{ uid: string; connectionId: string } | undefined> {
		if (!uid || !session) {
			return;
		}

		await UsersSessions.addConnectionById(uid, {
			id: session,
			instanceId: nodeId,
			status: UserStatus.ONLINE,
		});
		this.activeConnections.set(session, nodeId);
		this.peakConnections = Math.max(this.peakConnections, this.activeConnections.size);
		await this.updateUserPresence(uid);

		return { uid, connectionId: session };
	}

	async removeConnection(
		uid: string | undefined,
		session: string | undefined,
		_nodeId: string,
	): Promise<{ uid: string; session: string } | undefined> {
		if (!uid || !session) {
			return;
		}

		await UsersSessions.removeConnectionByConnectionId(session);
		this.activeConnections.delete(session);
		await this.updateUserPresence(uid);

		return { uid, session };
	}

	async removeLostConnections(nodeID: string): Promise<string[]> {
		if (!nodeID) {
			return [];
		}

		const affectedUsers = await UsersSessions.findByInstanceId(nodeID).toArray();
		const result = await UsersSessions.removeConnectionsFromInstanceId(nodeID);
		if (!result.modifiedCount) {
			return [];
		}

		for (const user of affectedUsers) {
			for (const connection of user.connections || []) {
				if (connection.instanceId === nodeID && this.activeConnections.get(connection.id) === nodeID) {
					this.activeConnections.delete(connection.id);
				}
			}
			await this.updateUserPresence(user._id);
		}
		return affectedUsers.map(({ _id }) => _id);
	}

	async setStatus(uid: string, status: UserStatus, statusText?: string): Promise<boolean> {
		const user = await Users.findOneById<Pick<IUser, 'username' | 'roles' | 'status' | 'name'>>(uid, {
			projection: { username: 1, roles: 1, status: 1, name: 1 },
		});
		if (!user) {
			return false;
		}

		const sessions = (await UsersSessions.findOneById(uid)) || { connections: [] };
		const connectionStatus = this.resolveConnectionStatus(sessions.connections);
		const resolvedStatus = connectionStatus === UserStatus.OFFLINE || status === UserStatus.OFFLINE
			? UserStatus.OFFLINE
			: status === UserStatus.ONLINE
				? connectionStatus
				: status;
		const result = await Users.updateStatusById(uid, {
			statusDefault: status,
			status: resolvedStatus,
			statusConnection: connectionStatus,
			statusText,
		});

		if (result.modifiedCount) {
			this.broadcast({ _id: uid, username: user.username, name: user.name, roles: user.roles || [], status: resolvedStatus, statusText }, user.status);
		}
		return Boolean(result.modifiedCount);
	}

	async setConnectionStatus(uid: string, status: UserStatus, session: string): Promise<boolean> {
		const result = await UsersSessions.updateConnectionStatusById(uid, session, status);
		await this.updateUserPresence(uid);
		return Boolean(result.modifiedCount);
	}

	async updateUserPresence(uid: string): Promise<void> {
		const user = await Users.findOneById<Pick<IUser, 'username' | 'statusDefault' | 'statusText' | 'roles' | 'status' | 'name'>>(uid, {
			projection: { username: 1, statusDefault: 1, statusText: 1, roles: 1, status: 1, name: 1 },
		});
		if (!user) {
			return;
		}

		const sessions = (await UsersSessions.findOneById(uid)) || { connections: [] };
		const connectionStatus = this.resolveConnectionStatus(sessions.connections);
		const statusDefault = user.statusDefault || UserStatus.ONLINE;
		const status = connectionStatus === UserStatus.OFFLINE || statusDefault === UserStatus.OFFLINE
			? UserStatus.OFFLINE
			: statusDefault === UserStatus.ONLINE
				? connectionStatus
				: statusDefault;

		const result = await Users.updateStatusById(uid, { status, statusConnection: connectionStatus });
		if (result.modifiedCount) {
			this.broadcast(
				{ _id: uid, username: user.username, name: user.name, roles: user.roles || [], status, statusText: user.statusText },
				user.status,
			);
		}
	}

	toggleBroadcast(enabled: boolean): void {
		this.broadcastEnabled = enabled;
	}

	getConnectionCount(): { current: number; max: number } {
		return { current: this.activeConnections.size, max: Number.MAX_SAFE_INTEGER };
	}

	getPeakConnections(reset = false): number {
		const peak = this.peakConnections;
		if (reset) {
			this.resetPeakConnections();
		}
		return peak;
	}

	resetPeakConnections(): void {
		this.peakConnections = this.activeConnections.size;
	}

	private resolveConnectionStatus(connections: { status?: UserStatus }[]): UserStatus {
		if (connections.some(({ status }) => status === UserStatus.ONLINE)) {
			return UserStatus.ONLINE;
		}
		if (connections.some(({ status }) => status === UserStatus.BUSY)) {
			return UserStatus.BUSY;
		}
		if (connections.some(({ status }) => status === UserStatus.AWAY)) {
			return UserStatus.AWAY;
		}
		return UserStatus.OFFLINE;
	}

	private broadcast(
		user: Pick<IUser, '_id' | 'username' | 'name' | 'status' | 'statusText' | 'roles'>,
		previousStatus: UserStatus | undefined,
	): void {
		if (!this.broadcastEnabled) {
			return;
		}
		void this.api?.broadcast('presence.status', { user, previousStatus });
	}
}
