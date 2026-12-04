import { Users } from '@rocket.chat/models';
import { Meteor } from 'meteor/meteor';

/**
 * Validate that an API credential belongs to a server-provisioned FansClube bot
 * and that its human owner account is still active.
 */
export const assertFansClubeBotCredential = async (credentialUserId: string) => {
	const credentialUser = await Users.findOneById(credentialUserId, {
		projection: { _id: 1, username: 1, roles: 1, fansclubeBotOwnerId: 1 },
	});

	if (!credentialUser || !credentialUser.roles?.includes('bot') || !credentialUser.fansclubeBotOwnerId || !credentialUser.username) {
		throw new Meteor.Error('error-fansclube-bot-ownership-required', 'A provisioned FansClube bot credential is required.');
	}

	const owner = await Users.findOneById(credentialUser.fansclubeBotOwnerId, { projection: { _id: 1, active: 1 } });
	if (!owner?.active) {
		throw new Meteor.Error('error-fansclube-bot-owner-inactive', 'The bot owner account is unavailable.');
	}

	return credentialUser;
};

/**
 * A bot credential may only create/update an integration that publishes as
 * the exact bot identity represented by that credential.
 */
export const assertFansClubeBotIdentity = async (credentialUserId: string, integrationUsername: string): Promise<void> => {
	const credentialUser = await assertFansClubeBotCredential(credentialUserId);
	if (credentialUser.username !== integrationUsername) {
		throw new Meteor.Error('error-fansclube-bot-ownership-required', 'The credential must belong to the bot identity configured on this integration.');
	}
};
