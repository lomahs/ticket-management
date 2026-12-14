import { useMutation, useQueryClient } from '@tanstack/react-query';
import { http, unwrap } from '../../shared/api/client';
import { errorMessage } from '../../shared/api/errors';
import { useToast } from '../../shared/state/toast';

/** The sync mutation's key, so the shell can show a running sync without holding the mutation. */
export const SYNC_KEY = ['sync'] as const;

type SyncResult = Awaited<ReturnType<typeof runSync>>;
const runSync = (full: boolean) => unwrap(http.POST('/api/v1/sync', { body: { full } }));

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
    onSettled: () => qc.invalidateQueries(),
  });
}

const FULL_SYNC_TOAST = 'full-sync';

/**
 * A full sync as a step of its own, e.g. after a Settings save: a toast while it runs (the top bar says Syncing… too), then
 * one when it is done or failed. The toasts belong to the mutation, so they show even when the page that started it is gone.
 */
export function useFullSync() {
  const toast = useToast();
  const sync = useSyncNow({
    done: (r) => (r.status === 'failed'
      ? toast(`Full sync failed: ${r.error ?? 'see Settings › Jira log'}`, true, FULL_SYNC_TOAST)
      : toast('Full sync done · every screen shows the new settings', 'success', FULL_SYNC_TOAST)),
    failed: (e) => toast(`Full sync failed: ${errorMessage(e)}`, true, FULL_SYNC_TOAST),
  });
  return () => {
    toast('Running a full sync with Jira…', 'progress', FULL_SYNC_TOAST);
    sync.mutate(true);
  };
}
