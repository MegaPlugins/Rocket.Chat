import { useMutableCallback } from '@rocket.chat/fuselage-hooks';
import {
	useToastMessageDispatch,
	useSessionDispatch,
	useLoginWithPassword,
	useSettingSetValue,
	useSettingsDispatch,
	useMethod,
	useTranslation,
} from '@rocket.chat/ui-contexts';
import { Meteor } from 'meteor/meteor';
import type { ReactElement, ContextType } from 'react';
import React, { useCallback, useMemo, useState } from 'react';

import { callbacks } from '../../../../lib/callbacks';
import { validateEmail } from '../../../../lib/emailValidator';
import { SetupWizardContext } from '../contexts/SetupWizardContext';
import { useParameters } from '../hooks/useParameters';
import { useStepRouting } from '../hooks/useStepRouting';

const initialData: ContextType<typeof SetupWizardContext>['setupWizardData'] = {
	organizationData: {
		organizationName: '',
		organizationIndustry: '',
		organizationSize: '',
		country: '',
	},
};

const SetupWizardProvider = ({ children }: { children: ReactElement }): ReactElement => {
	const t = useTranslation();
	const [setupWizardData, setSetupWizardData] = useState<ContextType<typeof SetupWizardContext>['setupWizardData']>(initialData);
	const [currentStep, setCurrentStep] = useStepRouting();
	const { isSuccess, data } = useParameters();
	const dispatchToastMessage = useToastMessageDispatch();
	const dispatchSettings = useSettingsDispatch();

	const setShowSetupWizard = useSettingSetValue('Show_Setup_Wizard');
	const registerUser = useMethod('registerUser');
	const defineUsername = useMethod('setUsername');
	const loginWithPassword = useLoginWithPassword();
	const setForceLogin = useSessionDispatch('forceLogin');

	const goToPreviousStep = useCallback(() => setCurrentStep((step) => Math.max(1, step - 1)), [setCurrentStep]);
	const goToNextStep = useCallback(() => setCurrentStep((step) => Math.min(2, step + 1)), [setCurrentStep]);

	const _validateEmail = useCallback(
		(email: string): true | string => {
			if (!validateEmail(email)) {
				return t('Invalid_email');
			}

			return true;
		},
		[t],
	);

	const registerAdminUser = useCallback(
		async ({ fullname, username, email, password }): Promise<void> => {
			await registerUser({ name: fullname, username, email, pass: password });
			void callbacks.run('userRegistered', {});

			try {
				await loginWithPassword(email, password);
			} catch (error) {
				if (error instanceof Meteor.Error && error.error === 'error-invalid-email') {
					dispatchToastMessage({ type: 'success', message: t('We_have_sent_registration_email') });
					return;
				}
				if (error instanceof Error || typeof error === 'string') {
					dispatchToastMessage({ type: 'error', message: error });
				}
				throw error;
			}

			setForceLogin(false);
			await defineUsername(username);
			await dispatchSettings([{ _id: 'Organization_Email', value: email }]);
			void callbacks.run('usernameSet', {});
		},
		[registerUser, setForceLogin, defineUsername, dispatchSettings, loginWithPassword, dispatchToastMessage, t],
	);

	const saveOrganizationData = useCallback(
		async (organizationData: ContextType<typeof SetupWizardContext>['setupWizardData']['organizationData']): Promise<void> => {
			const { organizationName, organizationIndustry, organizationSize, country } = organizationData;

			await dispatchSettings([
				{ _id: 'Country', value: country },
				{ _id: 'Industry', value: organizationIndustry },
				{ _id: 'Size', value: organizationSize },
				{ _id: 'Organization_Name', value: organizationName },
			]);
		},
		[dispatchSettings],
	);

	const completeSetupWizard = useMutableCallback(async (): Promise<void> => {
		dispatchToastMessage({ type: 'success', message: t('Your_workspace_is_ready') });
		return setShowSetupWizard('completed');
	});

	const value = useMemo(
		() => ({
			setupWizardData,
			setSetupWizardData,
			currentStep,
			loaded: isSuccess,
			settings: data.settings,
			goToPreviousStep,
			goToNextStep,
			registerAdminUser,
			validateEmail: _validateEmail,
			saveOrganizationData,
			completeSetupWizard,
			maxSteps: 2,
		}),
		[
			setupWizardData,
			currentStep,
			isSuccess,
			data.settings,
			goToPreviousStep,
			goToNextStep,
			registerAdminUser,
			_validateEmail,
			saveOrganizationData,
			completeSetupWizard,
		],
	);

	return <SetupWizardContext.Provider value={value}>{children}</SetupWizardContext.Provider>;
};

export default SetupWizardProvider;
