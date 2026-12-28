import { reportContext } from '../search';
import { UploadedAt } from './UploadInfo';
import { useQuery } from '@tanstack/react-query';
import { getRouteApi, Link, useCanGoBack, useLocation, useRouter } from '@tanstack/react-router';
import { useEffect, useMemo, useState } from 'react';
import { useMe } from '../../../shared/api/queries';
import type { Schemas } from '../../../shared/api/types';
import { Button, Icon, Select } from '../../../shared/ds';
import { Seg } from '../../../shared/ui/bits';
import type { Reach } from '../search';
import { Loading, QueryError } from '../../../shared/ui/states';
import { fileQuery, groupsQuery } from '../api';
import { testingAccess } from '../access';
import { sortCases, type CaseKey } from '../model/detail';
import { fileName, bySheet, caseCounts, inReach, lacksReason, REACH, sumRows, type Breakdown, type SheetFigures } from '../model/file';
import { sortBy, type SortBy } from '../model/sort';
import { counted } from '../model/summary';
import { CaseTable } from './CaseTable';
import { FilterChip } from './StatusCells';
import { countColor, SortTh } from './TableBits';
import { TestingHead, WithAnken } from './TestingTabs';

declare module '@tanstack/react-router' {
  interface HistoryState { testingOrigin?: 'summary' | 'tool' }
}

const route = getRouteApi('/app/testing/file');
type View = Schemas['FileView'];
type Search = ReturnType<typeof route.useSearch>;
type SetFilters = (patch: Partial<Search>) => void;
type Drill = { anken: string; group?: number; epic?: string; phase?: string; file: number; scope?: string[]; status: string[]; sheet?: string | string[]; device?: string };

export function FilePage() {
  const { tool } = testingAccess(useMe().data);
  const search = route.useSearch();
  const origin = useLocation({ select: (l) => l.state.testingOrigin });
  const router = useRouter();
  const canGoBack = useCanGoBack();
  const back = () => {
    if (origin && canGoBack && search.file) router.history.back();
    else void router.navigate({ to: '/testing', search: reportContext(search) });
  };
  return (
    <div className="tc-workbook">
      <TestingHead at={origin === 'tool' && tool ? '/testing/tool' : '/testing'} title="File" />
      <div><Button appearance="subtle" iconBefore="chevron-left" size="sm" onClick={back}>Back</Button></div>
      <WithAnken>{(epic) => search.file ? <Upload epic={epic} id={search.file} />
        : <div className="card empty-row">{tool ? 'Choose an uploaded file in Summary or Tool.' : 'Choose an uploaded file in Summary.'}</div>}</WithAnken>
    </div>
  );
}

function Upload({ epic, id }: { epic: string; id: number }) {
  const query = useQuery(fileQuery(epic, id));
  if (query.isPending) return <Loading />;
  if (query.isError) return <QueryError error={query.error} />;
  return <Workbook key={id} epic={epic} view={query.data} />;
}

function Workbook({ epic, view }: { epic: string; view: View }) {
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const { file, statuses, scopes, manage_scope: managed } = view;
  const scope = managed ? scopes.find((g) => g.key === search.scope)?.key : undefined;
  const status = statuses.find((s) => s.key === search.status);
  const phase = search.phase === file.phase ? search.phase : undefined;
  const reports = useQuery({ ...groupsQuery, enabled: !!search.group && !!file.phase });
  const group = file.phase && reports.data?.some((g) => g.id === search.group && g.members.some((m) => m.key === epic))
    ? search.group : undefined;
  const rows = scope ? view.rows.filter((r) => r.scope_group === scope) : view.rows;
  const sheets = bySheet(rows);
  const names = sheets.map((r) => r.sheet);
  const sheet = search.sheet && names.includes(search.sheet) ? search.sheet : undefined;
  const by = managed ? search.by ?? 'scope' : 'device';
  const set: SetFilters = (patch) => void navigate({ replace: true, state: true, search: (s) => ({ ...s, ...patch }) });
  const byParam = managed ? search.by : undefined;
  const statusKey = status?.key;
  useEffect(() => {
    if (search.scope !== scope || search.status !== statusKey || search.sheet !== sheet || search.by !== byParam) {
      void navigate({ replace: true, state: true, search: (s) => ({ ...s, scope, status: statusKey, sheet, by: byParam }) });
    }
  }, [search, navigate, scope, statusKey, sheet, byParam]);
  const drill: Drill = {
    anken: epic, group, epic: group && search.epic === epic ? epic : undefined, phase, file: file.id, status: statuses.filter(counted).map((s) => s.key),
    scope: managed ? scope ? [scope] : scopes.map((g) => g.key) : undefined,
  };
  const sums = sumRows(sheets);
  const groups = new Map(scopes.map((g) => [g.key, g.excluded ? `${g.label} (outside Summary total)` : g.label]));
  const filtered = scope || status || sheet || search.missing || (search.reach && search.reach !== 'all');
  const clear = () => set({ scope: undefined, status: undefined, sheet: undefined, missing: undefined, reach: undefined });
  return (
    <>
      <div className="tc-file-heading">
        <div>
          <h2 className="h1" title={file.name}>{fileName(file.name)}</h2>
          <span className="muted">Uploaded <UploadedAt at={file.uploaded_at} /> by {file.uploaded_by}{file.phase && ` · ${file.phase}`}</span>
        </div>
        <span className="spacer" />
        {managed && <Select size="sm" aria-label="Scope" value={scope ?? ''} onChange={(value) => set({ scope: value || undefined, sheet: undefined })}
          options={[{ value: '', label: 'All scopes' }, ...Array.from(groups, ([value, label]) => ({ value, label }))]} />}
        {filtered && <Button appearance="subtle" size="sm" onClick={clear}>Clear</Button>}
      </div>
      {!view.rows.length ? <div className="card empty-row">This upload contains no test cases.</div> : null}
      {view.rows.length > 0 && <>
        <div role="group" aria-label="File figures" className="card tc-file-stats">
          <button type="button" aria-pressed={!status} onClick={() => set({ status: undefined })}>
            {!status && <Icon name="check" size={14} />}Total <b>{sums.total}</b>
          </button>
          {statuses.map((s) => (
            <button type="button" key={s.key} aria-pressed={status === s} title={s.excluded ? 'Excluded from total' : undefined}
              aria-label={s.excluded ? `${s.label} ${sums.counts[s.key] ?? 0} Excluded from total` : undefined}
              className={s.excluded ? 'muted' : undefined} onClick={() => set({ status: status === s ? undefined : s.key })}>
              {status === s && <Icon name="check" size={14} />}
              {s.excluded && <Icon name="eye-off" size={14} />}{s.label}{' '}
              <b style={{ color: s.excluded ? undefined : countColor(s, sums.counts[s.key]) }}>{sums.counts[s.key] ?? 0}</b>
              {s.excluded && <span className="sr-only"> Excluded from total</span>}
            </button>
          ))}
          <span>Sheets <b>{sheets.length}</b></span>
          <span>Devices <b>{new Set(rows.map((r) => r.device)).size}</b></span>
        </div>
        <Counts rows={rows} by={by} sheet={sheet} names={names} groups={groups} drill={drill} set={set} />
        <Sheets sheets={sheets} statuses={statuses} status={statusKey} drill={drill} />
        <OpenWork view={view} scope={scope} status={status}
          missing={search.missing} reach={search.reach ?? 'all'} set={set} />
      </>}
    </>
  );
}

function usePages<T>(rows: T[], size: number, filters: string) {
  const [at, setAt] = useState(0);
  const [all, setAll] = useState(false);
  useEffect(() => { setAt(0); }, [filters]);
  const last = Math.ceil(rows.length / size) - 1;
  const page = Math.max(0, Math.min(at, last));
  const start = page * size;
  const pager = last > 0 && (
    <div className="tc-file-pager">
      <span className="muted">{all ? rows.length : `${start + 1}–${Math.min(start + size, rows.length)} of ${rows.length}`}</span>
      {!all && <>
        <Button appearance="subtle" size="sm" disabled={!page} onClick={() => setAt(page - 1)}>Previous</Button>
        <Button appearance="subtle" size="sm" disabled={page === last} onClick={() => setAt(page + 1)}>Next</Button>
      </>}
      <Button appearance="subtle" size="sm" onClick={() => { setAll(!all); setAt(0); }}>{all ? 'Paginate' : 'Show all'}</Button>
    </div>
  );
  return { list: all ? rows : rows.slice(start, start + size), pager, reset: () => setAt(0) };
}

function Counts({ rows, by, sheet, names, groups, drill, set }: {
  rows: View['rows']; by: Breakdown; sheet?: string; names: string[]; groups: Map<string, string>; drill: Drill; set: SetFilters;
}) {
  const counts = caseCounts(rows, by, sheet);
  const total = counts.reduce((sum, r) => sum + r.total, 0);
  const { list, pager } = usePages(counts, 20, JSON.stringify([drill.scope, sheet, by]));
  return (
    <section className="card" aria-label="Case count">
      <div className="tc-bar">
        <span className="title">Case count</span>
        <span className="spacer" />
        {drill.scope && <Seg<Breakdown> outline label="Group cases" items={[['scope', 'By scope'], ['device', 'By device']]}
          value={by} onPick={(value) => set({ by: value })} />}
        <Select aria-label="Sheet" value={sheet ?? ''} onChange={(value) => set({ sheet: value || undefined })}
          options={[{ value: '', label: 'Every sheet' }, ...names.map((value) => ({ value, label: value }))]} />
      </div>
      <div className="tc-tool-scroll">
        <table className="tc-table">
          <thead><tr><th>Sheet</th><th>{by === 'scope' ? 'Scope' : 'Device'}</th><th className="num">Total case</th></tr></thead>
          <tbody>
            {list.map((r) => {
              const where = by === 'scope' ? { scope: [r.value] } : { device: r.value };
              return (
                <tr key={JSON.stringify([r.sheet, r.value])}>
                  <td>{r.sheet}</td><td>{by === 'scope' ? groups.get(r.value) : r.value}</td>
                  <td className="num mono"><Link className="tc-count" to="/testing/detail" search={{ ...drill, sheet: r.sheet, ...where }}>{r.total}</Link></td>
                </tr>
              );
            })}
          </tbody>
          <tfoot><tr><td colSpan={2}>Total</td><td className="num mono">
            <Link className="tc-count" to="/testing/detail" search={{ ...drill, sheet }}>{total}</Link>
          </td></tr></tfoot>
        </table>
      </div>
      {pager}
    </section>
  );
}

type SheetKey = 'sheet' | 'total' | `s:${string}`;

function Sheets({ sheets, statuses, status, drill }: {
  sheets: SheetFigures[]; statuses: View['statuses']; status?: string; drill: Drill;
}) {
  const [sort, setSort] = useState<SortBy<SheetKey> | null>(null);
  // Filter after grouping. A matching sheet retains all of its status figures.
  const visible = status ? sheets.filter((r) => r.counts[status] > 0) : sheets;
  const sorted = sort ? sortBy(visible, (r) => sort.key === 'sheet' ? r.sheet
    : sort.key === 'total' ? r.total : r.counts[sort.key.slice(2)], sort.dir) : visible;
  const { list, pager, reset } = usePages(sorted, 20, JSON.stringify([drill.scope, status]));
  const onSort = (next: SortBy<SheetKey> | null) => { setSort(next); reset(); };
  const figures = (r: Pick<SheetFigures, 'total' | 'counts'>, sheet?: string | string[]) => {
    const label = typeof sheet === 'string' ? sheet : 'shown sheets';
    return <>
      <td className="num mono"><Link className="tc-count" to="/testing/detail" search={{ ...drill, sheet }}
        aria-label={`${r.total} cases in ${label}`}>{r.total}</Link></td>
      {statuses.map((s) => {
        const n = r.counts[s.key] ?? 0;
        return (
          <td key={s.key} className="num mono">
            <Link className="tc-count" style={{ color: countColor(s, n) }} to="/testing/detail"
              search={{ ...drill, sheet, status: [s.key] }} aria-label={`${n} ${s.label} in ${label}`}>{n}</Link>
          </td>
        );
      })}
    </>;
  };
  return (
    <section className="card" aria-label="By sheet">
      <div className="tc-bar"><span className="title">By sheet</span></div>
      <div className="tc-tool-scroll">
        <table className="tc-table">
          <thead><tr>
            <SortTh k="sheet" label="Sheet" sort={sort} onSort={onSort} />
            <SortTh k="total" label="Total" sort={sort} onSort={onSort} num />
            {statuses.map((s) => <SortTh key={s.key} k={`s:${s.key}`} label={s.label}
              sort={sort} onSort={onSort} num />)}
          </tr></thead>
          <tbody>{list.map((r) => <tr key={r.sheet}><td>{r.sheet}</td>{figures(r, r.sheet)}</tr>)}</tbody>
          {!!visible.length && <tfoot><tr><td>Total</td>
            {figures(sumRows(visible), visible.length === sheets.length ? undefined : visible.map((r) => r.sheet))}
          </tr></tfoot>}
        </table>
      </div>
      {!visible.length && <div className="empty-row">No sheets match. Clear the filters to see all sheets.</div>}
      {pager}
    </section>
  );
}

/**
 * The open work of the file: the statuses to review (or the status picked). Missing reason narrows it to the In Scope cases owing
 * a reason; Missing data shows every case of any status (or of the status picked) missing a Test date, PIC, Ticket ID or Note.
 */
function OpenWork({ view, scope, status, missing, reach, set }: {
  view: View; scope?: string; status?: Schemas['Status']; missing?: 'reason' | 'data'; reach: Reach; set: SetFilters;
}) {
  const [sort, setSort] = useState<SortBy<CaseKey> | null>(null);
  const selected = useMemo(() => status ? [status] : view.statuses.filter((s) => s.review), [status, view.statuses]);
  const owes = (c: Schemas['CaseRow']) => lacksReason(c, view.needs_reason);
  const { cases, owing, lacking } = useMemo(() => {
    const keys = new Set(selected.map((s) => s.key));
    const near = view.cases.filter((c) => (!scope || c.scope_group === scope) && inReach(c, reach));
    const cases = near.filter((c) => keys.has(c.status));
    return {
      cases,
      owing: cases.filter((c) => lacksReason(c, view.needs_reason)),
      lacking: near.filter((c) => c.missing_data && (!status || c.status === status.key)),
    };
  }, [selected, scope, reach, status, view.cases, view.needs_reason]);
  const rows = missing === 'reason' ? owing : missing === 'data' ? lacking : cases;
  const sorted = useMemo(() => sort ? sortCases(rows, sort.key, sort.dir) : rows, [rows, sort]);
  const { list, pager, reset } = usePages(sorted, 50, JSON.stringify([scope, status?.key, missing, reach]));
  return (
    <section className="card" aria-label="Open work">
      <div className="tc-bar">
        <span className="title">{status?.label ?? 'Open work'}</span>
        {!status && <span className="muted">{selected.map((s) => s.label).join(', ')}</span>}
        <span className="spacer" />
        <Seg<Reach> outline label="Cases in scope" items={REACH} value={reach} onPick={(value) => set({ reach: value === 'all' ? undefined : value })} />
        <FilterChip label={`Missing reason · ${owing.length}`} tone="danger" pressed={missing === 'reason'} disabled={missing !== 'reason' && !owing.length}
          onClick={() => set({ missing: missing === 'reason' ? undefined : 'reason' })} />
        <FilterChip label={`Missing data · ${lacking.length}`} tone="warn" pressed={missing === 'data'} disabled={missing !== 'data' && !lacking.length}
          onClick={() => set({ missing: missing === 'data' ? undefined : 'data' })} />
      </div>
      <CaseTable rows={list} statuses={view.statuses} manageScope={view.manage_scope} missing={owes}
        sort={sort} onSort={(next) => { setSort(next); reset(); }}
        empty={status || missing ? 'No cases match. Clear the filters to see open work.' : 'Nothing outstanding in this file.'} />
      {pager}
    </section>
  );
}
