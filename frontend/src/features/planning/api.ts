import { queryOptions, useIsMutating, useMutation, useQueryClient } from '@tanstack/react-query';
import { http, unwrap } from '../../shared/api/client';
import type { Schemas } from '../../shared/api/types';
import { errorMessage } from '../../shared/api/errors';
import { useToast } from '../../shared/state/toast';
import { clearSubmitted } from './model/pending';
import { ankenParam } from '../../shared/state/anken';

export const planningQuery = (start: string, weeks: number, anken: string | null) => queryOptions({
  queryKey: ['planning', start, weeks, anken] as const,
  placeholderData: (previous, query) => query?.queryKey[3] === anken ? previous : undefined,
  queryFn: () => unwrap(http.GET('/api/v1/planning', { params: { query: { start, weeks, ...ankenParam(anken) } } })),
});

export const planningPreviewQuery = (start: string, changes: Schemas['PlanChangeIn'][], anken: string | null) => queryOptions({
  queryKey: ['planning-preview', start, changes, anken] as const,
  placeholderData: (previous, query) => query?.queryKey[3] === anken ? previous : undefined,
  queryFn: () => unwrap(http.POST('/api/v1/planning/preview', { params: { query: ankenParam(anken) }, body: { start, changes, allow_unavailable: true } })),
  enabled: changes.length > 0,
  retry: false,
});

/** The five steps of the function that sub-task `key` belongs to. */
export const functionOfQuery = (key: string) => ({
  queryKey: ['function-of', key] as const,
  queryFn: () => unwrap(http.GET('/api/v1/tickets/{key}/function', { params: { path: { key } } })),
  enabled: !!key,
});

export function usePushPlan(anken: string | null) {
  const qc = useQueryClient();
  const toast = useToast();
  const mutationKey = ['write', 'plan', anken] as const;
  const isPending = useIsMutating({ mutationKey, exact: true }) > 0;
  const { mutate } = useMutation({
    mutationKey,
    mutationFn: (changes: Schemas['PlanChangeIn'][]) => unwrap(http.POST('/api/v1/planning/push', { params: { query: ankenParam(anken) }, body: { changes } })),
    onSuccess: async (_, changes) => {
      try {
        await qc.invalidateQueries();
      } finally {
        clearSubmitted(anken, changes);
        toast(`Written to Jira · ${changes.length} plan change${changes.length > 1 ? 's' : ''} from Planning`);
      }
    },
    onError: (e) => toast(errorMessage(e), true),
  });
  return { mutate, isPending };
}
