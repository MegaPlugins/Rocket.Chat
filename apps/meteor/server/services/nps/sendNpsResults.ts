/**
 * Hosted Rocket.Chat Cloud NPS reporting is not supported in FansClube.
 */
export async function sendNpsResults(_npsId: string, _data: unknown): Promise<boolean> {
	return false;
}
