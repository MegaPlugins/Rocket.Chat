/**
 * Prefix an Apps Engine translation key with its owning app identifier.
 * This small utility is local to the Community Apps Engine integration.
 */
export const getI18nKeyForApp = (key: string | undefined, appId: string): string => (key ? `${appId}.${key}` : '');
