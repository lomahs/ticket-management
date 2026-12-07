import { SubTabs } from '../../../shared/ui/bits';
import type { ReactNode } from 'react';
import { useAnkenScope } from '../../../shared/state/anken';

const TABS = [['/planning', 'Gantt'], ['/planning/schedule', 'Master schedule'], ['/planning/detail', 'Detail plan']] as const;
export type PlanningPath = (typeof TABS)[number][0];

/** The tabs of Planning: the Gantt, the master schedule and the detail plan (who does each step, day by day, pushed to Jira). */
export function PlanningTabs({ at }: { at: PlanningPath }) {
  return (
    <SubTabs label="Planning" items={TABS.map(([to, label]) => ({ to, label, on: to === at, search: (p) => ({ anken: p.anken }) }))} />
  );
}

/** The anken a plan-building screen works on; without one it asks for it. */
export function WithAnken({ children }: { children: (anken: string) => ReactNode }) {
  const { anken } = useAnkenScope();
  if (!anken) return <div className="card" style={{ padding: 20, color: 'var(--text-muted)' }}>Pick an anken in the switcher to plan it.</div>;
  return <>{children(anken)}</>;
}
