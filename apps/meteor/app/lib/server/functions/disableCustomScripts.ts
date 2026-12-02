/**
 * Community/FansClube has no trial-license policy. Preserve the explicit
 * operator-controlled safety switch without consulting a Rocket.Chat license.
 */
export const disableCustomScripts = (): boolean => process.env.DISABLE_CUSTOM_SCRIPTS === 'true';
