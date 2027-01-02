import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { http, unwrap } from '../../shared/api/client';
import type { Schemas } from '../../shared/api/types';

/** Every query of one anken's test cases starts with this key: a write refreshes them all. */
const key = (epic: string, ...rest: unknown[]) => ['testing', epic, ...rest] as const;
const path = (epic: string) => ({ params: { path: { epic } } });

/** The four settings, each the stored JSON text (or the default). */
export const testingConfigQuery = {
  queryKey: ['testing-config'] as const,
  queryFn: () => unwrap(http.GET('/api/v1/testing/config')) as Promise<Record<string, string>>,
  staleTime: 60_000,
};

export const sourceQuery = (epic: string) => ({
  queryKey: key(epic, 'source'),
  queryFn: () => unwrap(http.GET('/api/v1/testing/{epic}/source', path(epic))),
});

export const functionsQuery = (epic: string) => ({
  queryKey: key(epic, 'functions'),
  queryFn: () => unwrap(http.GET('/api/v1/testing/{epic}/functions', path(epic))),
});

/** Tracked Tasks with the functions of their Create sub-tasks. */
export const tasksQuery = (epic: string) => ({
  queryKey: key(epic, 'tasks'),
  queryFn: () => unwrap(http.GET('/api/v1/testing/{epic}/tasks', path(epic))),
});

export const fileQuery = (epic: string, id: number) => ({
  queryKey: key(epic, 'file', id),
  queryFn: () => unwrap(http.GET('/api/v1/testing/{epic}/files/{id}', { params: { path: { epic, id } } })),
});

export type ReportTarget = { anken: string; group?: undefined; epic?: undefined }
  | { anken?: string; group: number; epic?: string };

const groupKey = ['testing', 'groups'] as const;
export const groupsQuery = {
  queryKey: [...groupKey, 'list'],
  queryFn: () => unwrap(http.GET('/api/v1/testing-groups')),
};

function refreshGroups(qc: QueryClient) {
  return Promise.all([groupKey, ['daily', 'groups'], ['daily', 'group']].map((queryKey) => qc.invalidateQueries({ queryKey })));
}

export function useSaveGroup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id?: number; body: Schemas['ReportGroupIn'] }) => id
      ? unwrap(http.PUT('/api/v1/testing-groups/{id}', { params: { path: { id } }, body }))
      : unwrap(http.POST('/api/v1/testing-groups', { body })),
    onSuccess: () => refreshGroups(qc),
  });
}

export function useDeleteGroup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => unwrap(http.DELETE('/api/v1/testing-groups/{id}', { params: { path: { id } } })),
    onSuccess: () => refreshGroups(qc),
  });
}

const reportKey = (t: ReportTarget, ...parts: unknown[]) => t.group === undefined
  ? key(t.anken, ...parts) : [...groupKey, t.group, ...parts];

export const summaryQuery = (t: ReportTarget, metadata = false) => ({
  queryKey: reportKey(t, metadata ? 'metadata' : 'summary'),
  queryFn: () => {
    const query = metadata ? { metadata } : {};
    return t.group === undefined
      ? unwrap(http.GET('/api/v1/testing/{epic}/summary', { params: { path: { epic: t.anken }, query } }))
      : unwrap(http.GET('/api/v1/testing-groups/{id}/summary', { params: { path: { id: t.group }, query } }));
  },
});

export const testingMetadataQuery = (t: ReportTarget) => summaryQuery(t, true);

export const dailyQuery = (t: ReportTarget) => ({
  queryKey: reportKey(t, 'daily'),
  queryFn: () => t.group === undefined
    ? unwrap(http.GET('/api/v1/testing/{epic}/daily', path(t.anken)))
    : unwrap(http.GET('/api/v1/testing-groups/{id}/daily', { params: { path: { id: t.group } } })),
});

export const burndownQuery = (t: ReportTarget, file?: number, phase?: string) => ({
  queryKey: reportKey(t, 'burndown', file ?? null, phase ?? null, t.epic ?? null),
  queryFn: () => t.group === undefined
    ? unwrap(http.GET('/api/v1/testing/{epic}/burndown', { params: { path: { epic: t.anken }, query: { file, phase } } }))
    : unwrap(http.GET('/api/v1/testing-groups/{id}/burndown', { params: { path: { id: t.group }, query: { epic: t.epic, file, phase } } })),
});

export const casesQuery = (t: ReportTarget, statuses: string[], file?: number) => ({
  queryKey: reportKey(t, 'cases', statuses, file ?? null, t.epic ?? null),
  queryFn: () => {
    const query = { file, status: statuses.length ? statuses : undefined };
    return t.group === undefined
      ? unwrap(http.GET('/api/v1/testing/{epic}/cases', { params: { path: { epic: t.anken }, query } }))
      : unwrap(http.GET('/api/v1/testing-groups/{id}/cases', { params: { path: { id: t.group }, query: { ...query, epic: t.epic } } }));
  },
});

/** A write of the anken's test cases: the answer is the new Tool view, and the anken's other Testing queries are invalidated. */
function useTestingWrite<A>(epic: string, fn: (args: A) => Promise<Schemas['SourceView']>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    // A Tool view already being fetched is older than this write's answer: it must not land after it.
    onMutate: () => qc.cancelQueries({ queryKey: key(epic, 'source') }),
    // The cancelled fetch is not retried by itself: a refused write fetches the Tool view again.
    onError: () => { void qc.invalidateQueries({ queryKey: key(epic, 'source') }); },
    onSuccess: (view) => {
      qc.setQueryData(key(epic, 'source'), view);
      return Promise.all([
        qc.invalidateQueries({ queryKey: key(epic), predicate: (q) => q.queryKey[2] !== 'source' }),
        qc.invalidateQueries({ queryKey: groupKey }),
      ]);
    },
  });
}

export const useSetManageScope = (epic: string) =>
  useTestingWrite(epic, (manage: boolean) => unwrap(http.PUT('/api/v1/testing/{epic}/scope', { ...path(epic), body: { manage } })));

export const useSetFolder = (epic: string) =>
  useTestingWrite(epic, (folder: string) => unwrap(http.PUT('/api/v1/testing/{epic}/source', { ...path(epic), body: { path: folder } })));

/** Opens the machine's folder dialog; null when it was closed. */
export const useBrowse = () =>
  useMutation({ mutationFn: (initial: string | null) => unwrap(http.POST('/api/v1/testing/browse', { body: { path: initial } })) });

type Start = Schemas['ToolDataIn'] | undefined;

/** A 204 means the anken has not started a run since the server started. */
export function useTestingRun(epic: string, write: boolean) {
  const qc = useQueryClient();
  const queryKey = key(epic, 'run');
  const current = useQuery({
    queryKey,
    enabled: write,
    refetchOnMount: 'always',
    queryFn: async ({ signal }) => (await unwrap(http.GET('/api/v1/testing/{epic}/runs/current', { ...path(epic), signal }))) ?? null,
    refetchInterval: (q) => q.state.data?.running ? 500 : false,
  });
  const start = useMutation({
    mutationFn: (input: Start) => input
      ? unwrap(http.POST('/api/v1/testing/{epic}/runs/tool-data', { ...path(epic), body: input }))
      : unwrap(http.POST('/api/v1/testing/{epic}/runs/load', path(epic))),
    onSuccess: async (run) => {
      sessionStorage.setItem(`testing.seen.${epic}`, run.run_id);
      await qc.cancelQueries({ queryKey });
      qc.setQueryData(queryKey, run);
    },
    onError: () => qc.invalidateQueries({ queryKey }),
  });
  return { run: write ? current.data : null, start, current };
}

/** Clears the results of the files, keeping the results of the `keep` status keys; `apply` writes it. */
export const useClear = (epic: string) =>
  useMutation({ mutationFn: (b: Schemas['ClearIn']) => unwrap(http.POST('/api/v1/testing/{epic}/clear', { ...path(epic), body: b })) });

/** Sends the loaded results to the server; no names: every loaded file with TOOL_DATA. */
export const useUpload = (epic: string) =>
  useTestingWrite(epic, (files: string[]) => unwrap(http.POST('/api/v1/testing/{epic}/upload', { ...path(epic), body: { files } })));

export const useUntrackFile = (epic: string) =>
  useTestingWrite(epic, (name: string) => unwrap(http.POST('/api/v1/testing/{epic}/untrack', { ...path(epic), body: { name } })));

export const useTrackFile = (epic: string) =>
  useTestingWrite(epic, (name: string) => unwrap(http.POST('/api/v1/testing/{epic}/track', { ...path(epic), body: { name } })));

export const useRemoveFile = (epic: string) =>
  useTestingWrite(epic, (id: number) => unwrap(http.DELETE('/api/v1/testing/{epic}/files/{id}', { params: { path: { epic, id } } })));

/** Removes them all, or none when one of them cannot be removed. */
export const useRemoveFiles = (epic: string) =>
  useTestingWrite(epic, (files: number[]) => unwrap(http.POST('/api/v1/testing/{epic}/files/remove', { ...path(epic), body: { files } })));

export const useSetPhase = (epic: string) =>
  useTestingWrite(epic, (body: Schemas['PhaseIn']) => unwrap(http.PUT('/api/v1/testing/{epic}/files/phase', { ...path(epic), body })));

/** Changing the Task clears the function. Unlinking the Task keeps the Phase. */
export const useSetTask = (epic: string) =>
  useTestingWrite(epic, ({ files, task }: { files: number[]; task: string | null }) =>
    unwrap(http.PUT('/api/v1/testing/{epic}/files/task', { ...path(epic), body: { files, task } })));

/** Links a file to a function of its Task; null unlinks it. */
export const useLinkFunction = (epic: string) =>
  useTestingWrite(epic, ({ id, fn }: { id: number; fn: string | null }) =>
    unwrap(http.PUT('/api/v1/testing/{epic}/files/{id}/function', { params: { path: { epic, id } }, body: { function: fn } })));

/** Links each file to the one function of its Task that ends its name; no files: every file with a Task and no function. */
export function useAutoLink(epic: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (files: number[]) => unwrap(http.POST('/api/v1/testing/{epic}/auto-link', { ...path(epic), body: { files } })),
    onMutate: () => qc.cancelQueries({ queryKey: key(epic, 'source') }),
    // The cancelled fetch is not retried by itself: a refused write fetches the Tool view again.
    onError: () => { void qc.invalidateQueries({ queryKey: key(epic, 'source') }); },
    onSuccess: (view) => {
      qc.setQueryData(key(epic, 'source'), view.source);
      return Promise.all([
        qc.invalidateQueries({ queryKey: key(epic), predicate: (q) => q.queryKey[2] !== 'source' }),
        qc.invalidateQueries({ queryKey: groupKey }),
      ]);
    },
  });
}

export function useSaveConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ name, json }: { name: string; json: unknown }) =>
      unwrap(http.PUT('/api/v1/testing/config/{name}', { params: { path: { name } }, body: json as Schemas['JsonNode'] })),
    onSuccess: () => qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'testing' || q.queryKey[0] === 'testing-config' }),
  });
}
