/**
 * Hosted Rocket.Chat Cloud NPS surveys are not supported in FansClube.
 */
export function getAndCreateNpsSurvey(_npsId: string): Promise<boolean> {
	return Promise.resolve(false);
}
