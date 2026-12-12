import { useQuery } from '@tanstack/react-query';
import { getRouteApi, Link } from '@tanstack/react-router';
import { Fragment, useState } from 'react';
import type { Schemas } from '../../../shared/api/types';
import { Icon, IconButton } from '../../../shared/ds';
import { Seg } from '../../../shared/ui/bits';
import { Loading, QueryError } from '../../../shared/ui/states';
import { summaryQuery } from '../api';
import { groupRows, totals, type RowMode } from '../model/summary';
import { functionLabel, toneOf } from '../model/tone';
import { TestingHead, WithAnken } from './TestingTabs';

const route = getRouteApi('/app/testing');

const MODES: [RowMode, string][] = [['combined', 'Combined'], ['family', 'By device type'], ['split', 'Split']];

/** The uploaded results of the anken: totals, then one table per scope group; every count opens those cases in Detail. */
export function SummaryPage() {
  const { rows = 'combined', file } = route.useSearch();
  const navigate = route.useNavigate();
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%', minWidth: 0 }}>
      <TestingHead at="/testing" title="Summary">
        <span className="eyebrow">Rows</span>
        <Seg outline items={MODES} value={rows} onPick={(m) => void navigate({ search: (s) => ({ ...s, rows: m === 'combined' ? undefined : m }) })} />
      </TestingHead>
      <WithAnken>{(epic) => <Summary epic={epic} mode={rows} file={file} clearFile={() => void navigate({ search: (s) => ({ ...s, file: undefined }) })} />}</WithAnken>
    </div>
  );
}

function Summary({ epic, mode, file, clearFile }: { epic: string; mode: RowMode; file?: number; clearFile: () => void }) {
  const q = useQuery(summaryQuery(epic));
  if (q.isPending) return <Loading />;
  if (q.isError) return <QueryError error={q.error} />;
  const v = q.data;
  if (!v.rows.length) {
    return <div className="card" style={{ padding: 20, color: 'var(--text-muted)' }}>No results uploaded yet. Load the folder in Tool, then Upload results.</div>;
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
      <Kpis v={v} file={file} epic={epic} />
      {v.scopes.map((g) => {
        const rows = shown.filter((r) => r.scope_group === g.key);
        return rows.length ? <GroupTable key={g.key} epic={epic} v={v} group={g} rows={rows} mode={mode} /> : null;
      })}
    </>
  );
}

function Kpis({ v, file, epic }: { v: Schemas['SummaryView']; file?: number; epic: string }) {
  const t = totals(v, file);
  const pct = t.total ? Math.round((t.worked / t.total) * 100) : 0;
  const review = v.statuses.filter((s) => s.review && !s.excluded).map((s) => s.key);
  const counted = v.statuses.filter((s) => !s.excluded).map((s) => s.key);
  const inScope = v.scopes.filter((g) => !g.excluded).map((g) => g.key);
  const kpi = (label: string, value: string, sub?: string, search?: Record<string, unknown>, fg?: string) => {
    const body = (
      <>
        <span className="tc-kpi-v" style={fg ? { color: fg } : undefined}>{value}</span>
        <span className="tc-kpi-l">{label}</span>
        {sub && <span className="eyebrow">{sub}</span>}
      </>
    );
    return search
      ? <Link key={label} to="/testing/detail" search={{ anken: epic, file, ...search }} className="tc-kpi hv-bg">{body}</Link>
      : <div key={label} className="tc-kpi">{body}</div>;
  };
  return (
    <div role="group" aria-label="Totals" className="tc-kpis">
      {kpi('In scope', String(t.total), 'cases counted', { status: counted, scope: inScope })}
      {kpi('Worked', `${pct}%`, `${t.worked} of ${t.total}`)}
      {kpi('Executed', String(t.executed), 'OK, NG, NG-OK')}
      {t.issues.map(({ status, count }) => kpi(status.label, String(count), undefined, { status: [status.key] }, count ? toneOf(status.tone).fg : undefined))}
      {kpi('Remaining', String(t.remaining), 'still to test')}
      {kpi('To review', String(t.review), undefined, { status: review })}
    </div>
  );
}

function GroupTable({ epic, v, group, rows, mode }: {
  epic: string; v: Schemas['SummaryView']; group: Schemas['Group']; rows: Schemas['SummaryRow'][]; mode: RowMode;
}) {
  const [open, setOpen] = useState<number[]>([]);
  const files = new Map(v.files.map((f) => [f.id, f]));
  const list = groupRows(rows, mode);
  const total = list.reduce((a, r) => a + r.total, 0);
  const cols = v.statuses;
  const row = (r: Schemas['SummaryRow'], m: RowMode, sub = false) => {
    const f = files.get(r.file_id);
    const name = f?.name ?? `File ${r.file_id}`;
    const where = m === 'split' ? { device: r.device } : m === 'family' ? { family: r.family } : {};
    const on = m === 'combined' ? '' : ` on ${r.device}`;
    const search = (status: string[]) => ({ anken: epic, status, file: r.file_id, scope: [group.key], ...where });
    const expandable = m === 'combined' && !sub && rows.filter((x) => x.file_id === r.file_id).length > 0;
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
              <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                <span className="heading" style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{name}</span>
                <span className="eyebrow">{f?.task && f.function ? functionLabel(f.task, f.function) : 'Not linked to a function'}</span>
              </span>
            )}
          </span>
        </td>
        {mode !== 'combined' && <td>{r.device}</td>}
        {cols.map((s) => {
          const n = r.counts[s.key] ?? 0;
          return (
            <td key={s.key} className="num mono" style={s.excluded ? { color: 'var(--text-muted)' } : undefined}>
              {n ? <Link to="/testing/detail" search={search([s.key])} aria-label={`${n} ${s.key} in ${name}${on}`} className="tc-count">{n}</Link> : <span className="muted">0</span>}
            </td>
          );
        })}
        <td className="num mono" style={{ fontWeight: 700 }}>
          <Link to="/testing/detail" search={search(cols.filter((s) => !s.excluded).map((s) => s.key))} aria-label={`${r.total} cases in ${name}${on}`} className="tc-count">{r.total}</Link>
        </td>
      </tr>
    );
  };
  return (
    <section className="card" aria-label={group.label} style={{ minWidth: 0 }}>
      <div className="tc-bar">
        <span className="title">{group.label}</span>
        {group.excluded && <span className="tc-chip" style={{ background: 'var(--surface-hover)', color: 'var(--text-muted)' }}>Not in total</span>}
        <span className="eyebrow">{total} case{total === 1 ? '' : 's'} counted</span>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table className="tc-table">
          <thead>
            <tr>
              <th>File · function</th>{mode !== 'combined' && <th>{mode === 'split' ? 'Device' : 'Device type'}</th>}
              {cols.map((s) => <th key={s.key} className="num" title={s.excluded ? 'Not counted in the total' : undefined}>{s.label}</th>)}
              <th className="num">Total</th>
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
        </table>
      </div>
    </section>
  );
}
