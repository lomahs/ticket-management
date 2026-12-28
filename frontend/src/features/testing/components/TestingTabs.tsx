import { reportContext } from '../search';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { Fragment, type ReactNode } from 'react';
import { useMe } from '../../../shared/api/queries';
import { useAnkenScope } from '../../../shared/state/anken';
import { PageHead, SubTabs } from '../../../shared/ui/bits';
import { Select } from '../../../shared/ds';
import type { Schemas } from '../../../shared/api/types';
import { Loading, QueryError } from '../../../shared/ui/states';
import { groupsQuery, type ReportTarget } from '../api';
import { ReportBar, ReportSelectors } from './ReportBar';
import { testingAccess } from '../access';

const TABS = [
  ['/testing', 'Summary'], ['/testing/daily', 'Daily'],
  ['/testing/detail', 'Detail'], ['/testing/tool', 'Tool', 'tool'], ['/testing/config', 'Config', 'config'],
] as const;
export type TestingPath = (typeof TABS)[number][0];

/** The tabs of Testing: the figures of the uploaded test case files, the Tool that reads them and the shared settings. */
export function TestingTabs({ at }: { at: TestingPath }) {
  const access = testingAccess(useMe().data);
  const tabs = TABS.filter(([, , page]) => !page || access[page]);
  const context = reportContext(useSearch({ strict: false }));
  return <SubTabs label="Testing" items={tabs.map(([to, label]) => ({ to, label, on: to === at, search: () => context }))} />;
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

type Members = Schemas['ReportGroupMember'][];
export const memberLabel = (m: Members[number]) => m.prefix || m.title ? `${m.key} · ${m.prefix || m.title}` : m.key;

export type FileOwners = Map<number, Members[number]>;

export function AnkenCell({ owner }: { owner?: Members[number] }) {
  return <td style={{ whiteSpace: 'nowrap' }} title={owner && memberLabel(owner)}>{owner?.prefix || owner?.key}</td>;
}

export function fileOwners(files: Schemas['FileInfo'][], members: Members) {
  if (!members.length) return undefined;
  const byKey = new Map(members.map((m) => [m.key, m]));
  return new Map(files.map((f) => [f.id, byKey.get(f.epic) ?? { key: f.epic, title: '', prefix: null }]));
}

/** A saved report takes precedence over the switcher's anken, even under All my anken. */
export function WithReport({ children }: { children: (target: ReportTarget, members: Members) => ReactNode }) {
  const scope = useAnkenScope();
  const { group, epic, anken } = useSearch({ strict: false });
  const navigate = useNavigate();
  const list = useQuery(groupsQuery);
  const groups = (list.data ?? []).filter((g) => g.members.length);
  const selected = groups.find((g) => g.id === group);
  const placeholder = list.isPending ? 'Loading…' : list.isError ? 'Report group' : 'Group unavailable';
  const controls = (groups.length > 0 || !!group) && (
    <>
      <Select size="sm" aria-label="Report group" style={{ width: 200 }} value={String(group ?? '')}
        options={[{ value: '', label: 'Use anken switcher' },
          ...(group && !selected ? [{ value: String(group), label: placeholder, disabled: true }] : []), ...groups.map((g) => ({ value: String(g.id), label: g.name }))]}
        onChange={(v) => void navigate({ to: '.', search: (s) => ({ ...s, group: v ? Number(v) : undefined,
          epic: undefined, phase: undefined, file: undefined, phased: undefined, pic: undefined, sheet: undefined }) })} />
      {selected && <Select size="sm" aria-label="Filter by anken" style={{ width: 200 }} value={epic ?? ''}
        options={[{ value: '', label: 'All anken in group' }, ...selected.members.map((m) => ({ value: m.key, label: memberLabel(m) }))]}
        onChange={(v) => void navigate({ to: '.', search: (s) => ({ ...s, epic: v || undefined, file: undefined, pic: undefined, sheet: undefined }) })} />}
    </>
  );
  const target: ReportTarget | null = group
    ? selected && (!epic || selected.members.some((m) => m.key === epic)) ? { group, epic, anken } : null
    : scope.anken ? { anken: scope.anken } : null;
  return <ReportSelectors.Provider value={controls}>
    {list.isError && <QueryError error={list.error} />}
    {target ? <Fragment key={group ? `${group}/${epic ?? ''}` : scope.anken}>{children(target, selected?.members ?? [])}</Fragment>
      : <>
        <ReportBar />
        {group ? list.isPending ? <Loading /> : !list.isError && <div className="card empty-row">This report group or anken is unavailable.</div>
          : <div className="card empty-row">Pick an anken in the switcher to see its test cases.</div>}
      </>}
  </ReportSelectors.Provider>;
}
