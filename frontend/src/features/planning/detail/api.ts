import { useMutation, useMutationState, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { http, unwrap } from '../../../shared/api/client';
import type { Schemas } from '../../../shared/api/types';

export type DetailPlanView = Schemas['DetailPlanView'];

export const detailPlanQuery = (epic: string) => ({
  queryKey: ['planning', 'detail', epic] as const,
  queryFn: () => unwrap(http.GET('/api/v1/planning/{epic}/detail', { params: { path: { epic } } })),
});

// every write of the plan, one at a time in the order they were made: each answer is the whole plan, so the last one sent is the
// one shown, and a write never goes out alongside a cell still being saved
const planScope = (epic: string) => ({ id: `detail-plan:${epic}` });

/** Sends one PIC change so a queued pick cannot replace an earlier selection. */
export function usePickPic(epic: string) {
  const qc = useQueryClient();
  return useMutation({
    scope: planScope(epic),
    mutationFn: (body: Schemas['PicBody']) => unwrap(http.PATCH('/api/v1/planning/{epic}/detail/pic', { params: { path: { epic } }, body })),
    onSuccess: (v) => qc.setQueryData(detailPlanQuery(epic).queryKey, v),
  });
}

/**
 * Fills what is not planned yet of the lines of one phase from {@code start} (today when earlier), around the cells typed by hand;
 * the plan that follows comes back. Nobody is picked for an empty slot.
 */
export function useAutoAllocate(epic: string) {
  const qc = useQueryClient();
  return useMutation({
    scope: planScope(epic),
    mutationFn: (body: { phase: string; start: string }) =>
      unwrap(http.POST('/api/v1/planning/{epic}/detail/auto-allocate', { params: { path: { epic } }, body })),
    onSuccess: (v) => qc.setQueryData(detailPlanQuery(epic).queryKey, v),
    onError: () => qc.invalidateQueries({ queryKey: detailPlanQuery(epic).queryKey }),
  });
}

/**
 * @param keepInput empty only what Auto allocate filled (cells and picks); else every cell, pick, effort and removal of the rows not in
 *                  Jira yet, and every Jira change not pushed
 */
export function useClearPlan(epic: string) {
  const qc = useQueryClient();
  return useMutation({
    scope: planScope(epic),
    mutationFn: (keepInput: boolean) => unwrap(http.POST('/api/v1/planning/{epic}/detail/clear', { params: { path: { epic }, query: { keep_input: keepInput } } })),
    onSuccess: (v) => qc.setQueryData(detailPlanQuery(epic).queryKey, v),
  });
}

/** What to push: the lines picked (`refs`, all when null), and `force` past Not yet plan and steps out of order. */
export type PushBody = Schemas['PushBody'];
export const PUSH_ALL: PushBody = { refs: null, force: false };

export const usePushPreview = (epic: string) => useMutation({
  scope: planScope(epic),
  mutationFn: (body: PushBody) => unwrap(http.POST('/api/v1/planning/{epic}/detail/push/preview', { params: { path: { epic } }, body })),
});

export function usePushPlan(epic: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: ['write', 'detail-plan'],
    scope: planScope(epic),
    mutationFn: (body: Schemas['ReviewedPushBody']) => unwrap(http.POST('/api/v1/planning/{epic}/detail/push', { params: { path: { epic } }, body })),
    onSettled: () => qc.invalidateQueries(),
  });
}

export type StepBody = Schemas['StepBody'];
export type MatrixLine = Schemas['MatrixLine'];
export type CellIn = Schemas['CellBody'];

const cellsKey = (epic: string) => ['detail-plan', 'cells', epic] as const;

/**
 * Saves hours on days of lines (0 clears the day); the plan that follows comes back.
 *
 * `send` puts the cell in the plan's queue of writes at once, so a write made after it still goes after it. The first goes out
 * at once; the cells typed while a write is in flight wait and go out together, in one request, when their turn comes (a cell
 * typed twice: its last hours). `typed`: the cells not saved yet, in the order they were typed, to show them at once; a cell
 * whose write is refused drops out of it.
 */
export function useCellWriter(epic: string) {
  const qc = useQueryClient();
  // the cells waiting for their turn, by ref and day: the first write whose turn comes takes them all
  const waiting = useRef(new Map<string, CellIn>());
  const save = useMutation({
    mutationKey: cellsKey(epic),
    scope: planScope(epic),
    mutationFn: async (_cell: CellIn) => {
      const cells = [...waiting.current.values()];
      waiting.current.clear();
      // taken by an earlier write: nothing left to send
      if (!cells.length) return qc.getQueryData<DetailPlanView>(detailPlanQuery(epic).queryKey) ?? null;
      return unwrap(http.PUT('/api/v1/planning/{epic}/detail/cells', { params: { path: { epic } }, body: { cells } }));
    },
    onSuccess: (v) => { if (v) qc.setQueryData(detailPlanQuery(epic).queryKey, v); },
  });
  const typed = useMutationState({ filters: { mutationKey: cellsKey(epic), status: 'pending' }, select: (m) => m.state.variables as CellIn });
  const send = (cell: CellIn) => {
    const k = `${cell.ref}\u0000${cell.day}`;
    waiting.current.delete(k); // typed again: it goes in the order of its last hours
    waiting.current.set(k, cell);
    return save.mutateAsync(cell);
  };
  return { send, typed };
}

/** Moves the hours of lines from today on by working days of each line's PIC (negative: earlier); the plan that follows comes back. */
export function useShiftPlan(epic: string) {
  const qc = useQueryClient();
  return useMutation({
    scope: planScope(epic),
    mutationFn: (body: { refs: string[]; days: number }) => unwrap(http.POST('/api/v1/planning/{epic}/detail/shift', { params: { path: { epic } }, body })),
    onSuccess: (v) => qc.setQueryData(detailPlanQuery(epic).queryKey, v),
  });
}

/**
 * Changes the Total (its Remaining, Spent staying) or the PIC of a sub-task in Jira, kept here until the push; a null field keeps
 * what it is. The plan that follows comes back.
 */
export function useEditJiraLine(epic: string) {
  const qc = useQueryClient();
  return useMutation({
    scope: planScope(epic),
    mutationFn: ({ key, ...body }: { key: string } & Schemas['JiraLineBody']) =>
      unwrap(http.PUT('/api/v1/planning/{epic}/detail/jira/{key}', { params: { path: { epic, key } }, body })),
    onSuccess: (v) => qc.setQueryData(detailPlanQuery(epic).queryKey, v),
  });
}

/**
 * Renames a function: a row not in Jira yet (`row_id`), or the sub-tasks of a function in Jira (`issue_keys`), which take the
 * name in their Summary with the push. The plan that follows comes back.
 */
export function useRenameFunction(epic: string) {
  const qc = useQueryClient();
  return useMutation({
    scope: planScope(epic),
    mutationFn: (body: Schemas['RenameBody']) => unwrap(http.PUT('/api/v1/planning/{epic}/detail/function', { params: { path: { epic } }, body })),
    onSuccess: (v) => qc.setQueryData(detailPlanQuery(epic).queryKey, v),
  });
}

/**
 * Stores a snapshot of the whole plan and of the Master schedule, with why; the plan comes back with the time of that version. Refused until the plan is in Jira and
 * up to date with it; the first version is the anken's Baseline plan.
 */
export function useSaveVersion(epic: string) {
  const qc = useQueryClient();
  return useMutation({
    scope: planScope(epic),
    mutationFn: (body: { reason: string }) =>
      unwrap(http.POST('/api/v1/planning/{epic}/detail/versions', { params: { path: { epic }, query: { baseline: true } }, body })),
    onSuccess: (v) => {
      qc.setQueryData(detailPlanQuery(epic).queryKey, v);
      void qc.invalidateQueries({ queryKey: ['planning', 'master-schedule', epic] });
    },
  });
}

/** Changes the effort or the removal of one step of a row not in Jira yet; the plan that follows comes back. */
export function useEditStep(epic: string) {
  const qc = useQueryClient();
  return useMutation({
    scope: planScope(epic),
    mutationFn: (body: StepBody) => unwrap(http.PUT('/api/v1/planning/{epic}/detail/step', { params: { path: { epic } }, body })),
    onSuccess: (v) => qc.setQueryData(detailPlanQuery(epic).queryKey, v),
  });
}

/** Deletes a removed step of a row not in Jira yet for good (a row left without one goes too); the plan that follows comes back. */
export function useDeleteStep(epic: string) {
  const qc = useQueryClient();
  return useMutation({
    scope: planScope(epic),
    mutationFn: ({ rowId, step }: { rowId: number; step: string | null }) => unwrap(http.DELETE('/api/v1/planning/{epic}/detail/step', {
      params: { path: { epic }, query: { row_id: rowId, ...(step ? { step } : {}) } } })),
    onSuccess: (v) => qc.setQueryData(detailPlanQuery(epic).queryKey, v),
  });
}

const orderKey = (epic: string) => ['detail-plan', 'function-order', epic] as const;

/**
 * Orders the functions of a sub-phase, each by one of its lines (`refs`); the plan that follows comes back. `moved`: the orders not
 * saved yet, in the order they were made, to show them at once.
 */
export function useOrderFunctions(epic: string) {
  const qc = useQueryClient();
  const save = useMutation({
    mutationKey: orderKey(epic),
    scope: planScope(epic),
    mutationFn: (refs: string[]) => unwrap(http.PUT('/api/v1/planning/{epic}/detail/function-order', { params: { path: { epic } }, body: { refs } })),
    onSuccess: (v) => qc.setQueryData(detailPlanQuery(epic).queryKey, v),
  });
  const moved = useMutationState({ filters: { mutationKey: orderKey(epic), status: 'pending' }, select: (m) => m.state.variables as string[] });
  return { save, moved };
}

/** Adds a function or a ticket to the estimation; the plan that follows comes back. */
export function useAddRow(epic: string) {
  const qc = useQueryClient();
  return useMutation({
    scope: planScope(epic),
    mutationFn: (body: Schemas['NewRowBody']) => unwrap(http.POST('/api/v1/planning/{epic}/detail/rows', { params: { path: { epic } }, body })),
    onSuccess: (v) => {
      qc.setQueryData(detailPlanQuery(epic).queryKey, v);
      void qc.invalidateQueries({ queryKey: ['planning'] });
    },
  });
}

/** Adds several functions of one Task, with the same steps, at once (all or none); the plan that follows comes back. */
export function useAddFunctions(epic: string) {
  const qc = useQueryClient();
  return useMutation({
    scope: planScope(epic),
    mutationFn: (body: Schemas['NewFunctionsBody']) => unwrap(http.POST('/api/v1/planning/{epic}/detail/functions', { params: { path: { epic } }, body })),
    onSuccess: (v) => {
      qc.setQueryData(detailPlanQuery(epic).queryKey, v);
      void qc.invalidateQueries({ queryKey: ['planning'] });
    },
  });
}

export type ImportLine = Schemas['ImportLine'];

/** The plan's sub-tasks not in Jira yet, with a column per day, as an .xlsx to change offline and import back. */
export const detailTemplateUrl = (epic: string) => `/api/v1/planning/${encodeURIComponent(epic)}/detail/template`;

/** Reads a filled template and checks each line against the plan; nothing is saved. */
export const useImportPreview = (epic: string) => useMutation({
  mutationFn: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return unwrap(http.POST('/api/v1/planning/{epic}/detail/import/preview', { params: { path: { epic } }, body: fd as never, bodySerializer: (b) => b as FormData }));
  },
});

/** Applies the lines of a preview that have no error; the plan that follows comes back. */
export function useApplyImport(epic: string) {
  const qc = useQueryClient();
  return useMutation({
    scope: planScope(epic),
    mutationFn: (lines: ImportLine[]) => unwrap(http.POST('/api/v1/planning/{epic}/detail/import', { params: { path: { epic } }, body: {
      lines: lines.map((l) => ({ ref: l.ref, ba_id: l.ba_id ?? null, bal_id: l.bal_id ?? null, jm_id: l.jm_id ?? null, effort_h: l.effort_h ?? null,
        cells: l.cells })),
    } })),
    // a Create or ticket effort is the estimation's: the screens built on it read it again
    onSuccess: (v) => {
      qc.setQueryData(detailPlanQuery(epic).queryKey, v);
      void qc.invalidateQueries({ queryKey: ['planning'], predicate: (q) => q.queryKey[1] !== 'detail' });
    },
  });
}

export type AutoAllocSettings = Schemas['AutoAllocSettings'];
export type AutoAllocSettingsIn = Schemas['AutoAllocSettingsBody'];

/** How Auto allocate fills this anken: each phase's start, the max effort and tasks of a day, the under-effort margin. */
export const autoSettingsQuery = (epic: string) => ({
  queryKey: ['planning', 'detail', epic, 'auto-settings'] as const,
  queryFn: () => unwrap(http.GET('/api/v1/planning/{epic}/detail/auto-settings', { params: { path: { epic } } })),
});

/** Saves the Auto allocate settings whole; the plan's day marks follow them, so it is read again. */
export function useSaveAutoSettings(epic: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: AutoAllocSettingsIn) => unwrap(http.PUT('/api/v1/planning/{epic}/detail/auto-settings', { params: { path: { epic } }, body })),
    onSuccess: (v) => {
      qc.setQueryData(autoSettingsQuery(epic).queryKey, v);
      void qc.invalidateQueries({ queryKey: detailPlanQuery(epic).queryKey, exact: true });
    },
  });
}
