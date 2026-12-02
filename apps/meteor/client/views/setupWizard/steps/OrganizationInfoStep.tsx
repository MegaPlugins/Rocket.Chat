import type { ISetting } from '@rocket.chat/core-typings';
import { OrganizationInfoPage } from '@rocket.chat/onboarding-ui';
import type { TranslationKey } from '@rocket.chat/ui-contexts';
import { useRole, useSetting, useTranslation } from '@rocket.chat/ui-contexts';
import type { ComponentProps, ReactElement } from 'react';
import React from 'react';

import { useSetupWizardContext } from '../contexts/SetupWizardContext';

const getSettingOptions = (
	settings: Array<ISetting> | undefined,
	settingId: ISetting['_id'],
	t: ReturnType<typeof useTranslation>,
): Array<[key: string, text: string]> => {
	if (!settings) {
		return [];
	}

	const setting = settings.find(({ _id }) => _id === settingId);

	if (!setting?.values) {
		return [];
	}

	return setting.values.map(({ i18nLabel, key }) => [String(key), t(i18nLabel as TranslationKey)]);
};

const OrganizationInfoStep = (): ReactElement => {
	const t = useTranslation();
	const hasAdminRole = useRole('admin');
	const organizationName = useSetting('Organization_Name');
	const organizationIndustry = useSetting('Industry');
	const organizationSize = useSetting('Size');
	const country = useSetting('Country');

	const {
		setupWizardData: { organizationData },
		setSetupWizardData,
		saveOrganizationData,
		settings,
		goToPreviousStep,
		completeSetupWizard,
		currentStep,
		maxSteps,
	} = useSetupWizardContext();

	const countryOptions = getSettingOptions(settings, 'Country', t);
	const organizationIndustryOptions = getSettingOptions(settings, 'Industry', t);
	const organizationSizeOptions = getSettingOptions(settings, 'Size', t);
	const initialValues = {
		organizationName: organizationData.organizationName || String(organizationName || ''),
		organizationIndustry: organizationData.organizationIndustry || String(organizationIndustry || ''),
		organizationSize: organizationData.organizationSize || String(organizationSize || ''),
		country: organizationData.country || String(country || ''),
	};

	const handleSubmit: ComponentProps<typeof OrganizationInfoPage>['onSubmit'] = async (data) => {
		setSetupWizardData((previous) => ({ ...previous, organizationData: data }));
		await saveOrganizationData(data);
		await completeSetupWizard();
	};

	return (
		<OrganizationInfoPage
			initialValues={initialValues}
			onSubmit={handleSubmit}
			onBackButtonClick={!hasAdminRole ? goToPreviousStep : undefined}
			currentStep={currentStep}
			stepCount={maxSteps}
			organizationIndustryOptions={organizationIndustryOptions}
			organizationSizeOptions={organizationSizeOptions}
			countryOptions={countryOptions}
		/>
	);
};

export default OrganizationInfoStep;
