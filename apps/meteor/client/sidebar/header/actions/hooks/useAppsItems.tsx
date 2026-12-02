import type { GenericMenuItemProps } from '@rocket.chat/ui-client';

import { useUserDropdownAppsActionButtons } from '../../../../hooks/useAppActionButtons';

/** Rocket.Chat marketplace navigation is disabled in the independent FansClube distribution. */
export const useAppsItems = (): GenericMenuItemProps[] => {
	const appBoxItems = useUserDropdownAppsActionButtons();
	return appBoxItems.isSuccess ? appBoxItems.data : [];
};
