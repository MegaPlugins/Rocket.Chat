import { useCallback } from 'react';

/** Device Management is not part of the FansClube Community client. */
export const useDeviceLogout = (_sessionId: string, _endpoint: string): ((onReload: () => void) => void) =>
	useCallback((_onReload: () => void) => undefined, []);
