import { FansClubeCapabilities } from '@rocket.chat/core-services';
import { check } from 'meteor/check';
import { Meteor } from 'meteor/meteor';

Meteor.methods({
	async 'fansclube:getCapabilities'(): Promise<string[]> {
		return FansClubeCapabilities.getCapabilities();
	},
	async 'fansclube:hasCapability'(capability: string): Promise<boolean> {
		check(capability, String);
		return FansClubeCapabilities.hasCapability(capability);
	},
});
