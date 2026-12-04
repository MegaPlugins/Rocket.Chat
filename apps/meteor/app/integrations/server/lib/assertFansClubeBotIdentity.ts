import { Users } from '@rocket.chat/models';
import { Meteor } from 'meteor/meteor';

/**
 * A non-admin integration credential may only publish as the bot identity
 * represented by that credential. The owner relation is written only by the
 * server-side bot provisioning endpoint; it is never accepted from clients.
 */
export const assertFansClubeBotIdentity = async (credentialUserId: string, integrationUsername: string): Promise<void> => {
	const credentialUser = await Users.findOneById(credentialUserId, {
		projection: { _id: 1, username: 1, roles: 1, fansclubeBotOwnerId: 1 },
	});

	if (
		!credentialUser ||
		!credentialUser.roles?.includes('bot') ||
		!credentialUser.fansclubeBotOwnerId ||
		!credentialUser.username ||
		credentialUser.username !== integrationUsername
	) {
		throw new Meteor.Error('error-fansclube-bot-ownership-required', 'The credential must belong to the bot identity configured on this integration.');
	}

	const owner = await Users.findOneById(credentialUser.fansclubeBotOwnerId, { projection: { _id: 1, active: 1 } });
	if (!owner?.active) {
		throw new Meteor.Error('error-fansclube-bot-owner-inactive', 'The bot owner account is unavailable.');
	}
};
