import { Freshness, UnavailableFile } from './UploadInfo';
import { fileName } from '../model/file';
import { useQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { Fragment, useEffect, useState } from 'react';
import type { Schemas } from '../../../shared/api/types';
import { Button, DateRangeField, Icon, IconButton } from '../../../shared/ds';
import { D, dm, WDN, ymd } from '../../../shared/format/dates';
import { Legend } from '../../../shared/ui/bits';
import { Loading, QueryError } from '../../../shared/ui/states';
import { useMeta } from '../../../shared/api/queries';
import { dailyQuery, testingMetadataQuery, type ReportTarget } from '../api';
import { filesOfPhase } from '../model/summary';
import { pivot, roundedPlan, sortDaily, type DailyCounts, type DailyFilter, type DailyKey } from '../model/daily';
import type { SortBy } from '../model/sort';
import { functionLabel } from '../model/tone';
import { countColor, SortTh, PhasePicker } from './TableBits';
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
  if (daily.isPending || meta.isPending) return <Loading />;
  if (daily.isError) return <QueryError error={daily.error} />;
  if (meta.isError) return <QueryError error={meta.error} />;
  const set = (patch: Partial<DailyFilter>) => void navigate({ search: (s) => ({ ...s, ...patch }) });
  const plan = daily.data.plan.filter((c) => ids == null || ids.has(c.file_id));
  // Daily counts only files with a Phase, so a file with none is not offered.
  const files = meta.data.files.filter((x) => x.phase != null && (ids == null || ids.has(x.id)));
  if (f.file != null && !files.some((x) => x.id === f.file)) {
    return <UnavailableFile clear={() => set({ file: undefined })} />;
  }
  const p = pivot(rows, plan, { ...f, device, pic }, today, meta.data.statuses);
  const contributing = new Set(p.dates.flatMap((date) => date.files.map((x) => x.fileId)));
  return (
    <>
      <section className="card" aria-label="Filters" style={{ padding: '12px 16px', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <PhasePicker phases={meta.data.phases} value={f.phase} onChange={(p) => set({ phase: p, file: undefined })} />
        <select className="tc-select" aria-label="File" title={files.find((x) => x.id === f.file)?.name}
          value={f.file ?? ''} style={{ width: 200 }} onChange={(e) => set({ file: e.target.value ? Number(e.target.value) : undefined })}>
          <option value="">Every file</option>
          {files.map((x) => <option key={x.id} value={x.id}>{target.group ? x.epic + ' · ' : ''}{fileName(x.name)}</option>)}
        </select>
        <select className="tc-select" aria-label="Device" value={device ?? ''} style={{ width: 180 }} onChange={(e) => set({ device: e.target.value || undefined })}>
          <option value="">Every device</option>
          {devices.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
        <select className="tc-select" aria-label="PIC" value={pic ?? ''} style={{ width: 150 }} onChange={(e) => set({ pic: e.target.value || undefined })}>
          <option value="">Every PIC</option>
          {pics.map((x) => <option key={x} value={x}>{x}</option>)}
        </select>
        <DateRangeField size="sm" from={f.from ?? ''} to={f.to ?? ''} onChange={(r) => set({ from: r.from || undefined, to: r.to || undefined })} />
        <Freshness files={files} ids={contributing} group={target.group} />
        {(pic || device) && <span className="eyebrow tc-daily-row"><Icon name="info" size={12} />The plan is for each whole file, so it is hidden for one {pic ? 'PIC' : 'device'}.</span>}
      </section>
      {!p.days.length ? (
        <div className="card" style={{ padding: 20, color: 'var(--text-muted)' }}>No case was executed on a dated day{f.file || f.device || f.pic || f.from || f.to ? ' with these filters' : ' yet'}.</div>
      ) : (
        <>
          <Bars days={p.days} byDay={p.byDay} planByDay={p.planByDay} plan={p.plan} />
          <DailyTable owners={fileOwners(files, members)} p={p} files={meta.data.files} statuses={meta.data.statuses} />
        </>
      )}
    </>
  );
}

function Bars({ days, byDay, planByDay, plan }: { days: string[]; byDay: Record<string, number>; planByDay: Record<string, number>; plan: boolean }) {
  const top = Math.max(1, ...days.map((d) => Math.max(byDay[d] ?? 0, planByDay[d] ?? 0)));
  const sum = days.reduce((a, d) => a + (byDay[d] ?? 0), 0);
  const planned = days.reduce((a, d) => a + (planByDay[d] ?? 0), 0);
  return (
    <section className="card" aria-label="Executed per day" style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
        <span className="title">Executed per day</span>
        <span className="eyebrow">{sum} executed{plan && planned ? ` · ${planText(planned)} planned` : ''}</span>
        <span className="spacer" />
        <Legend items={[{ label: 'Executed (OK, NG, NG-OK)', bg: 'var(--st-wip)' }, ...(plan ? [{ label: 'Plan of the day', bg: 'var(--text-heading)' }] : [])]} />
      </div>
      <div role="img" aria-label={`Executed per day: ${sum} cases over ${days.length} days${plan && planned ? `, ${planText(planned)} planned` : ''}`} className="tc-bars">
        {days.map((d) => {
          const n = byDay[d] ?? 0;
          const pl = plan ? planByDay[d] : undefined;
          return (
            <div key={d} className="tc-bar-col" title={`${WDN[D(d).getUTCDay()]} ${dm(d)}: ${n} executed${pl ? `, plan ${planText(pl)}` : ''}`}>
              <div className="tc-bar-track">
                <div className="tc-bar-fill" style={{ height: `${(n / top) * 100}%` }} />
                {pl ? <div data-plan={pl} className="tc-bar-plan" style={{ bottom: `${(pl / top) * 100}%` }} /> : null}
              </div>
              <span className="tc-bar-n">{n || ''}</span>
              <span className="tc-bar-d">{dm(d)}</span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** Planned cases, to two decimals at most. */
const planText = (n: number) => String(roundedPlan(n));

/** Each day, then its files, then each device and PIC of a file, with the results by status, and the plan. */
function DailyTable({ owners, p, files, statuses }: { owners?: FileOwners; p: ReturnType<typeof pivot>; files: Schemas['FileInfo'][]; statuses: Schemas['Status'][] }) {
  const [sort, setSort] = useState<SortBy<DailyKey> | null>(null); // null: the normal order, newest day first
  const [closedDays, setClosedDays] = useState<string[]>([]);
  const [closedFiles, setClosedFiles] = useState<string[]>([]);
  const byId = new Map(files.map((f) => [f.id, f]));
  const nameOf = (id: number) => fileName(byId.get(id)?.name ?? `File ${id}`);
  // A status left out of the total (Out Of Scope, Other) gets a column only when some row has it.
  const cols = statuses.filter((s) => !s.excluded || (p.totals.counts[s.key] ?? 0) > 0);
  const dates = sortDaily(p.dates, sort ?? NEWEST_FIRST, nameOf);
  const figures = (x: DailyCounts & { plan?: number }, withPlan: boolean) => {
    return (
      <>
        <td className="num mono" style={{ fontWeight: 700 }}>{x.total}</td>
        {cols.map((s) => {
          const n = x.counts[s.key] ?? 0;
          return <td key={s.key} className="num mono" style={{ color: countColor(s, n) }}>{n}</td>;
        })}
        <td className="num mono">{x.executed}</td>
        <td className="num mono">{withPlan ? (x.plan != null ? planText(x.plan) : <span className="muted">—</span>) : ''}</td>
      </>
    );
  };
  const th = (k: DailyKey, label: string, num = false, color?: string) => <SortTh key={k} k={k} label={label} sort={sort} onSort={setSort} num={num} color={color} />;
  return (
    <section className="card" aria-label="Daily results" style={{ minWidth: 0 }}>
      <div className="tc-bar">
        <span className="title">By day</span>
        <span className="eyebrow">{p.dates.length} day{p.dates.length === 1 ? '' : 's'}</span>
        <span className="spacer" />
        <Button size="sm" appearance="subtle" onClick={() => { setClosedDays([]); setClosedFiles([]); }}>Expand all</Button>
        <Button size="sm" appearance="subtle" onClick={() => setClosedDays(p.dates.map((d) => d.date))}>Collapse all</Button>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table className="tc-table">
          <thead>
            <tr>
              {th('date', 'Date')}{owners && <th>Anken</th>}{th('file', 'File')}{th('device', 'Device')}{th('pic', 'PIC')}
              {th('total', 'Total', true)}
              {cols.map((s) => th(`s:${s.key}`, s.label, true, countColor(s, 1)))}
              {th('executed', 'Executed', true)}{th('plan', 'Plan', true)}
              <th className="num">PICs</th>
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
                        <IconButton icon={dayOpen ? 'chevron-down' : 'chevron-right'} size="sm" label={`${dayOpen ? 'Hide' : 'Show'} the files of ${ymd(d.date)}`}
                          aria-expanded={dayOpen} onClick={() => setClosedDays((c) => (dayOpen ? [...c, d.date] : c.filter((x) => x !== d.date)))} />
                        <span className="mono">{ymd(d.date)}</span><span className="muted">{WDN[D(d.date).getUTCDay()]}</span>
                      </span>
                    </td>
                    {figures(d, p.plan)}
                    <td className="num mono">{d.pics || ''}</td>
                  </tr>
                  {dayOpen && d.files.map((x) => {
                    const key = `${d.date}|${x.fileId}`;
                    const fileOpen = !closedFiles.includes(key);
                    const f = byId.get(x.fileId);
                    const name = nameOf(x.fileId);
                    return (
                      <Fragment key={key}>
                        <tr className="tc-group">
                          <td />
                          {owners && <AnkenCell owner={owners.get(x.fileId)} />}
                          <td colSpan={3}>
                            <span className="tc-daily-row" style={{ minWidth: 280 }}>
                              {x.rows.length > 0 ? (
                                <IconButton icon={fileOpen ? 'chevron-down' : 'chevron-right'} size="sm" label={`${fileOpen ? 'Hide' : 'Show'} the devices of ${name} on ${ymd(d.date)}`}
                                  aria-expanded={fileOpen} onClick={() => setClosedFiles((c) => (fileOpen ? [...c, key] : c.filter((y) => y !== key)))} />
                              ) : <span aria-hidden="true" className="tc-disclosure-slot" />}
                              <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                                <span className="heading" title={f?.name} style={{ fontWeight: 600 }}>{name}</span>
                                <span className="eyebrow">{f?.task && f.function ? functionLabel(f.task, f.function) : 'Not linked to a function'}</span>
                              </span>
                            </span>
                          </td>
                          {figures(x, p.plan)}
                          <td />
                        </tr>
                        {fileOpen && x.rows.map((r) => (
                          <tr key={`${r.device}|${r.pic}`} className="tc-sub">
                            <td />{owners && <td />}<td />
                            <td>{r.device}</td>
                            <td>{r.pic || <span className="muted">—</span>}</td>
                            {figures(r, false)}
                            <td />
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
              {figures(p.totals, p.plan)}
              <td className="num mono">{p.totals.pics || ''}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}
