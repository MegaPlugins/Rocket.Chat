/**
 * Rocket.Chat Cloud upsell and subscription flows are not part of FansClube.
 */
export const useUpsellActions = (_hasLicenseModule = false) => ({
	shouldShowUpsell: false,
	cloudWorkspaceHadTrial: false,
	handleManageSubscription: () => undefined,
	handleTalkToSales: () => undefined,
});
