import { useQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { Fragment, useState } from 'react';
import type { Schemas } from '../../../shared/api/types';
import { DateRangeField, Icon, IconButton } from '../../../shared/ds';
import { D, dm, WDN } from '../../../shared/format/dates';
import { Legend } from '../../../shared/ui/bits';
import { Loading, QueryError } from '../../../shared/ui/states';
import { dailyQuery, summaryQuery } from '../api';
import { pivot, type DailyFilter } from '../model/daily';
import { functionLabel } from '../model/tone';
import { TestingHead, WithAnken } from './TestingTabs';

const route = getRouteApi('/app/testing/daily');

/** Cases executed (OK, NG, NG-OK) per day: a bar per day against the plan, then each file and device day by day. */
export function DailyPage() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%', minWidth: 0 }}>
      <TestingHead at="/testing/daily" title="Daily" />
      <WithAnken>{(epic) => <Daily epic={epic} />}</WithAnken>
    </div>
  );
}

function Daily({ epic }: { epic: string }) {
  const f = route.useSearch();
  const navigate = route.useNavigate();
  const daily = useQuery(dailyQuery(epic));
  const meta = useQuery(summaryQuery(epic));
  if (daily.isPending || meta.isPending) return <Loading />;
  if (daily.isError) return <QueryError error={daily.error} />;
  if (meta.isError) return <QueryError error={meta.error} />;
  const set = (patch: Partial<DailyFilter>) => void navigate({ search: (s) => ({ ...s, ...patch }) });
  const rows = daily.data.rows;
  const devices = [...new Set(rows.map((r) => r.device))].sort();
  const pics = [...new Set(rows.map((r) => r.pic).filter(Boolean))].sort();
  const p = pivot(rows, daily.data.plan, f);
  return (
    <>
      <section className="card" aria-label="Filters" style={{ padding: '12px 16px', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <select className="tc-select" aria-label="File" value={f.file ?? ''} style={{ width: 200 }} onChange={(e) => set({ file: e.target.value ? Number(e.target.value) : undefined })}>
          <option value="">Every file</option>
          {meta.data.files.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
        <select className="tc-select" aria-label="Device" value={f.device ?? ''} style={{ width: 180 }} onChange={(e) => set({ device: e.target.value || undefined })}>
          <option value="">Every device</option>
          {devices.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
        <select className="tc-select" aria-label="PIC" value={f.pic ?? ''} style={{ width: 150 }} onChange={(e) => set({ pic: e.target.value || undefined })}>
          <option value="">Every PIC</option>
          {pics.map((x) => <option key={x} value={x}>{x}</option>)}
        </select>
        <DateRangeField size="sm" from={f.from ?? ''} to={f.to ?? ''} onChange={(r) => set({ from: r.from || undefined, to: r.to || undefined })} />
        {(f.pic || f.device) && <span className="eyebrow" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Icon name="info" size={12} />The plan is for each whole file, so it is hidden for one {f.pic ? 'PIC' : 'device'}.</span>}
      </section>
      {!p.days.length ? (
        <div className="card" style={{ padding: 20, color: 'var(--text-muted)' }}>No case was executed on a dated day{f.file || f.device || f.pic || f.from || f.to ? ' with these filters' : ' yet'}.</div>
      ) : (
        <>
          <Bars days={p.days} byDay={p.byDay} planByDay={p.planByDay} plan={p.plan} />
          <Ledger p={p} files={meta.data.files} />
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
        <span className="eyebrow">{sum} executed{plan && planned ? ` · ${Math.round(planned)} planned` : ''}</span>
        <span className="spacer" />
        <Legend items={[{ label: 'Executed (OK, NG, NG-OK)', bg: 'var(--st-wip)' }, ...(plan ? [{ label: 'Plan of the day', bg: 'var(--text-heading)' }] : [])]} />
      </div>
      <div role="img" aria-label={`Executed per day: ${sum} cases over ${days.length} days${plan && planned ? `, ${Math.round(planned)} planned` : ''}`} className="tc-bars">
        {days.map((d) => {
          const n = byDay[d] ?? 0;
          const pl = plan ? planByDay[d] : undefined;
          return (
            <div key={d} className="tc-bar-col" title={`${WDN[D(d).getUTCDay()]} ${dm(d)}: ${n} executed${pl ? `, plan ${pl}` : ''}`}>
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

function Ledger({ p, files }: { p: ReturnType<typeof pivot>; files: Schemas['FileInfo'][] }) {
  const [closed, setClosed] = useState<number[]>([]);
  const byId = new Map(files.map((f) => [f.id, f]));
  const cell = (n: number | undefined, planned?: number) => {
    const shown = planned ? `${n ?? 0} / ${Math.round(planned * 100) / 100}` : n ? String(n) : '';
    const behind = planned != null && (n ?? 0) < planned;
    return <td className="num mono" style={behind ? { color: 'var(--hl-amber-fg)' } : undefined}>{shown}</td>;
  };
  return (
    <section className="card" aria-label="Daily ledger" style={{ minWidth: 0 }}>
      <div className="tc-bar">
        <span className="title">Files by day</span>
        <span className="eyebrow">{p.plan ? 'Executed / planned cases; amber: fewer than planned' : 'Executed cases'}</span>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table className="tc-table tc-ledger">
          <thead>
            <tr>
              <th className="tc-sticky">File · device</th>
              {p.days.map((d) => <th key={d} className="num"><span className="muted">{WDN[D(d).getUTCDay()]}</span> {dm(d)}</th>)}
              <th className="num">Total</th>
            </tr>
          </thead>
          <tbody>
            {p.groups.map((g) => {
              const f = byId.get(g.fileId);
              const name = f?.name ?? `File ${g.fileId}`;
              const open = !closed.includes(g.fileId);
              return (
                <Fragment key={g.fileId}>
                  <tr className="tc-group">
                    <td className="tc-sticky">
                      <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <IconButton icon={open ? 'chevron-down' : 'chevron-right'} size="sm" label={`${open ? 'Hide' : 'Show'} the devices of ${name}`} aria-expanded={open}
                          onClick={() => setClosed((c) => (open ? [...c, g.fileId] : c.filter((x) => x !== g.fileId)))} />
                        <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                          <span className="heading" style={{ fontWeight: 600 }}>{name}</span>
                          <span className="eyebrow">{f?.task && f.function ? functionLabel(f.task, f.function) : 'Not linked to a function'}</span>
                        </span>
                      </span>
                    </td>
                    {p.days.map((d) => <Fragment key={d}>{cell(g.byDay[d], p.plan ? g.plan[d] : undefined)}</Fragment>)}
                    <td className="num mono" style={{ fontWeight: 700 }}>{g.total}</td>
                  </tr>
                  {open && g.devices.map((dv) => (
                    <tr key={dv.device} className="tc-sub">
                      <td className="tc-sticky"><span className="muted" style={{ paddingLeft: 38 }}>{dv.device}</span></td>
                      {p.days.map((d) => <Fragment key={d}>{cell(dv.byDay[d])}</Fragment>)}
                      <td className="num mono">{dv.total}</td>
                    </tr>
                  ))}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
