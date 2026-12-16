import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import type { Schemas } from '../../../shared/api/types';
import { Button, DateRangeField, TextField } from '../../../shared/ds';
import { ymd } from '../../../shared/format/dates';
import { useMeta } from '../../../shared/api/queries';
import { useOpenTicket } from '../../../shared/state/ticket';
import { Loading, QueryError } from '../../../shared/ui/states';
import { casesQuery, summaryQuery } from '../api';
import { PhasePicker, SortTh } from './TableBits';
import type { SortBy } from '../model/sort';
import { filesOfPhase, ofPhase } from '../model/summary';
import { filterCases, sortCases, type CaseKey } from '../model/detail';
import { FilterChip, StatusChip } from './StatusCells';
import { TestingHead, WithAnken } from './TestingTabs';

const route = getRouteApi('/app/testing/detail');
const PAGE = 50;
/** A ticket id that is a Jira key of a synced project opens the ticket (a bug tracker's own ids look the same). */
const JIRA_KEY = /^([A-Z][A-Z0-9]+)-\d+$/;

export function DetailPage() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%', minWidth: 0 }}>
      <TestingHead at="/testing/detail" title="Detail" />
      <WithAnken>{(epic) => <Meta epic={epic} />}</WithAnken>
    </div>
  );
}

/** The statuses, scope groups and files come with the Summary. */
function Meta({ epic }: { epic: string }) {
  const q = useQuery(summaryQuery(epic));
  if (q.isPending) return <Loading />;
  if (q.isError) return <QueryError error={q.error} />;
  return <Detail epic={epic} v={q.data} />;
}

/** Detail's normal order: by file, each file's cases as the tool lists them. */
const BY_FILE: SortBy<CaseKey> = { key: 'file_id', dir: 'asc' };

const COLUMNS: [CaseKey, string][] = [
  ['file_id', 'File'], ['sheet', 'Sheet · row'], ['device', 'Device'], ['case_no', 'No.'], ['scope', 'Scope'], ['status', 'Status'],
  ['test_date', 'Date'], ['pic', 'PIC'], ['ticket_id', 'Ticket'], ['note', 'Note'],
];

function Detail({ epic, v: whole }: { epic: string; v: Schemas['SummaryView'] }) {
  const search = route.useSearch();
  const v = ofPhase(whole, search.phase);
  const ids = filesOfPhase(whole.files, search.phase);
  const navigate = route.useNavigate();
  const review = v.statuses.filter((s) => s.review).map((s) => s.key);
  const counting = v.scopes.filter((g) => !g.excluded).map((g) => g.key);
  const statuses = search.status ?? review;
  // A saved Detail link may refer to the other scope mode. Preserve intentional empty selections when managed.
  const staleScope = search.scope !== undefined && (!v.manage_scope
    || search.scope.some((key) => !v.scopes.some((g) => g.key === key)));
  const scopes = staleScope ? counting : search.scope ?? counting;
  useEffect(() => {
    if (staleScope) void navigate({ replace: true, search: (s) => ({ ...s, scope: undefined }) });
  }, [navigate, staleScope]);
  const [pic, setPic] = useState('');
  const [range, setRange] = useState({ from: '', to: '' });
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<SortBy<CaseKey> | null>(null); // null: the normal order, by file
  const [page, setPage] = useState(0);
  // the server's order of the statuses, so the same set is one query
  const asked = v.statuses.map((s) => s.key).filter((k) => statuses.includes(k));
  const cases = useQuery({ ...casesQuery(epic, asked), placeholderData: keepPreviousData });
  const set = (patch: Partial<typeof search>) => { setPage(0); void navigate({ search: (s) => ({ ...s, ...patch }) }); };
  const toggle = (list: string[], k: string) => (list.includes(k) ? list.filter((x) => x !== k) : [...list, k]);
  const files = new Map(v.files.map((f) => [f.id, f.name]));
  const all = (cases.data ?? []).filter((c) => ids == null || ids.has(c.file_id));
  const devices = [...new Set(all.map((c) => c.device))].sort();
  const families = [...new Set(all.map((c) => c.family))].sort();
  const pics = [...new Set(all.map((c) => c.pic).filter(Boolean))].sort();
  const shown = sortCases(filterCases(all, {
    scopes, file: search.file, device: search.device, family: search.family, pic: pic || undefined, from: range.from || undefined, to: range.to || undefined, q,
  }), (sort ?? BY_FILE).key, (sort ?? BY_FILE).dir);
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const at = Math.min(page, pages - 1);
  const byKey = new Map(v.statuses.map((s) => [s.key, s]));
  const where = search.device ? `d:${search.device}` : search.family ? `f:${search.family}` : '';

  return (
    <>
      <section className="card" aria-label="Filters" style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div role="group" aria-label="Statuses" className="tc-chips">
          <span className="tc-chips-l">Status</span>
          <FilterChip label="All" pressed={!asked.length} onClick={() => set({ status: [] })} />
          {v.statuses.map((s) => <FilterChip key={s.key} label={s.label} tone={s.tone} pressed={asked.includes(s.key)} onClick={() => set({ status: toggle(asked, s.key) })} />)}
        </div>
        <div role="group" aria-label="Scope groups" className="tc-chips">
          <span className="tc-chips-l">Scope</span>
          {v.scopes.map((g) => <FilterChip key={g.key} label={g.excluded ? `${g.label} (not counted)` : g.label} disabled={!v.manage_scope} pressed={scopes.includes(g.key)} onClick={() => set({ scope: toggle(scopes, g.key) })} />)}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <PhasePicker phases={whole.phases} value={search.phase} onChange={(p) => set({ phase: p, file: undefined })} />
          <select className="tc-select" aria-label="File" value={search.file ?? ''} style={{ width: 200 }}
            onChange={(e) => set({ file: e.target.value ? Number(e.target.value) : undefined })}>
            <option value="">Every file</option>
            {v.files.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
          <select className="tc-select" aria-label="Device" value={where} style={{ width: 180 }}
            onChange={(e) => {
              const val = e.target.value;
              set({ device: val.startsWith('d:') ? val.slice(2) : undefined, family: val.startsWith('f:') ? val.slice(2) : undefined });
            }}>
            <option value="">Every device</option>
            <optgroup label="Device types">{families.map((f) => <option key={f} value={`f:${f}`}>{f}</option>)}</optgroup>
            <optgroup label="Devices">{devices.map((d) => <option key={d} value={`d:${d}`}>{d}</option>)}</optgroup>
          </select>
          <select className="tc-select" aria-label="PIC" value={pic} style={{ width: 150 }} onChange={(e) => { setPic(e.target.value); setPage(0); }}>
            <option value="">Every PIC</option>
            {pics.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
          <DateRangeField size="sm" from={range.from} to={range.to} onChange={(r) => { setRange(r); setPage(0); }} />
          <TextField size="sm" iconBefore="search" aria-label="Search the cases" placeholder="No., note, ticket…" value={q}
            onChange={(t) => { setQ(t); setPage(0); }} style={{ width: 220 }} />
        </div>
      </section>
      <section className="card" aria-label="Test cases" style={{ minWidth: 0 }}>
        <div className="tc-bar">
          <span className="title">{shown.length} case{shown.length === 1 ? '' : 's'}</span>
          {cases.isFetching && <span className="eyebrow">Loading…</span>}
          <span className="spacer" />
          {pages > 1 && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <span className="eyebrow">{at * PAGE + 1}–{Math.min(shown.length, (at + 1) * PAGE)} of {shown.length}</span>
              <Button appearance="subtle" size="sm" iconBefore="chevron-left" disabled={at === 0} onClick={() => setPage(at - 1)}>Previous</Button>
              <Button appearance="subtle" size="sm" iconAfter="chevron-right" disabled={at >= pages - 1} onClick={() => setPage(at + 1)}>Next</Button>
            </span>
          )}
        </div>
        {cases.isError ? <QueryError error={cases.error} /> : cases.isPending ? <Loading /> : (
          <div style={{ overflowX: 'auto' }}>
            <table className="tc-table" aria-label="Cases">
              <thead>
                <tr>
                  {COLUMNS.filter(([k]) => v.manage_scope || k !== 'scope').map(([k, l]) => <SortTh key={k} k={k} label={l} sort={sort} onSort={(x) => { setPage(0); setSort(x); }} />)}
                </tr>
              </thead>
              <tbody>
                {shown.slice(at * PAGE, (at + 1) * PAGE).map((c) => (
                  <tr key={`${c.file_id}|${c.sheet}|${c.device}|${c.row}`}>
                    <td className="ellipsis" style={{ maxWidth: 200 }} title={files.get(c.file_id)}>{files.get(c.file_id) ?? c.file_id}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{c.sheet} <span className="muted mono">· {c.row}</span></td>
                    <td>{c.device}</td>
                    <td className="mono">{c.case_no}</td>
                    {v.manage_scope && <td>{c.scope}</td>}
                    <td><StatusChip status={byKey.get(c.status)} fallback={c.status} /></td>
                    <td className="mono">{c.test_date ? ymd(c.test_date) : <span className="muted">—</span>}</td>
                    <td>{c.pic || <span className="muted">—</span>}</td>
                    <td style={{ whiteSpace: 'nowrap' }}><TicketIds text={c.ticket_id} /></td>
                    <td style={{ minWidth: 200, overflowWrap: 'anywhere' }}>{c.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!shown.length && <div className="empty-row">No case matches these filters.</div>}
          </div>
        )}
      </section>
    </>
  );
}

/** The ticket cell: each Jira key of a synced project in it opens the ticket; anything else stays text. */
function TicketIds({ text }: { text: string }) {
  const open = useOpenTicket();
  const projects = useMeta().data?.projects ?? [];
  const isKey = (p: string) => {
    const m = JIRA_KEY.exec(p);
    return !!m && projects.includes(m[1]);
  };
  const parts = text.split(/([\s,、;]+)/);
  if (!parts.some(isKey)) return <>{text}</>;
  return (
    <>
      {parts.map((p, i) => (isKey(p)
        ? <button key={i} type="button" className="key hv-underline row-btn" onClick={() => open(p)}>{p}</button>
        : <span key={i}>{p}</span>))}
    </>
  );
}
