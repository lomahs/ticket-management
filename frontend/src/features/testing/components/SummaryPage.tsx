import { Freshness, UnavailableFile } from './UploadInfo';
import { fileName } from '../model/file';
import { useQuery } from '@tanstack/react-query';
import { getRouteApi, Link } from '@tanstack/react-router';
import { useEffect, useState, type ReactNode } from 'react';
import { useMe } from '../../../shared/api/queries';
import type { Schemas } from '../../../shared/api/types';
import { Icon, IconButton } from '../../../shared/ds';
import { Seg } from '../../../shared/ui/bits';
import { Loading, QueryError } from '../../../shared/ui/states';
import { summaryQuery, type ReportTarget } from '../api';
import { testingAccess } from '../access';
import { executedOf, fileStates, groupRows, itemCount, type FileState, sortSummary, statusTotals, type RowMode, type SummaryKey, ofPhase } from '../model/summary';
import type { SortBy } from '../model/sort';
import { BurndownCard } from './BurndownCard';
import { usePref } from '../../../shared/state/prefs';
import { ColumnResizer, countColor, pct, ResultRing, segColor, SortTh, StackBar, PhasePicker } from './TableBits';
import { TestingHead, WithReport, AnkenCell, fileOwners, type FileOwners, memberLabel } from './TestingTabs';

const route = getRouteApi('/app/testing');

const MODES: [RowMode, string][] = [['combined', 'Combined'], ['family', 'By device type'], ['split', 'Split']];
type Per = '5' | '10' | 'all';
const PER: [Per, string][] = [['5', '5'], ['10', '10'], ['all', 'All']];

/** One of the two scope tables: the groups that count (In scope) or those that do not (Out scope). */
type Side = 'in' | 'out';
/** What a scope table keeps in the URL: how a file is listed, rows per page and the groups it shows (unset: all). */
interface TableView { mode: RowMode; per: Per; picked?: string[]; state?: FileState }
type SetView = (side: Side, next: Partial<TableView>) => void;

/** The uploaded results of the anken: totals, then the In scope and Out scope tables; every count opens those cases in Detail. */
export function SummaryPage() {
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const views: Record<Side, TableView> = {
    in: { mode: search.inRows ?? 'combined', per: search.inPer ?? '10', picked: search.inScopes, state: search.inState },
    out: { mode: search.outRows ?? 'combined', per: search.outPer ?? '10', picked: search.outScopes, state: search.outState },
  };
  const setView: SetView = (side, next) => void navigate({
    search: (s) => {
      const out = { ...s };
      if ('mode' in next) out[side === 'in' ? 'inRows' : 'outRows'] = next.mode === 'combined' ? undefined : next.mode;
      if ('per' in next) out[side === 'in' ? 'inPer' : 'outPer'] = next.per === '10' ? undefined : next.per;
      if ('picked' in next) out[side === 'in' ? 'inScopes' : 'outScopes'] = next.picked;
      if ('state' in next) out[side === 'in' ? 'inState' : 'outState'] = next.state;
      return out;
    },
  });
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%', minWidth: 0 }}>
      <TestingHead at="/testing" title="Summary" />
      <WithReport>{(target, members) => <Summary members={members} target={target} file={search.file} phase={search.phase} views={views} setView={setView}
        clearFile={() => void navigate({ search: (s) => ({ ...s, file: undefined }) })}
        setPhase={(p) => void navigate({ search: (s) => ({ ...s, phase: p, file: undefined }) })} />}</WithReport>
    </div>
  );
}

function Summary({ members, target, file, phase, views, setView, clearFile, setPhase }: {
  members: Schemas['ReportGroupMember'][]; target: ReportTarget; file?: number; phase?: string; views: Record<Side, TableView>; setView: SetView; clearFile: () => void; setPhase: (phase: string | undefined) => void;
}) {
  const q = useQuery(summaryQuery(target));
  const { tool } = testingAccess(useMe().data);
  const [why, setWhy] = useState(false);
  const navigate = route.useNavigate();
  useEffect(() => {
    const data = q.data;
    if (!data) return;
    const clean = (keys: string[] | undefined, excluded: boolean) => {
      if (!data.manage_scope || !keys) return undefined;
      const valid = keys.filter((k) => data.scopes.some((g) => g.key === k && g.excluded === excluded));
      return valid.length === keys.length ? keys : valid.length ? valid : undefined;
    };
    const inScopes = clean(views.in.picked, false);
    const outScopes = clean(views.out.picked, true);
    if (inScopes !== views.in.picked || outScopes !== views.out.picked) {
      void navigate({ replace: true, search: (s) => ({ ...s, inScopes, outScopes }) });
    }
  }, [navigate, q.data, views.in.picked, views.out.picked]);
  if (q.isPending) return <Loading />;
  if (q.isError) return <QueryError error={q.error} />;
  const whole = ofPhase(q.data, phase);
  const v = ofPhase(whole, undefined, target.epic);
  const owners = fileOwners(v.files, members);
  const comparison = target.group && <Comparison v={whole} members={members} selected={target.epic} />;
  const picker = (
    <>
      <PhasePicker phases={q.data.phases} value={phase} onChange={setPhase} />
      <IconButton icon="info" size="sm" label="Which phase a file is in" aria-expanded={why} onClick={() => setWhy((o) => !o)} />
      {why && <span className="eyebrow">A file belongs to the phase selected in Tool or the current phase of its linked Task.</span>}
    </>
  );
  if (file != null && !v.files.some((f) => f.id === file)) {
    return <UnavailableFile clear={clearFile} />;
  }
  if (!v.rows.length) {
    return (<>
      <section className="card" aria-label="Summary" style={{ minWidth: 0 }}>
        <div className="tc-bar"><span className="title">Summary</span>{picker}</div>
        <div style={{ padding: 20, color: 'var(--text-muted)' }}>
          {phase ? `No results for phase ${phase}.` : tool ? 'No results for files with a Phase. Upload results and link a Phase in Tool.'
            : 'No results for files with a Phase. An admin or a PIM uploads results and links a Phase in Tool.'}
        </div>
      </section>{comparison}</>
    );
  }
  const shown = file == null ? v.rows : v.rows.filter((r) => r.file_id === file);
  const one = file == null ? null : v.files.find((f) => f.id === file);
  return (
    <>
      {one && (
        <div className="eyebrow" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Icon name="file-spreadsheet" size={14} />Only <span title={one.name}>{fileName(one.name)}</span>
          <button type="button" className="hv-underline" onClick={clearFile} style={{ border: 0, background: 'none', color: 'var(--text-link)', cursor: 'pointer', font: 'inherit' }}>
            Show every file
          </button>
        </div>
      )}
      <SummaryCard v={v} file={file} phase={phase} target={target} controls={<>{picker}
        <Freshness files={v.files} ids={new Set(shown.map((r) => r.file_id))} group={target.group} /></>} />
      {comparison}
      <BurndownCard target={target} file={file} phase={phase} files={v.files} />
      {(['in', 'out'] as const).map((side) => {
        const groups = v.scopes.filter((g) => g.excluded === (side === 'out'));
        const keys = new Set(groups.map((g) => g.key));
        const rows = shown.filter((r) => keys.has(r.scope_group));
        return rows.length ? <ScopeTable owners={owners} phase={phase} key={side} target={target} v={v} side={side} groups={groups} rows={rows} view={views[side]} setView={(n) => setView(side, n)} /> : null;
      })}
    </>
  );
}

/** The cases that count, in all and per status with its share (each opens those cases in Detail), and the ring of the shares. */
function SummaryCard({ v, file, phase, target, controls }: {
  v: Schemas['SummaryView']; file?: number; phase?: string; target: ReportTarget; controls: ReactNode;
}) {
  const t = statusTotals(v, file);
  const shown = v.statuses.filter((s) => !s.excluded);
  const inScope = v.scopes.filter((g) => !g.excluded).map((g) => g.key);
  const to = (status: string[]) => ({ ...target, phased: target.group ? undefined : true, phase, file, status, scope: v.manage_scope ? inScope : undefined });
  const executed = executedOf(t, v.statuses);
  return (
    <section className="card" aria-label="Summary" style={{ minWidth: 0 }}>
      <div className="tc-bar"><span className="title">Summary</span>{controls}</div>
      <div className="tc-sumcard">
        <div role="group" aria-label="Totals" className="tc-sumtable-wrap">
          <table className="tc-table tc-sumtable" aria-label="Summary figures">
            <thead>
              <tr><th>Status</th><th className="num">Cases</th><th className="num tc-share-h">Share</th></tr>
            </thead>
            <tbody>
              <tr className="tc-sum-total">
                <td>Total</td>
                <td className="num mono">
                  <Link to="/testing/detail" search={to(shown.map((s) => s.key))} aria-label={`Total: ${t.total} cases in scope`} className="tc-count" style={{ color: 'var(--text-heading)' }}>{t.total}</Link>
                </td>
                <td className="num mono">{t.total ? '100%' : '0%'}</td>
              </tr>
              {shown.map((s) => {
                const n = t.counts[s.key] ?? 0;
                return (
                  <tr key={s.key}>
                    <td><span className="tc-dot" style={{ background: segColor(s) }} />{s.label}</td>
                    <td className="num mono">
                      <Link to="/testing/detail" search={to([s.key])} aria-label={`${s.label}: ${n} case${n === 1 ? '' : 's'}, ${pct(n, t.total)}`} className="tc-count"
                        style={{ color: n ? countColor(s, n) : 'var(--text-muted)' }}>{n}</Link>
                    </td>
                    <td className="tc-share">
                      <span className="tc-share-bar" aria-hidden="true">
                        <span style={{ width: `${t.total ? (n / t.total) * 100 : 0}%`, background: segColor(s) }} />
                      </span>
                      <span className="mono muted">{pct(n, t.total)}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="tc-ringbox">
          <ResultRing size={144} counts={t.counts} total={t.total} statuses={shown} executed={pct(executed, t.total)} />
          <p className="tc-ring-cap"><b>{executed}</b> of {t.total} cases executed</p>
        </div>
      </div>
    </section>
  );
}

/**
 * The In scope or Out scope table: the rows of the scope groups ticked in its header, added up per file (and device or device
 * type); its Rows mode, rows per page and ticks are its own.
 */
function ScopeTable({ owners, target, phase, v, side, groups, rows: every, view, setView }: {
  owners?: FileOwners; target: ReportTarget; phase?: string; v: Schemas['SummaryView']; side: Side; groups: Schemas['Group'][]; rows: Schemas['SummaryRow'][];
  view: TableView; setView: (next: Partial<TableView>) => void;
}) {
  const { mode, per } = view;
  const title = side === 'in' ? 'In scope' : 'Out scope';
  const picked = (v.manage_scope ? view.picked : undefined) ?? groups.map((g) => g.key);
  const pickedSet = new Set(picked);
  const toggle = (key: string) => setView({
    picked: groups.map((g) => g.key).filter((k) => (k === key ? !pickedSet.has(k) : pickedSet.has(k))),
  });
  // The ticked groups' rows as one group: a file's rows of FPT and JM Support add up.
  const ticked = every.filter((r) => pickedSet.has(r.scope_group)).map((r) => ({ ...r, scope_group: side }));
  // Each file's state over the ticked groups; a state picked shows its files only.
  const states = fileStates(ticked, v.statuses);
  const tally = (st: FileState) => [...states.values()].filter((x) => x === st).length;
  const stateItems: ['all' | FileState, string, number][] = [
    ['all', 'Total', states.size], ['done', 'Done', tally('done')], ['wip', 'WIP', tally('wip')], ['nys', 'NYS', tally('nys')]];
  const rows = view.state ? ticked.filter((r) => states.get(r.file_id) === view.state) : ticked;
  const scopeOf = v.manage_scope ? picked : undefined;
  const [sort, setSortBy] = useState<SortBy<SummaryKey> | null>(null);
  const [at, setAt] = useState(0);
  // One File column width for every scope table, kept in this browser.
  const [fileWidth, setFileWidth] = usePref('testing.summaryFileWidth', '');
  const fileW = Number(fileWidth) || undefined;
  const setSort = (next: SortBy<SummaryKey> | null) => { setSortBy(next); setAt(0); };
  const files = new Map(v.files.map((f) => [f.id, f]));
  const nameOf = (id: number) => fileName(files.get(id)?.name ?? `File ${id}`);
  // Combined: one row a file, with how many devices the file has in the ticked groups.
  const deviceSets = new Map<number, Set<string>>();
  for (const r of rows) deviceSets.set(r.file_id, (deviceSets.get(r.file_id) ?? new Set<string>()).add(r.device));
  const devicesIn = (fileId: number) => deviceSets.get(fileId)?.size ?? 0;
  const all = sortSummary(groupRows(rows, mode), sort, nameOf, v.statuses, mode === 'combined' ? (r) => devicesIn(r.file_id) : undefined);
  // A page holds the rows the table shows in its mode: a file each when combined, a device or device type of a file otherwise.
  const unit = mode === 'combined' ? 'Files' : 'Rows';
  const size = per === 'all' ? all.length : Number(per);
  const pages = Math.max(1, Math.ceil(all.length / Math.max(size, 1)));
  const page = Math.min(at, pages - 1);
  const list = all.slice(page * size, (page + 1) * size);
  // A status left out of the total (Out Of Scope, Other) gets a column only when this table has some.
  const cols = v.statuses.filter((s) => !s.excluded || rows.some((r) => (r.counts[s.key] ?? 0) > 0));
  const counted = v.statuses.filter((s) => !s.excluded).map((s) => s.key);
  const sum = { total: 0, counts: {} as Record<string, number> };
  for (const r of rows) {
    sum.total += r.total;
    for (const [k, n] of Object.entries(r.counts)) sum.counts[k] = (sum.counts[k] ?? 0) + n;
  }
  const shownStatuses = v.statuses.filter((s) => !s.excluded);
  // Total Item (config Result statuses): the test items with a counted case, each once however many devices test it.
  const items = v.show_total_item;
  const row = (r: Schemas['SummaryRow']) => {
    const name = nameOf(r.file_id);
    const where = mode === 'split' ? { device: r.device } : mode === 'family' ? { family: r.family } : {};
    const on = mode === 'combined' ? '' : ` on ${r.device}`;
    const search = (status: string[]) => ({ ...target, phased: target.group ? undefined : true, phase, status, file: r.file_id, scope: scopeOf, ...where });
    return (
      <tr key={`${r.file_id}|${r.device}`}>
        {owners && <AnkenCell owner={owners.get(r.file_id)} />}
        <td><Link title={files.get(r.file_id)?.name} to="/testing/file" search={{ anken: files.get(r.file_id)?.epic ?? target.anken, phase, file: r.file_id }} state={{ testingOrigin: 'summary' }}
          className="tc-count" style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{name}</Link></td>
        {mode === 'combined' ? <td className="num mono">{devicesIn(r.file_id)}</td> : <td>{r.device}</td>}
        {items && <td className="num mono">{r.items.length}</td>}
        <td className="num mono" style={{ fontWeight: 700 }}>
          <Link to="/testing/detail" search={search(counted)} aria-label={`${r.total} cases in ${name}${on}`} className="tc-count" style={{ color: 'var(--text-heading)' }}>{r.total}</Link>
        </td>
        {cols.map((s) => {
          const n = r.counts[s.key] ?? 0;
          return (
            <td key={s.key} className="num mono">
              {n ? <Link to="/testing/detail" search={search([s.key])} aria-label={`${n} ${s.key} in ${name}${on}`} className="tc-count" style={{ color: countColor(s, n) }}>{n}</Link>
                : <span className="muted">0</span>}
            </td>
          );
        })}
        <td className="num"><span className="tc-exec"><StackBar counts={r.counts} statuses={shownStatuses} /><span className="mono">{pct(executedOf(r, v.statuses), r.total)}</span></span></td>
      </tr>
    );
  };
  const th = (k: SummaryKey, label: string, num = false, color?: string) => <SortTh key={k} k={k} label={label} sort={sort} onSort={setSort} num={num} color={color} />;
  return (
    <section className="card" aria-label={title} style={{ minWidth: 0 }}>
      <div className="tc-bar">
        <span className="title">{title}</span>
        {side === 'out' && <span className="tc-chip" style={{ background: 'var(--surface-hover)', color: 'var(--text-muted)' }}>Not in total</span>}
        <span className="eyebrow">{sum.total} case{sum.total === 1 ? '' : 's'} counted</span>
        <span className="spacer" />
        <span className="tc-exec eyebrow">{pct(executedOf(sum, v.statuses), sum.total)} executed<StackBar counts={sum.counts} statuses={shownStatuses} /></span>
        <span className="eyebrow">Rows</span>
        <Seg outline label="Rows" items={MODES} value={mode} onPick={(m) => { setAt(0); setView({ mode: m }); }} />
      </div>
      <div className="tc-scopes">
        {v.manage_scope && (
          <div className="tc-scopes-ticks" role="group" aria-label={`Scope groups of ${title}`}>
            {groups.map((g) => (
              <label key={g.key}>
                <input type="checkbox" checked={pickedSet.has(g.key)} onChange={() => { setAt(0); toggle(g.key); }} />{g.label}
              </label>
            ))}
          </div>
        )}
        <span className="spacer" />
        <span className="eyebrow">Files</span>
        <Seg outline label="File status" items={stateItems} value={view.state ?? 'all'}
          onPick={(st) => { setAt(0); setView({ state: st === 'all' ? undefined : st }); }} />
      </div>
      {!rows.length ? (
        <div style={{ padding: 20, color: 'var(--text-muted)' }}>{!picked.length ? 'Tick a scope group to see its files.' : view.state ? `No ${view.state === 'nys' ? 'NYS' : view.state === 'wip' ? 'WIP' : 'Done'} files.` : 'No cases in the ticked scope groups.'}</div>
      ) : <>
      <div className="tc-tool-scroll">
        <table className="tc-table tc-sum">
          <colgroup>
            {target.group && <col />}<col /><col />
            {items && <col className="tc-eq" />}
            {[{ key: 'total' }, ...cols].map((s) => <col key={s.key} className="tc-eq" />)}
            <col />
          </colgroup>
          <thead>
            <tr>
              {target.group && <th>Anken</th>}
              <SortTh k="file" label="File" sort={sort} onSort={setSort} width={fileW}>
                <ColumnResizer label="Resize the File column" width={fileW} onChange={(px) => setFileWidth(px == null ? '' : String(px))} />
              </SortTh>{th('device', mode === 'split' ? 'Device' : mode === 'family' ? 'Device type' : 'Devices', mode === 'combined')}
              {items && th('items', 'Total Item', true)}
              {th('total', 'Total', true)}
              {cols.map((s) => th(`s:${s.key}`, s.label, true, countColor(s, 1)))}
              {th('executed', 'Executed', true)}
            </tr>
          </thead>
          <tbody>
            {list.map(row)}
          </tbody>
          <tfoot>
            <tr>
              <td>Total</td>{target.group && <td />}<td />
              {items && <td className="num mono">{itemCount(rows)}</td>}
              <td className="num mono">{sum.total}</td>
              {cols.map((s) => <td key={s.key} className="num mono" style={{ color: countColor(s, sum.counts[s.key] ?? 0) }}>{sum.counts[s.key] ?? 0}</td>)}
              <td className="num mono">{pct(executedOf(sum, v.statuses), sum.total)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      {all.length > 5 && (
        <div className="tc-pager">
          <span className="eyebrow">{unit} {page * size + 1}–{Math.min((page + 1) * size, all.length)} of {all.length}</span>
          {pages > 1 && <>
            <IconButton icon="chevron-left" size="sm" label="Previous page" disabled={page === 0} onClick={() => setAt(page - 1)} />
            <IconButton icon="chevron-right" size="sm" label="Next page" disabled={page === pages - 1} onClick={() => setAt(page + 1)} />
          </>}
          <span className="spacer" />
          <span className="eyebrow">{unit} per page</span>
          <Seg outline label={`${unit} per page`} items={PER} value={per} onPick={(p) => { setAt(0); setView({ per: p }); }} />
        </div>
      )}
      </>}
    </section>
  );
}

/** Use the full phase selection, even when the other cards show just one anken. */
function Comparison({ v, members, selected }: {
  v: Schemas['SummaryView']; members: Schemas['ReportGroupMember'][]; selected?: string;
}) {
  const statuses = v.statuses.filter((s) => !s.excluded);
  const cells = (t: ReturnType<typeof statusTotals>) => <>
    <td className="num mono">{t.total}</td>
    {statuses.map((s) => <td key={s.key} className="num mono" style={{ color: countColor(s, t.counts[s.key] ?? 0) }}>
      {t.counts[s.key] ?? 0}
    </td>)}
    <td className="num mono">{pct(executedOf(t, statuses), t.total)}</td>
  </>;
  return (
    <section className="card" style={{ minWidth: 0 }}>
      <div className="tc-bar"><span className="title">By anken</span><span className="eyebrow">In Scope</span></div>
      <div className="tc-tool-scroll">
        <table className="tc-table" aria-label="By anken">
          <thead><tr><th>Anken</th><th className="num">Total</th>
            {statuses.map((s) => <th key={s.key} className="num">{s.label}</th>)}<th className="num">% Executed</th>
          </tr></thead>
          <tbody>{members.map((m) => (
            <tr key={m.key} className={m.key === selected ? 'tc-group' : undefined}>
              <td>{memberLabel(m)} {m.key === selected && <strong>Selected</strong>}</td>
              {cells(statusTotals(ofPhase(v, undefined, m.key)))}
            </tr>
          ))}</tbody>
          <tfoot><tr><td>Total</td>{cells(statusTotals(v))}</tr></tfoot>
        </table>
      </div>
    </section>
  );
}
