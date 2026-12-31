import { Freshness, UnavailableFile } from './UploadInfo';
import { useQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { useEffect, useMemo, useState } from 'react';
import type { Schemas } from '../../../shared/api/types';
import { IconButton, TextField } from '../../../shared/ds';
import { Seg } from '../../../shared/ui/bits';
import { Loading, QueryError } from '../../../shared/ui/states';
import { lacksReason, REACH } from '../model/file';
import type { Reach } from '../search';
import { casesQuery, testingMetadataQuery, type ReportTarget } from '../api';
import { CaseFilters, dateLabel, fileLabel, ReportBar, type AppliedFilter } from './ReportBar';
import type { SortBy } from '../model/sort';
import { filesOfPhase, ofPhase } from '../model/summary';
import { filterCases, sortCases, type CaseKey } from '../model/detail';
import { CaseTable } from './CaseTable';
import { FilterChip } from './StatusCells';
import { TestingHead, WithReport, fileOwners, type FileOwners } from './TestingTabs';

const route = getRouteApi('/app/testing/detail');
const PAGE = 50;
export function DetailPage() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%', minWidth: 0 }}>
      <TestingHead at="/testing/detail" title="Detail" />
      <WithReport>{(target, members) => <Meta target={target} members={members} />}</WithReport>
    </div>
  );
}

/** The statuses, scope groups and files come with the Summary. */
function Meta({ target, members }: { target: ReportTarget; members: Schemas['ReportGroupMember'][] }) {
  const q = useQuery(testingMetadataQuery(target));
  if (q.isPending) return <><ReportBar /><Loading /></>;
  if (q.isError) return <><ReportBar /><QueryError error={q.error} /></>;
  return <Detail target={target} v={q.data} owners={fileOwners(q.data.files, members)} />;
}

/** Detail's normal order: by file, each file's cases as the tool lists them. */
const BY_FILE: SortBy<CaseKey> = { key: 'file_id', dir: 'asc' };

function caseOptions(rows: Schemas['CaseRow'][]) {
  return {
    devices: [...new Set(rows.map((c) => c.device))].sort(),
    families: [...new Set(rows.map((c) => c.family))].sort(),
    pics: [...new Set(rows.map((c) => c.pic).filter(Boolean))].sort(),
  };
}

function Detail({ target, v: whole, owners }: { owners?: FileOwners; target: ReportTarget; v: Schemas['SummaryView'] }) {
  const search = route.useSearch();
  const phased = !!target.group || search.phased;
  const eligible = useMemo(() => whole.files.filter((f) => (!phased || f.phase != null)
    && (!target.epic || f.epic === target.epic)), [whole.files, phased, target.epic]);
  const v = ofPhase({ ...whole, files: eligible }, search.phase);
  const ids = useMemo(() => phased && !search.phase ? new Set(eligible.map((f) => f.id)) : filesOfPhase(eligible, search.phase),
    [eligible, search.phase, phased]);
  const navigate = route.useNavigate();
  const review = v.statuses.filter((s) => s.review).map((s) => s.key);
  const counting = useMemo(() => v.scopes.filter((g) => !g.excluded).map((g) => g.key), [v.scopes]);
  const reach = search.reach ?? 'all';
  const broad = reach === 'out' || search.missing === 'data';
  const statuses = search.status ?? (broad ? [] : review);
  // A saved Detail link may refer to the other scope mode. Preserve intentional empty selections when managed.
  const staleScope = search.scope !== undefined && (!v.manage_scope
    || search.scope.some((key) => !v.scopes.some((g) => g.key === key)));
  const everyScope = useMemo(() => v.scopes.map((g) => g.key), [v.scopes]);
  const pickedScopes = staleScope ? undefined : search.scope;
  const scopes = pickedScopes ?? (broad ? everyScope : counting);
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
  const unavailable = search.file != null && !v.files.some((f) => f.id === search.file);
  const cases = useQuery({ ...casesQuery(target, asked, search.file), enabled: !unavailable });
  const set = (patch: Partial<typeof search>) => { setPage(0); void navigate({ search: (s) => ({ ...s, ...patch }) }); };
  const toggle = (list: string[], k: string) => (list.includes(k) ? list.filter((x) => x !== k) : [...list, k]);
  const files = useMemo(() => new Map(v.files.map((f) => [f.id, f.name])), [v.files]);
  const all = useMemo(() => (cases.data ?? []).filter((c) => ids == null || ids.has(c.file_id)), [cases.data, ids]);
  const options = useMemo(() => caseOptions(all), [all]);
  // A status can hide a valid selection. Only an unfiltered response can prove it is stale.
  const checkSelection = cases.isSuccess && asked.length > 0 && Boolean(
    (search.device && !options.devices.includes(search.device)) ||
    (search.family && !options.families.includes(search.family)) || (pic && !options.pics.includes(pic)));
  const full = useQuery({ ...casesQuery(target, [], search.file), enabled: checkSelection });
  const { devices, families, pics } = useMemo(() => {
    if (!checkSelection || !full.data) return options;
    return caseOptions(full.data.filter((c) => ids == null || ids.has(c.file_id)));
  }, [checkSelection, full.data, ids, options]);
  const verified = cases.isSuccess && (!checkSelection || (full.isSuccess && !full.isFetching));
  const device = verified && !devices.includes(search.device ?? '') ? undefined : search.device;
  const family = verified && !families.includes(search.family ?? '') ? undefined : search.family;
  const tester = verified && !pics.includes(pic) ? '' : pic;
  useEffect(() => {
    if (tester !== pic) setPic('');
    if (device !== search.device || family !== search.family) {
      void navigate({ replace: true, search: (s) => ({ ...s, device, family }) });
    }
  }, [tester, pic, device, family, search.device, search.family, navigate]);
  const needsReason = v.needs_reason;
  const matched = useMemo(() => filterCases(all, {
    reach, scopes, file: search.file, sheet: search.sheet, device, family, pic: tester, from: range.from, to: range.to, q,
  }), [all, reach, scopes, search.file, search.sheet, device, family, tester, range, q]);
  const owing = useMemo(() => matched.filter((c) => lacksReason(c, needsReason)), [matched, needsReason]);
  const lacking = useMemo(() => matched.filter((c) => c.missing_data), [matched]);
  const filtered = search.missing === 'reason' ? owing : search.missing === 'data' ? lacking : matched;
  const shown = useMemo(() => sortCases(filtered, (sort ?? BY_FILE).key, (sort ?? BY_FILE).dir, files), [filtered, sort, files]);
  // Missing data opens all statuses and groups by default. A narrower response cannot give its count.
  const dataKnown = (search.status !== undefined || !asked.length) && (pickedScopes !== undefined || scopes.length === everyScope.length);
  const showReasonCount = search.missing !== 'data' || search.status !== undefined || reach === 'out' || !review.length;
  const missingChip = (kind: 'reason' | 'data', label: string, count: number | undefined) =>
    <FilterChip label={count == null || !cases.isSuccess ? label : label + ' · ' + count} tone={kind === 'reason' ? 'danger' : 'warn'}
      pressed={search.missing === kind} onClick={() => set({ missing: search.missing === kind ? undefined : kind })} />;
  const sheets = search.sheet ? [search.sheet].flat() : [];
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const at = Math.min(page, pages - 1);
  const file = v.files.find((f) => f.id === search.file);
  const defaults = broad ? everyScope : counting;
  const filters: AppliedFilter[] = [];
  const changeFile = (file?: number) => set({ file, sheet: undefined });
  const changePic = (value: string) => { setPic(value); setPage(0); };
  const changeRange = (value: typeof range) => { setRange(value); setPage(0); };
  const clear = () => {
    setPic('');
    setRange({ from: '', to: '' });
    set({ scope: undefined, reach: undefined, file: undefined, device: undefined, family: undefined, sheet: undefined, phased: undefined });
  };
  if (v.manage_scope && (scopes.length !== defaults.length || scopes.some((key) => !defaults.includes(key)))) {
    const labels = v.scopes.filter((g) => scopes.includes(g.key)).map((g) => g.label);
    filters.push({ label: 'Scope: ' + (labels.join(', ') || 'None'), clear: () => set({ scope: undefined }) });
  }
  if (reach !== 'all') filters.push({ label: reach === 'out' ? 'Out scope' : 'In scope', clear: () => set({ reach: undefined }) });
  if (file) filters.push({ label: 'File: ' + fileLabel(file, target.group), title: file.name, clear: () => changeFile() });
  if (device) filters.push({ label: 'Device: ' + device, clear: () => set({ device: undefined }) });
  if (family) filters.push({ label: 'Device type: ' + family, clear: () => set({ family: undefined }) });
  if (tester) filters.push({ label: 'PIC: ' + tester, clear: () => changePic('') });
  if (range.from || range.to) filters.push({ label: dateLabel(range.from, range.to), clear: () => changeRange({ from: '', to: '' }) });
  if (sheets.length) filters.push({
    label: sheets.length > 1 ? sheets.length + ' sheets' : 'Sheet · ' + sheets[0], title: sheets.join(', '),
    name: 'Clear sheet filter for ' + sheets.join(', '), clear: () => set({ sheet: undefined }),
  });
  if (!target.group && search.phased) filters.push({
    label: 'Files with a Phase', name: 'Clear phased files filter', clear: () => set({ phased: undefined }),
  });
  const bar = (
    <ReportBar phases={whole.phases} filters={filters} clear={clear}
      onPhase={(phase) => set({ phase, file: undefined, sheet: undefined })}
      freshness={<Freshness files={v.files} ids={new Set(shown.map((r) => r.file_id))} />}>
      <div role="group" aria-label="Scope groups" className="tc-chips">
        <span className="tc-chips-l">Scope</span>
        {v.scopes.map((g) => <FilterChip key={g.key} label={g.excluded ? `${g.label} (not counted)` : g.label} disabled={!v.manage_scope} pressed={scopes.includes(g.key)} onClick={() => set({ scope: toggle(scopes, g.key) })} />)}
      </div>
      <Seg<Reach> outline label="Cases in scope" items={REACH} value={reach} onPick={(value) => set({ reach: value === 'all' ? undefined : value })} />
      <CaseFilters files={v.files} group={target.group} file={file?.id} devices={devices} families={families}
        device={device} family={family} pics={pics} pic={tester} {...range} onFile={changeFile}
        onDevice={(device, family) => set({ device, family })} onPic={changePic} onRange={changeRange} />
    </ReportBar>
  );
  if (unavailable) return <>{bar}<UnavailableFile clear={() => changeFile()} /></>;
  return (
    <>
      {bar}
      <section className="card" aria-label="Test cases" style={{ minWidth: 0 }}>
        <div className="tc-bar">
          <span className="title">{shown.length} case{shown.length === 1 ? '' : 's'}</span>
          <div className="tc-search">
            <TextField size="sm" iconBefore="search" aria-label="Search the cases" placeholder="No., note, ticket…" value={q}
              onChange={(t) => { setQ(t); setPage(0); }} style={{ width: 220, maxWidth: '100%' }} />
          </div>
          {cases.isFetching && <span className="eyebrow">Loading…</span>}
          <span className="spacer" />
          {pages > 1 && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <span className="eyebrow">{at * PAGE + 1}–{Math.min(shown.length, (at + 1) * PAGE)} of {shown.length}</span>
              <IconButton label="Previous" size="sm" icon="chevron-left" disabled={at === 0} onClick={() => setPage(at - 1)} />
              <IconButton label="Next" size="sm" icon="chevron-right" disabled={at >= pages - 1} onClick={() => setPage(at + 1)} />
            </span>
          )}
        </div>
        <div className="tc-bar tc-detail-chips">
          <div role="group" aria-label="Statuses" className="tc-chips">
            <span className="tc-chips-l">Status</span>
            <FilterChip label="All" pressed={!asked.length} onClick={() => set({ status: [] })} />
            {v.statuses.map((s) => <FilterChip key={s.key} label={s.label} tone={s.tone} pressed={asked.includes(s.key)} onClick={() => set({ status: toggle(asked, s.key) })} />)}
          </div>
          <div role="group" aria-label="Missing" className="tc-chips">
            {missingChip('reason', 'Missing reason', showReasonCount ? owing.length : undefined)}
            {missingChip('data', 'Missing data', dataKnown ? lacking.length : undefined)}
          </div>
        </div>
        {cases.isError ? <QueryError error={cases.error} /> : cases.isPending ? <Loading /> : (
          <CaseTable needsReason={needsReason} rows={shown.slice(at * PAGE, (at + 1) * PAGE)} files={files} owners={owners} statuses={v.statuses} manageScope={v.manage_scope}
            sort={sort} onSort={(x) => { setPage(0); setSort(x); }} empty="No case matches these filters." />
        )}
      </section>
    </>
  );
}
