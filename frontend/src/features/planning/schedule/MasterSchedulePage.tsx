import { useQuery } from '@tanstack/react-query';
import { errorMessage } from '../../../shared/api/errors';
import { useCan, useMembers } from '../../../shared/api/queries';
import type { Schemas } from '../../../shared/api/types';
import { dm, hrs } from '../../../shared/format/dates';
import { useToast } from '../../../shared/state/toast';
import { PageHead } from '../../../shared/ui/bits';
import { Loading, QueryError } from '../../../shared/ui/states';
import { PlanningTabs, WithAnken } from '../components/PlanningTabs';
import { masterScheduleQuery, useSetPhaseMembers } from './api';

/** Planning › Master schedule: made from the Detail plan; the members of each phase are picked here. */
export function MasterSchedulePage() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, width: '100%' }}>
      <PageHead named title="Master schedule" tabs={<PlanningTabs at="/planning/schedule" />} />
      <WithAnken>{(epic) => <Schedule key={epic} epic={epic} />}</WithAnken>
    </div>
  );
}

function Schedule({ epic }: { epic: string }) {
  const q = useQuery(masterScheduleQuery(epic));
  if (q.isPending) return <Loading />;
  if (q.isError) return <QueryError error={q.error} />;
  return <View epic={epic} v={q.data} />;
}

const COLS = '110px 90px 90px 90px 90px minmax(200px,3fr)';
const day = (d: string | null) => (d ? dm(d) : '—');

function View({ epic, v }: { epic: string; v: Schemas['MasterScheduleView'] }) {
  const admin = useCan('planning', 'write');
  const toast = useToast();
  const members = useMembers().data ?? [];
  const set = useSetPhaseMembers(epic);
  const pick = (phase: string, ids: string[]) => set.mutate({ phase, member_ids: ids }, { onError: (e) => toast(errorMessage(e), true) });
  return (
    <>
      <section className="card card-clip" aria-label="Master schedule phases">
        <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span className="title">Phases</span>
          <span className="eyebrow">Made from the Detail plan: Start and End are the first and last day planned in the phase; BA and BAL effort are its planned hours. It changes with the plan.</span>
        </div>
        {v.phases.length === 0 && <div style={{ padding: 16, color: 'var(--text-muted)' }}>The Detail plan has no rows yet.</div>}
        {v.phases.length > 0 && (
          <div style={{ overflowX: 'auto' }}>
            <div style={{ minWidth: 760 }}>
              <div style={{ display: 'grid', gridTemplateColumns: COLS, gap: 10, padding: '8px 16px', fontSize: 11, color: 'var(--text-muted)' }}>
                <span>Phase</span><span>Start</span><span>End</span><span>BA effort</span><span>BAL effort</span><span>Members</span>
              </div>
              {v.phases.map((r) => (
                <div key={r.phase} style={{ display: 'grid', gridTemplateColumns: COLS, gap: 10, alignItems: 'center', padding: '6px 16px', borderTop: '1px solid var(--border-subtle)' }}>
                  <b className="heading">{r.phase}</b>
                  <span>{day(r.start)}</span>
                  <span>{day(r.end)}</span>
                  <span>{hrs(r.ba_effort_h)}</span>
                  <span>{hrs(r.bal_effort_h)}</span>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px' }}>
                    {members.map((m) => (
                      <label key={m.id} style={{ display: 'inline-flex', gap: 4, alignItems: 'center', fontSize: 12 }}>
                        <input type="checkbox" aria-label={`${r.phase}: ${m.name}`} disabled={!admin || set.isPending} checked={r.member_ids.includes(m.id)}
                          onChange={(e) => pick(r.phase, e.target.checked ? [...r.member_ids, m.id] : r.member_ids.filter((x) => x !== m.id))} />
                        {m.name}
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {v.versions.length > 0 && (
        <section className="card card-clip" aria-label="Versions">
          <div style={{ padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span className="title">Versions</span>
            <span className="eyebrow">Kept by Save version on the Detail plan.</span>
          </div>
          {[...v.versions].reverse().map((x) => (
            <div key={x.id} style={{ display: 'flex', gap: 12, padding: '8px 16px', borderTop: '1px solid var(--border-subtle)', fontSize: 13 }}>
              <span className="muted">{x.saved_at.slice(0, 10)}</span>
              <span>{x.reason}</span>
              <span className="muted">{x.saved_by}</span>
            </div>
          ))}
        </section>
      )}
    </>
  );
}
