import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { http, unwrap } from '../../shared/api/client';

/** @param date a captured day; undefined: today, live */
export const dailyQuery = (anken: string, date: string | undefined) => queryOptions({
  queryKey: ['daily', anken, date ?? null] as const,
  queryFn: () => unwrap(http.GET('/api/v1/daily', { params: { query: { anken, ...(date ? { date } : {}) } } })),
  placeholderData: (previous, query) => query?.queryKey[1] === anken ? previous : undefined,
});

/** Capture returns the live view. Only past days need to refresh their list of snapshots. */
export function useCapture(anken: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => unwrap(http.POST('/api/v1/daily/snapshots', { params: { query: { anken } } })),
    onSuccess: async (view) => {
      const { content: { epic }, today, captured_at, captured_by, snapshots } = view;
      // A sync or note save may have refreshed the live data while the POST was pending.
      const merge = (current: typeof view | undefined) =>
        current ? { ...current, captured_at, captured_by, snapshots } : view;
      qc.setQueryData(dailyQuery(epic, undefined).queryKey, merge);
      qc.setQueriesData({ queryKey: dailyQuery(epic, today).queryKey }, merge);
      await qc.invalidateQueries({
        queryKey: ['daily', epic],
        predicate: ({ queryKey }) => queryKey[2] != null && queryKey[2] !== today,
      });
    },
  });
}

/** A blank note removes it. */
export function useSaveNote(anken: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ key, note }: { key: string; note: string }) =>
      unwrap(http.PUT('/api/v1/daily/notes/{key}', { params: { path: { key } }, body: { note } })),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['daily', anken, null] }); },
  });
}
