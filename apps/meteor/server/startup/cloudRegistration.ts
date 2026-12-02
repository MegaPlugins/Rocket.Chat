/**
 * FansClube does not require or initiate Rocket.Chat Cloud workspace
 * registration. Completing the local setup wizard must remain independent
 * from any external workspace registration.
 */
export async function ensureCloudWorkspaceRegistered(): Promise<void> {
	// Intentionally empty: FansClube has no Rocket.Chat Cloud registration.
}
