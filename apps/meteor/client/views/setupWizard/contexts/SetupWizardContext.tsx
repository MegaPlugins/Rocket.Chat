import type { ISetting } from '@rocket.chat/core-typings';
import type { AdminInfoPage, OrganizationInfoPage } from '@rocket.chat/onboarding-ui';
import type { ComponentProps, Dispatch, SetStateAction } from 'react';
import { createContext, useContext } from 'react';

type OrganizationData = Parameters<ComponentProps<typeof OrganizationInfoPage>['onSubmit']>[0];

type SetupWizardData = {
	organizationData: OrganizationData;
};

type SetupWizardContextValue = {
	setupWizardData: SetupWizardData;
	setSetupWizardData: Dispatch<SetStateAction<SetupWizardData>>;
	loaded: boolean;
	settings: Array<ISetting>;
	currentStep: number;
	validateEmail: (email: string) => string | true;
	goToPreviousStep: () => void;
	goToNextStep: () => void;
	registerAdminUser: (user: Omit<Parameters<ComponentProps<typeof AdminInfoPage>['onSubmit']>[0], 'keepPosted'>) => Promise<void>;
	saveOrganizationData: (data: OrganizationData) => Promise<void>;
	completeSetupWizard: () => Promise<void>;
	maxSteps: number;
};

export const SetupWizardContext = createContext<SetupWizardContextValue>({
	setupWizardData: {
		organizationData: {
			organizationName: '',
			organizationIndustry: '',
			organizationSize: '',
			country: '',
		},
	},
	setSetupWizardData: (data) => data,
	loaded: false,
	settings: [],
	goToPreviousStep: () => undefined,
	goToNextStep: () => undefined,
	registerAdminUser: async () => undefined,
	saveOrganizationData: async () => undefined,
	validateEmail: () => true,
	currentStep: 1,
	completeSetupWizard: async () => undefined,
	maxSteps: 2,
});

export const useSetupWizardContext = (): SetupWizardContextValue => useContext(SetupWizardContext);
