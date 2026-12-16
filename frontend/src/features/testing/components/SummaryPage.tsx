import { useQuery } from '@tanstack/react-query';
import { getRouteApi, Link } from '@tanstack/react-router';
import { Fragment, useState, type ReactNode } from 'react';
import type { Schemas } from '../../../shared/api/types';
import { Icon, IconButton } from '../../../shared/ds';
import { Seg } from '../../../shared/ui/bits';
import { Loading, QueryError } from '../../../shared/ui/states';
import { summaryQuery } from '../api';
import { executedOf, groupRows, sortSummary, statusTotals, type RowMode, type SummaryKey, ofPhase } from '../model/summary';
import type { SortBy } from '../model/sort';
import { BurndownCard } from './BurndownCard';
import { usePref } from '../../../shared/state/prefs';
import { ColumnResizer, countColor, pct, ResultRing, segColor, SortTh, StackBar, PhasePicker } from './TableBits';
import { TestingHead, WithAnken } from './TestingTabs';

const route = getRouteApi('/app/testing');

const MODES: [RowMode, string][] = [['combined', 'Combined'], ['family', 'By device type'], ['split', 'Split']];
type Per = '5' | '10' | 'all';
const PER: [Per, string][] = [['5', '5'], ['10', '10'], ['all', 'All']];

/** The uploaded results of the anken: totals, then one table per scope group; every count opens those cases in Detail. */
export function SummaryPage() {
  const { rows = 'combined', file, phase, per = '10' } = route.useSearch();
  const navigate = route.useNavigate();
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%', minWidth: 0 }}>
      <TestingHead at="/testing" title="Summary" />
      <WithAnken>{(epic) => <Summary epic={epic} mode={rows} file={file} phase={phase} per={per}
        setPer={(p) => void navigate({ search: (s) => ({ ...s, per: p === '10' ? undefined : p }) })} clearFile={() => void navigate({ search: (s) => ({ ...s, file: undefined }) })}
        setMode={(m) => void navigate({ search: (s) => ({ ...s, rows: m === 'combined' ? undefined : m }) })}
        setPhase={(p) => void navigate({ search: (s) => ({ ...s, phase: p, file: undefined }) })} />}</WithAnken>
    </div>
  );
}

function Summary({ epic, mode, file, phase, per, setPer, clearFile, setMode, setPhase }: {
  epic: string; mode: RowMode; file?: number; phase?: string; per: Per; setPer: (p: Per) => void; clearFile: () => void; setMode: (m: RowMode) => void; setPhase: (phase: string | undefined) => void;
}) {
  const q = useQuery(summaryQuery(epic));
  const [why, setWhy] = useState(false);
  if (q.isPending) return <Loading />;
  if (q.isError) return <QueryError error={q.error} />;
  if (!q.data.rows.length) {
    return <div className="card" style={{ padding: 20, color: 'var(--text-muted)' }}>No results uploaded yet. Load the folder in Tool, then Upload results.</div>;
  }
  const v = ofPhase(q.data, phase);
  const picker = (
    <>
      <PhasePicker phases={q.data.phases} value={phase} onChange={setPhase} />
      <IconButton icon="info" size="sm" label="Which phase a file is in" aria-expanded={why} onClick={() => setWhy((o) => !o)} />
      {why && <span className="eyebrow">A file belongs to the phase of the Execute Task its function is under.</span>}
    </>
  );
  if (!v.rows.length) {
    return (
      <section className="card" aria-label="Summary" style={{ minWidth: 0 }}>
        <div className="tc-bar"><span className="title">Summary</span>{picker}</div>
        <div style={{ padding: 20, color: 'var(--text-muted)' }}>No results uploaded in phase {phase} yet.</div>
      </section>
    );
  }
  const shown = file == null ? v.rows : v.rows.filter((r) => r.file_id === file);
  const one = file == null ? null : v.files.find((f) => f.id === file);
  return (
    <>
      {one && (
        <div className="eyebrow" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Icon name="file-spreadsheet" size={14} />Only {one.name}
          <button type="button" className="hv-underline" onClick={clearFile} style={{ border: 0, background: 'none', color: 'var(--text-link)', cursor: 'pointer', font: 'inherit' }}>
            Show every file
          </button>
        </div>
      )}
      <SummaryCard v={v} file={file} phase={phase} epic={epic} controls={picker} />
      <BurndownCard epic={epic} file={file} phase={phase} />
      {v.scopes.map((g) => {
        const rows = shown.filter((r) => r.scope_group === g.key);
        return rows.length ? <GroupTable key={g.key} epic={epic} v={v} group={g} rows={rows} mode={mode} setMode={setMode} per={per} setPer={setPer} /> : null;
      })}
    </>
  );
}

/** The cases that count, in all and per status with its share (each opens those cases in Detail), and the ring of the shares. */
function SummaryCard({ v, file, phase, epic, controls }: {
  v: Schemas['SummaryView']; file?: number; phase?: string; epic: string; controls: ReactNode;
}) {
  const t = statusTotals(v, file);
  const shown = v.statuses.filter((s) => !s.excluded);
  const inScope = v.scopes.filter((g) => !g.excluded).map((g) => g.key);
  const to = (status: string[]) => ({ anken: epic, phase, file, status, scope: v.manage_scope ? inScope : undefined });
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

function GroupTable({ epic, v, group, rows, mode, setMode, per, setPer }: {
  epic: string; v: Schemas['SummaryView']; group: Schemas['Group']; rows: Schemas['SummaryRow'][]; mode: RowMode; setMode: (m: RowMode) => void;
  per: Per; setPer: (p: Per) => void;
}) {
  const [open, setOpen] = useState<number[]>([]);
  const [sort, setSortBy] = useState<SortBy<SummaryKey> | null>(null);
  const [at, setAt] = useState(0);
  // One File column width for every scope table, kept in this browser.
  const [fileWidth, setFileWidth] = usePref('testing.summaryFileWidth', '');
  const fileW = Number(fileWidth) || undefined;
  const setSort = (next: SortBy<SummaryKey> | null) => { setSortBy(next); setAt(0); };
  const files = new Map(v.files.map((f) => [f.id, f]));
  const nameOf = (id: number) => files.get(id)?.name ?? `File ${id}`;
  const all = sortSummary(groupRows(rows, mode), sort, nameOf, v.statuses);
  // A page holds whole files: with rows per device, every row of a file is on the file's page.
  const order = [...new Set(all.map((r) => r.file_id))];
  const size = per === 'all' ? order.length : Number(per);
  const pages = Math.max(1, Math.ceil(order.length / Math.max(size, 1)));
  const page = Math.min(at, pages - 1);
  const onPage = new Set(order.slice(page * size, (page + 1) * size));
  const list = all.filter((r) => onPage.has(r.file_id));
  // A status left out of the total (Out Of Scope, Other) gets a column only when this table has some.
  const cols = v.statuses.filter((s) => !s.excluded || rows.some((r) => (r.counts[s.key] ?? 0) > 0));
  const counted = v.statuses.filter((s) => !s.excluded).map((s) => s.key);
  const sum = { total: 0, counts: {} as Record<string, number> };
  for (const r of rows) {
    sum.total += r.total;
    for (const [k, n] of Object.entries(r.counts)) sum.counts[k] = (sum.counts[k] ?? 0) + n;
  }
  const shownStatuses = v.statuses.filter((s) => !s.excluded);
  const row = (r: Schemas['SummaryRow'], m: RowMode, sub = false) => {
    const name = nameOf(r.file_id);
    const where = m === 'split' ? { device: r.device } : m === 'family' ? { family: r.family } : {};
    const on = m === 'combined' ? '' : ` on ${r.device}`;
    const search = (status: string[]) => ({ anken: epic, status, file: r.file_id, scope: v.manage_scope ? [group.key] : undefined, ...where });
    const expandable = m === 'combined' && !sub;
    const isOpen = open.includes(r.file_id);
    return (
      <tr key={`${r.file_id}|${r.device}|${sub}`} className={sub ? 'tc-sub' : undefined}>
        <td>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
            {expandable && (
              <IconButton icon={isOpen ? 'chevron-down' : 'chevron-right'} size="sm" label={`${isOpen ? 'Hide' : 'Show'} the devices of ${name}`}
                aria-expanded={isOpen} onClick={() => setOpen((o) => (isOpen ? o.filter((x) => x !== r.file_id) : [...o, r.file_id]))} />
            )}
            {sub ? <span className="muted" style={{ paddingLeft: 38 }}>{r.device}</span> : (
              <span className="heading" style={{ fontWeight: 600, overflowWrap: 'anywhere', minWidth: 0 }}>{name}</span>
            )}
          </span>
        </td>
        {mode !== 'combined' && <td>{r.device}</td>}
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
    <section className="card" aria-label={group.label} style={{ minWidth: 0 }}>
      <div className="tc-bar">
        <span className="title">{group.label}</span>
        {group.excluded && <span className="tc-chip" style={{ background: 'var(--surface-hover)', color: 'var(--text-muted)' }}>Not in total</span>}
        <span className="eyebrow">{sum.total} case{sum.total === 1 ? '' : 's'} counted</span>
        <span className="spacer" />
        <span className="tc-exec eyebrow">{pct(executedOf(sum, v.statuses), sum.total)} executed<StackBar counts={sum.counts} statuses={shownStatuses} /></span>
        <span className="eyebrow">Rows</span>
        <Seg outline label="Rows" items={MODES} value={mode} onPick={setMode} />
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table className="tc-table tc-sum">
          <colgroup>
            <col />{mode !== 'combined' && <col />}
            {[{ key: 'total' }, ...cols].map((s) => <col key={s.key} className="tc-eq" />)}
            <col />
          </colgroup>
          <thead>
            <tr>
              <SortTh k="file" label="File" sort={sort} onSort={setSort} width={fileW}>
                <ColumnResizer label="Resize the File column" width={fileW} onChange={(px) => setFileWidth(px == null ? '' : String(px))} />
              </SortTh>{mode !== 'combined' && th('device', mode === 'split' ? 'Device' : 'Device type')}
              {th('total', 'Total', true)}
              {cols.map((s) => th(`s:${s.key}`, s.label, true, countColor(s, 1)))}
              {th('executed', 'Executed', true)}
            </tr>
          </thead>
          <tbody>
            {list.map((r) => (
              <Fragment key={`${r.file_id}|${r.device}`}>
                {row(r, mode)}
                {mode === 'combined' && open.includes(r.file_id) && rows.filter((x) => x.file_id === r.file_id).map((x) => row(x, 'split', true))}
              </Fragment>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td>Total</td>{mode !== 'combined' && <td />}
              <td className="num mono">{sum.total}</td>
              {cols.map((s) => <td key={s.key} className="num mono" style={{ color: countColor(s, sum.counts[s.key] ?? 0) }}>{sum.counts[s.key] ?? 0}</td>)}
              <td className="num mono">{pct(executedOf(sum, v.statuses), sum.total)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      {order.length > 5 && (
        <div className="tc-pager">
          <span className="eyebrow">Files {page * size + 1}–{Math.min((page + 1) * size, order.length)} of {order.length}</span>
          {pages > 1 && <>
            <IconButton icon="chevron-left" size="sm" label="Previous page" disabled={page === 0} onClick={() => setAt(page - 1)} />
            <IconButton icon="chevron-right" size="sm" label="Next page" disabled={page === pages - 1} onClick={() => setAt(page + 1)} />
          </>}
          <span className="spacer" />
          <span className="eyebrow">Files per page</span>
          <Seg outline label="Files per page" items={PER} value={per} onPick={(p) => { setAt(0); setPer(p); }} />
        </div>
      )}
    </section>
  );
}
