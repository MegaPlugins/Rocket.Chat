/**
 * Hosted Rocket.Chat Cloud NPS surveys are not supported in FansClube.
 */
export async function getAndCreateNpsSurvey(_npsId: string): Promise<boolean> {
	return false;
}
