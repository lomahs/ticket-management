import { useMutation, useQueryClient } from '@tanstack/react-query';
import { http, unwrap } from '../../../shared/api/client';
import type { Schemas } from '../../../shared/api/types';

export type PhaseRow = Schemas['PhaseRow'];

/** The Master schedule, made from the Detail plan, and the versions its Save version kept. */
export const masterScheduleQuery = (epic: string) => ({
  queryKey: ['planning', 'master-schedule', epic] as const,
  queryFn: () => unwrap(http.GET('/api/v1/planning/{epic}/master-schedule', { params: { path: { epic } } })),
});

export function useSetPhaseMembers(epic: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: { phase: string; member_ids: string[] }) =>
      unwrap(http.PUT('/api/v1/planning/{epic}/master-schedule/phases/{phase}/members', {
        params: { path: { epic, phase: b.phase } }, body: { member_ids: b.member_ids },
      })),
    onSuccess: (v) => qc.setQueryData(masterScheduleQuery(epic).queryKey, v),
  });
}
