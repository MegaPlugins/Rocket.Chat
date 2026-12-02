import { useMutation } from '@tanstack/react-query';

/** Enterprise audit search is not included in the FansClube Community client. */
export const useAuditMutation = (_type: string) => useMutation(async (_fields: unknown) => []);
