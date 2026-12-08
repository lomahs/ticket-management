import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useMemo } from 'react';
import { useMembers } from '../../../shared/api/queries';
import { isDraftKey } from '../../../shared/state/anken';
import { PageHead } from '../../../shared/ui/bits';
import { Loading, QueryError } from '../../../shared/ui/states';
import { detailPlanQuery } from './api';
import { DetailPlan, usePersonName } from './DetailPlan';
import { PushControls } from './PushControls';
import { PlanningTabs, WithAnken } from '../components/PlanningTabs';

/**
 * The detail plan of an anken: who does each step, the hours of each day, the push to Jira. A draft anken is planned the same
 * way; its push waits until the epic is linked.
 */
export function DetailPlanPage() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, width: '100%' }}>
      <PageHead named title="Detail plan" tabs={<PlanningTabs at="/planning/detail" />} />
      <WithAnken>{(epic) => <Detail key={epic} epic={epic} />}</WithAnken>
    </div>
  );
}

function Detail({ epic }: { epic: string }) {
  // `people`: the members of the anken, who can be picked (the list also names assignees and worklog authors who are not); kept
  // as it is while the members do not change, as every line of the plan gets it
  const all = useMembers().data;
  const people = useMemo(() => (all ?? []).filter((m) => m.people).map((m) => ({ id: m.id, name: m.name, role: m.role ?? null })), [all]);
  const name = usePersonName(people);
  const q = useQuery(detailPlanQuery(epic));
  if (q.isPending) return <Loading />;
  if (q.isError) return <QueryError error={q.error} />;
  return (
    <>
      {/* the push sits above the plan; nothing to push leaves it empty, and an empty bar takes no room (no gap above the toolbar) */}
      <div className="dp-push">
        {isDraftKey(epic) ? (
          <span className="eyebrow" style={{ alignSelf: 'center' }}>
            {'Link the epic first: the plan is pushed to Jira once it is linked. '}
            <Link to="/onboarding/$epic/$step" params={{ epic, step: 'epic' }} style={{ fontWeight: 600 }}>Link epic</Link>
          </span>
        ) : <PushControls epic={epic} v={q.data} name={name} />}
      </div>
      <DetailPlan epic={epic} v={q.data} people={people} />
    </>
  );
}
