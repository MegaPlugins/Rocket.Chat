import { useRouteParameter, useRouter, useRole, useSetting } from '@rocket.chat/ui-contexts';
import type { Dispatch, SetStateAction } from 'react';
import { useState, useEffect } from 'react';

export const useStepRouting = (): [number, Dispatch<SetStateAction<number>>] => {
	const param = useRouteParameter('step');
	const router = useRouter();
	const hasAdminRole = useRole('admin');
	const hasOrganizationData = !!useSetting('Organization_Name');

	const [currentStep, setCurrentStep] = useState<number>(() => {
		const requiredStep = hasAdminRole || hasOrganizationData ? 2 : 1;
		if (!param) {
			return requiredStep;
		}

		const requestedStep = Number.parseInt(param, 10);
		if (Number.isFinite(requestedStep) && requestedStep >= 1) {
			return Math.min(requestedStep, 2);
		}

		return requiredStep;
	});

	useEffect(() => {
		const requiredStep = hasAdminRole || hasOrganizationData ? 2 : 1;
		if (currentStep !== requiredStep) {
			setCurrentStep(requiredStep);
			router.navigate(`/setup-wizard/${requiredStep}`);
			return;
		}

		router.navigate(`/setup-wizard/${currentStep}`);
	}, [router, currentStep, hasAdminRole, hasOrganizationData]);

	return [currentStep, setCurrentStep];
};
