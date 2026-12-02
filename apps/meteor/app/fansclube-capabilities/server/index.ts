import { FansClubeCapabilities } from '@rocket.chat/core-services';
import { check } from 'meteor/check';
import { Meteor } from 'meteor/meteor';

Meteor.methods({
	'fansclube:getCapabilities'(): string[] {
		return FansClubeCapabilities.getCapabilities();
	},
	'fansclube:hasCapability'(capability: string): boolean {
		check(capability, String);
		return FansClubeCapabilities.hasCapability(capability);
	},
});
