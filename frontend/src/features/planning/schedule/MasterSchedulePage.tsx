import { useQuery } from '@tanstack/react-query';
import { errorMessage } from '../../../shared/api/errors';
import { useMe, useMembers } from '../../../shared/api/queries';
import type { Schemas } from '../../../shared/api/types';
import { InfoButton } from '../../../shared/ui/InfoButton';
import { dateTime, dm, hrs } from '../../../shared/format/dates';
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

const day = (d: string | null) => (d ? dm(d) : '—');

function View({ epic, v }: { epic: string; v: Schemas['MasterScheduleView'] }) {
  const admin = !!useMe().data?.admin;
  const toast = useToast();
  const members = useMembers().data ?? [];
  const people = new Set(members.filter((m) => m.people).map((m) => m.id));
  const set = useSetPhaseMembers(epic);
  const pick = (phase: string, ids: string[]) => set.mutate({ phase, member_ids: ids.filter((id) => people.has(id)) }, { onError: (e) => toast(errorMessage(e), true) });
  return (
    <>
      <section className="card card-clip" aria-label="Master schedule phases">
        <div className="pm-bar">
          <span className="title">Phases</span>
          <InfoButton label="About phases" className="pm-info" tipClassName="pm-tip">
            Dates follow the first and last planned hours in the Detail plan. Effort is split between BA and BAL.
          </InfoButton>
        </div>
        {v.phases.length === 0 && <div style={{ padding: 16, color: 'var(--text-muted)' }}>The Detail plan has no rows yet.</div>}
        {v.phases.length > 0 && (
          <div style={{ overflowX: 'auto' }}>
            <div style={{ minWidth: 760 }}>
              <div className="pm-schedule-row muted">
                <span>Phase</span><span>Start</span><span>End</span><span>BA effort</span><span>BAL effort</span><span>Members</span>
              </div>
              {v.phases.map((r) => (
                <div key={r.phase} className="pm-schedule-row">
                  <b className="heading">{r.phase}</b>
                  <span>{day(r.start)}</span>
                  <span>{day(r.end)}</span>
                  <span>{hrs(r.ba_effort_h)}</span>
                  <span>{hrs(r.bal_effort_h)}</span>
                  <div className="pm-members">
                    {members.filter((m) => m.people || r.member_ids.includes(m.id)).map((m) => (
                      <label key={m.id} className="pm-member">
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
          <div className="pm-bar">
            <span className="title">Versions</span>
            <InfoButton label="About versions" className="pm-info" tipClassName="pm-tip">
              Save version on the Detail plan keeps both schedules together.
            </InfoButton>
          </div>
          {[...v.versions].reverse().map((x) => (
            <div key={x.id} className="pm-version">
              <time className="muted" dateTime={x.saved_at}>{dateTime(x.saved_at)}</time>
              <span>{x.reason}</span>
              <span className="muted">{x.saved_by}</span>
            </div>
          ))}
        </section>
      )}
    </>
  );
}
