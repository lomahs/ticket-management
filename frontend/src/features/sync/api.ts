import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { http, unwrap } from '../../shared/api/client';
import { metaQuery } from '../../shared/api/queries';

/** The sync mutation's key, so the shell can show a running sync without holding the mutation. */
export const SYNC_KEY = ['sync'] as const;

type SyncResult = Awaited<ReturnType<typeof runSync>>;
const runSync = (full: boolean) => unwrap(http.POST('/api/v1/sync', { body: { full } }));

/** Whether a sync runs, started here or elsewhere. */
export function useSyncRunning(): boolean {
  const status = useQuery(metaQuery).data?.sync.status;
  return useIsMutating({ mutationKey: SYNC_KEY }) > 0 || status === 'running';
}

/**
 * Runs a Jira sync. `done` and `failed` belong to the mutation itself, so they still run when the component that started it
 * is gone (the account menu closes while a sync runs); callbacks passed to `mutate` would not.
 */
export function useSyncNow(on: { done?: (r: SyncResult) => void; failed?: (e: unknown) => void } = {}) {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: SYNC_KEY,
    mutationFn: runSync,
    onSuccess: on.done,
    onError: on.failed,
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['meta'] }); },
  });
}
