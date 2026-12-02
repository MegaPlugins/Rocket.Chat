import type { IRoom } from '@rocket.chat/core-typings';

export type FederationConfigurationStatus = {
	appservice: {
		error?: string;
		ok: boolean;
		roundTrip: { durationMs: number };
	};
	externalReachability: {
		error?: string;
		ok: boolean;
	};
};

export interface IFederationService {
	verifyMatrixIds(matrixIds: string[]): Promise<Map<string, string>>;
	configurationStatus(): Promise<FederationConfigurationStatus>;
	markConfigurationValid(): Promise<void>;
	markConfigurationInvalid(): Promise<void>;
	beforeCreateRoom(room: Partial<IRoom>): Promise<void>;
	createDirectMessageRoomAndInviteUser(internalInviterId: string, internalRoomId: string, externalInviteeId: string): Promise<void>;
	deactivateRemoteUser(userId: string): Promise<void>;
}
