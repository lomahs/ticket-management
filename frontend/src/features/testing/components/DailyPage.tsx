import { Freshness, UnavailableFile } from './UploadInfo';
import { fileName } from '../model/file';
import { useQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { Fragment, useEffect, useState } from 'react';
import type { Schemas } from '../../../shared/api/types';
import { errorMessage } from '../../../shared/api/errors';
import { copyText, excelText } from '../../../shared/clipboard';
import { Button, IconButton } from '../../../shared/ds';
import { D, dm, WDN, ymd } from '../../../shared/format/dates';
import { CaseFilters, dateLabel, fileLabel, ReportBar, type AppliedFilter } from './ReportBar';
import { Loading, QueryError } from '../../../shared/ui/states';
import { useToast } from '../../../shared/state/toast';
import { useMeta } from '../../../shared/api/queries';
import { dailyQuery, testingMetadataQuery, type ReportTarget } from '../api';
import { filesOfPhase } from '../model/summary';
import { copyRows, pivot, roundedPlan, sortDaily, type DailyCounts, type DailyFilter, type DailyKey } from '../model/daily';
import type { SortBy } from '../model/sort';
import { countColor, SortTh } from './TableBits';
import { TestingHead, WithReport, AnkenCell, fileOwners, type FileOwners } from './TestingTabs';

/** Daily's normal order: the days newest first. */
const NEWEST_FIRST: SortBy<DailyKey> = { key: 'date', dir: 'desc' };

const route = getRouteApi('/app/testing/daily');

/** Cases executed (OK, NG, NG-OK) per day: a bar per day against the plan, then each day by file, device and PIC. */
export function DailyPage() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%', minWidth: 0 }}>
      <TestingHead at="/testing/daily" title="Daily" />
      <WithReport>{(target, members) => <Daily target={target} members={members} />}</WithReport>
    </div>
  );
}

function Daily({ target, members }: { target: ReportTarget; members: Schemas['ReportGroupMember'][] }) {
  const [sort, setSort] = useState<SortBy<DailyKey> | null>(null); // null: the normal order, newest day first
  const f = route.useSearch();
  const navigate = route.useNavigate();
  const daily = useQuery(dailyQuery(target));
  const meta = useQuery(testingMetadataQuery(target));
  const today = useMeta().data?.today;
  const ids = filesOfPhase(meta.data?.files ?? [], f.phase, target.epic);
  const rows = (daily.data?.rows ?? []).filter((r) => ids == null || ids.has(r.file_id));
  const devices = [...new Set(rows.map((r) => r.device))].sort();
  const pics = [...new Set(rows.map((r) => r.pic).filter(Boolean))].sort();
  const ready = daily.isSuccess && meta.isSuccess;
  const device = f.device && devices.includes(f.device) ? f.device : undefined;
  const pic = f.pic && pics.includes(f.pic) ? f.pic : undefined;
  useEffect(() => {
    if (ready && (device !== f.device || pic !== f.pic)) {
      void navigate({ replace: true, search: (s) => ({ ...s, device, pic }) });
    }
  }, [ready, device, pic, f.device, f.pic, navigate]);
  if (daily.isPending || meta.isPending) return <><ReportBar phases={meta.data?.phases} /><Loading /></>;
  if (daily.isError) return <><ReportBar phases={meta.data?.phases} /><QueryError error={daily.error} /></>;
  if (meta.isError) return <><ReportBar phases={meta.data?.phases} /><QueryError error={meta.error} /></>;
  const set = (patch: Partial<DailyFilter>) => void navigate({ search: (s) => ({ ...s, ...patch }) });
  const plan = daily.data.plan.filter((c) => ids == null || ids.has(c.file_id));
  // Daily counts only files with a Phase, so a file with none is not offered.
  const files = meta.data.files.filter((x) => x.phase != null && (ids == null || ids.has(x.id)));
  const file = files.find((x) => x.id === f.file);
  const filters: AppliedFilter[] = [];
  if (file) filters.push({ label: 'File: ' + fileLabel(file, target.group), title: file.name, clear: () => set({ file: undefined }) });
  if (device) filters.push({ label: 'Device: ' + device, clear: () => set({ device: undefined }) });
  if (pic) filters.push({ label: 'PIC: ' + pic, clear: () => set({ pic: undefined }) });
  if (f.from || f.to) filters.push({ label: dateLabel(f.from, f.to), clear: () => set({ from: undefined, to: undefined }) });
  const p = pivot(rows, plan, { ...f, device, pic }, today, meta.data.statuses);
  const contributing = new Set(p.dates.flatMap((date) => date.files.map((x) => x.fileId)));
  return (
    <>
      <ReportBar phases={meta.data.phases} filters={filters}
        clear={() => set({ file: undefined, device: undefined, pic: undefined, from: undefined, to: undefined })}
        freshness={<Freshness files={files} ids={contributing} />}>
        <CaseFilters files={files} group={target.group} file={file?.id} devices={devices} device={device} pics={pics} pic={pic}
          from={f.from} to={f.to} onFile={(file) => set({ file })} onDevice={(device) => set({ device })}
          onPic={(value) => set({ pic: value || undefined })} onRange={({ from, to }) => set({ from: from || undefined, to: to || undefined })} />
      </ReportBar>
      {f.file != null && !file ? <UnavailableFile clear={() => set({ file: undefined })} /> : !p.days.length ? (
        <div className="card" style={{ padding: 20, color: 'var(--text-muted)' }}>No case was executed on a dated day{f.file || f.device || f.pic || f.from || f.to ? ' with these filters' : ' yet'}.</div>
      ) : (
        <>
          <Bars days={p.days} byDay={p.byDay} planByDay={p.planByDay} hiddenFor={pic ? 'PIC' : device ? 'device' : undefined} />
          <DailyTable key={JSON.stringify([device, pic])} expanded={!!(device || pic)} sort={sort} setSort={setSort}
            owners={fileOwners(files, members)} p={p} files={meta.data.files} statuses={meta.data.statuses} />
        </>
      )}
    </>
  );
}

function Bars({ days, byDay, planByDay, hiddenFor }: { days: string[]; byDay: Record<string, number>; planByDay: Record<string, number>; hiddenFor?: 'PIC' | 'device' }) {
  const plan = !hiddenFor;
  const top = Math.max(1, ...days.map((d) => Math.max(byDay[d] ?? 0, planByDay[d] ?? 0)));
  const sum = days.reduce((a, d) => a + (byDay[d] ?? 0), 0);
  const planned = days.reduce((a, d) => a + (planByDay[d] ?? 0), 0);
  return (
    <section className="card" aria-label="Executed per day" style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
        <span className="title">Executed per day</span>
        <span className="eyebrow">{sum} executed{plan && planned ? ` · ${planText(planned)} planned` : ''}</span>
        <span className="spacer" />
        <span className="tc-lines">
          <span><span className="tc-line-executed" />Executed (OK, NG, NG-OK)</span>
          {hiddenFor ? <span>Plan hidden for one {hiddenFor}</span> : <span><span className="tc-line-plan" />Plan of the day</span>}
        </span>
      </div>
      <ul aria-label={`Executed per day: ${sum} cases over ${days.length} days${plan && planned ? `, ${planText(planned)} planned` : ''}`} className="tc-bars">
        {days.map((d) => {
          const n = byDay[d] ?? 0;
          const pl = plan ? planByDay[d] : undefined;
          const label = `${WDN[D(d).getUTCDay()]} ${ymd(d)}: ${n} executed${pl ? `, plan ${planText(pl)}` : ''}`;
          return (
            <li key={d} className="tc-bar-col" aria-label={label} title={label}>
              <div className="tc-bar-track">
                <div className="tc-bar-fill" style={{ height: `${(n / top) * 100}%` }} />
                {pl ? <div data-plan={pl} className="tc-bar-plan" style={{ bottom: `${(pl / top) * 100}%` }} /> : null}
              </div>
              <span className="tc-bar-n">{n || ''}</span>
              <span className="tc-bar-d">{dm(d)}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Planned cases, to two decimals at most. */
const planText = (n: number) => String(roundedPlan(n));

/** Each day, then its files, then each device and PIC of a file. Plans stay in the chart. */
function DailyTable({ owners, p, files, statuses, expanded, sort, setSort }: {
  expanded: boolean; owners?: FileOwners; p: ReturnType<typeof pivot>; files: Schemas['FileInfo'][]; statuses: Schemas['Status'][];
  sort: SortBy<DailyKey> | null; setSort: (sort: SortBy<DailyKey> | null) => void;
}) {
  const toast = useToast();
  const [closedDays, setClosedDays] = useState<string[]>([]);
  const [allOpen, setAllOpen] = useState(expanded);
  const [exceptions, setExceptions] = useState<string[]>([]);
  const isOpen = (key: string) => allOpen !== exceptions.includes(key);
  const byId = new Map(files.map((f) => [f.id, f]));
  const nameOf = (id: number) => fileName(byId.get(id)?.name ?? `File ${id}`);
  // A status left out of the total (Out Of Scope, Other) and NYS get a column only when some row has it.
  const cols = statuses.filter((s) => !(s.excluded || s.empty) || (p.totals.counts[s.key] ?? 0) > 0);
  const visible = p.dates.map((day) => ({
    ...day, files: day.files.filter((file) => Object.values(file.counts).some((n) => n > 0)),
  })).filter((day) => day.files.length);
  const dates = sortDaily(visible, sort ?? NEWEST_FIRST, nameOf);
  if (!dates.length) return <section className="card empty-row" aria-label="Daily results">No case was executed on these days.</section>;
  const expand = dates.some((day) => closedDays.includes(day.date) || day.files.some((file) => !isOpen(`${day.date}|${file.fileId}`)));
  const toggleAll = () => {
    setClosedDays(expand ? [] : dates.map((day) => day.date));
    setAllOpen(expand);
    setExceptions([]);
  };
  const copied = copyRows(dates, statuses, nameOf);
  const copy = () => {
    const n = copied.length - 1;
    copyText(excelText(copied)).then(() => toast(`Copied ${n} row${n === 1 ? '' : 's'}. Paste into Excel.`, 'success'),
      (e: unknown) => toast(errorMessage(e), true));
  };
  const figures = (x: DailyCounts) => {
    return (
      <>
        <td className="num mono tc-total">{x.total}</td>
        {cols.map((s) => {
          const n = x.counts[s.key] ?? 0;
          return <td key={s.key} className="num mono" style={{ color: countColor(s, n) }}>{n}</td>;
        })}
      </>
    );
  };
  const th = (k: DailyKey, label: string, num = false) => <SortTh key={k} k={k} label={label} sort={sort} onSort={setSort} num={num} />;
  return (
    <section className="card" aria-label="Daily results" style={{ minWidth: 0 }}>
      <div className="tc-bar">
        <span className="title">By day</span>
        <span className="eyebrow">{dates.length} day{dates.length === 1 ? '' : 's'}</span>
        <span className="spacer" />
        <Button appearance="subtle" size="sm" iconBefore="copy" disabled={copied.length === 1} onClick={copy}
          title="Copy a row per day, file and PIC, to paste into Excel">Copy</Button>
        <IconButton size="sm" icon={expand ? 'chevrons-up-down' : 'chevrons-down-up'}
          label={expand ? 'Expand all' : 'Collapse all'} onClick={toggleAll} />
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table className="tc-table tc-daily">
          <thead>
            <tr>
              {th('date', 'Date')}{owners && <th>Anken</th>}{th('file', 'File')}{th('device', 'Device')}{th('pic', 'PIC')}
              {th('total', 'Total', true)}
              {cols.map((s) => th(`s:${s.key}`, s.label, true))}
            </tr>
          </thead>
          <tbody>
            {dates.map((d) => {
              const dayOpen = !closedDays.includes(d.date);
              return (
                <Fragment key={d.date}>
                  <tr className="tc-day">
                    <td colSpan={owners ? 5 : 4}>
                      <span className="tc-daily-row">
                        <IconButton icon={dayOpen ? 'chevron-down' : 'chevron-right'} size="sm" className="tc-disclose" label={`${dayOpen ? 'Hide' : 'Show'} the files of ${ymd(d.date)}`}
                          aria-expanded={dayOpen} onClick={() => setClosedDays((c) => (dayOpen ? [...c, d.date] : c.filter((x) => x !== d.date)))} />
                        <span className="mono">{ymd(d.date)}</span><span className="muted">{WDN[D(d.date).getUTCDay()]}</span>
                      </span>
                    </td>
                    {figures(d)}
                  </tr>
                  {dayOpen && d.files.map((x) => {
                    const key = `${d.date}|${x.fileId}`;
                    const fileOpen = isOpen(key);
                    const f = byId.get(x.fileId);
                    const name = nameOf(x.fileId);
                    return (
                      <Fragment key={key}>
                        <tr>
                          <td />
                          {owners && <AnkenCell owner={owners.get(x.fileId)} />}
                          <td colSpan={3}>
                            <span className="tc-daily-row" style={{ minWidth: 280 }}>
                              <IconButton icon={fileOpen ? 'chevron-down' : 'chevron-right'} size="sm" className="tc-disclose"
                                label={`${fileOpen ? 'Hide' : 'Show'} the devices of ${name} on ${ymd(d.date)}`}
                                aria-expanded={fileOpen} onClick={() => setExceptions((c) => c.includes(key) ? c.filter((y) => y !== key) : [...c, key])} />
                              <span title={f?.name}>{name}</span>
                            </span>
                          </td>
                          {figures(x)}
                        </tr>
                        {fileOpen && x.rows.map((r) => (
                          <tr key={`${r.device}|${r.pic}`}>
                            <td />{owners && <td />}<td />
                            <td>{r.device}</td>
                            <td>{r.pic || <span className="muted">—</span>}</td>
                            {figures(r)}
                          </tr>
                        ))}
                      </Fragment>
                    );
                  })}
                </Fragment>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={owners ? 5 : 4}>Total</td>
              {figures(p.totals)}
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}
