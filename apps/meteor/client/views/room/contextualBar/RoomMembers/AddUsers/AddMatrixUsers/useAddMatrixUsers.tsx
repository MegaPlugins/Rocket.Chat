import { useMutation } from '@tanstack/react-query';

/** Matrix federation user invitations are disabled in FansClube. */
export const useAddMatrixUsers = () => useMutation(async (_args: unknown) => {
	throw new Error('Matrix federation is disabled in FansClube');
});
