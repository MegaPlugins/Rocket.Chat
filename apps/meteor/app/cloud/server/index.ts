/**
 * FansClube isolation boundary.
 *
 * The product does not register, authenticate, synchronize, or exchange
 * workspace data with Rocket.Chat Cloud. The former Cloud RPC methods and
 * startup synchronization are intentionally not loaded from this module.
 *
 * Keep this module as a compatibility boundary for any remaining imports;
 * Cloud access is explicitly unavailable.
 */
export async function getWorkspaceAccessToken(): Promise<never> {
	throw new Error('Rocket.Chat Cloud integration is disabled in FansClube');
}

export async function getWorkspaceAccessTokenWithScope(): Promise<never> {
	throw new Error('Rocket.Chat Cloud integration is disabled in FansClube');
}
