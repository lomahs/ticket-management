import type { ReactNode } from 'react';
import { useAnkenScope } from '../../../shared/state/anken';
import { PageHead, SubTabs } from '../../../shared/ui/bits';

const TABS = [
  ['/testing', 'Summary'], ['/testing/burndown', 'Burndown'], ['/testing/daily', 'Daily'],
  ['/testing/detail', 'Detail'], ['/testing/tool', 'Tool'], ['/testing/config', 'Config'],
] as const;
export type TestingPath = (typeof TABS)[number][0];

/** The tabs of Testing: the figures of the uploaded test case files, the Tool that reads them and the shared settings. */
export function TestingTabs({ at }: { at: TestingPath }) {
  return <SubTabs label="Testing" items={TABS.map(([to, label]) => ({ to, label, on: to === at, search: (p) => ({ anken: p.anken }) }))} />;
}

/** Every Testing screen's header: the tab row names the screen, so only its actions show. */
export function TestingHead({ at, title, children }: { at: TestingPath; title: string; children?: ReactNode }) {
  return <PageHead named title={`Testing · ${title}`} tabs={<TestingTabs at={at} />}>{children}</PageHead>;
}

/** The anken a Testing screen shows; without one it asks for it (each anken has its own folder and files). */
export function WithAnken({ children }: { children: (anken: string) => ReactNode }) {
  const { anken } = useAnkenScope();
  if (!anken) return <div className="card" style={{ padding: 20, color: 'var(--text-muted)' }}>Pick an anken in the switcher to see its test cases.</div>;
  return <>{children(anken)}</>;
}
