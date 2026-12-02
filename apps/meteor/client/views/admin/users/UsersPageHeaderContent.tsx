import { Button, ButtonGroup } from '@rocket.chat/fuselage';
import { usePermission, useRouter } from '@rocket.chat/ui-contexts';
import React from 'react';
import { useTranslation } from 'react-i18next';

import AssignExtensionButton from './voip/AssignExtensionButton';
import { useVoipExtensionPermission } from './voip/hooks/useVoipExtensionPermission';

const UsersPageHeaderContent = () => {
	const { t } = useTranslation();
	const router = useRouter();
	const canCreateUser = usePermission('create-user');
	const canBulkCreateUser = usePermission('bulk-register-user');
	const canManageVoipExtension = useVoipExtensionPermission();

	return (
		<ButtonGroup>
			{canManageVoipExtension && <AssignExtensionButton />}
			{canBulkCreateUser && <Button icon='mail' onClick={() => router.navigate('/admin/users/invite')}>{t('Invite')}</Button>}
			{canCreateUser && <Button icon='user-plus' onClick={() => router.navigate('/admin/users/new')}>{t('New_user')}</Button>}
		</ButtonGroup>
	);
};

export default UsersPageHeaderContent;
