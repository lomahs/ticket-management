import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { useMeta } from '../../../shared/api/queries';
import type { Schemas } from '../../../shared/api/types';
import { Icon } from '../../../shared/ds';
import { D, dm, WDN } from '../../../shared/format/dates';
import { BurndownChart } from '../../../shared/ui/BurndownChart';
import { Loading, QueryError } from '../../../shared/ui/states';
import { burndownQuery, functionsQuery, summaryQuery } from '../api';
import { PhasePicker } from './TableBits';
import { functionLabel } from '../model/tone';
import { TestingHead, WithAnken } from './TestingTabs';

const route = getRouteApi('/app/testing/burndown');
const n2 = (n: number) => String(Math.round(n * 100) / 100);

/** Cases left to test per day: the plan from the Create hours of the Detail plan, the actual from the uploaded results. */
export function BurndownPage() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%', minWidth: 0 }}>
      <TestingHead at="/testing/burndown" title="Burndown" />
      <WithAnken>{(epic) => <Burndown epic={epic} />}</WithAnken>
    </div>
  );
}

function Burndown({ epic }: { epic: string }) {
  const { file, phase } = route.useSearch();
  const navigate = route.useNavigate();
  const today = useMeta().data?.today;
  const fns = useQuery(functionsQuery(epic));
  const meta = useQuery(summaryQuery(epic));
  const q = useQuery({ ...burndownQuery(epic, file, phase), placeholderData: keepPreviousData });
  const linked = (fns.data ?? []).filter((f) => f.file_id != null && (!phase || f.phase === phase));
  return (
    <>
      <section className="card" aria-label="Filters" style={{ padding: '12px 16px', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <PhasePicker phases={meta.data?.phases ?? []} value={phase} onChange={(p) => void navigate({ search: (s) => ({ ...s, phase: p, file: undefined }) })} />
        <select className="tc-select" aria-label="Function" value={file ?? ''} style={{ width: 340 }}
          onChange={(e) => void navigate({ search: (s) => ({ ...s, file: e.target.value ? Number(e.target.value) : undefined }) })}>
          <option value="">Every linked function</option>
          {linked.map((f) => <option key={f.file_id} value={f.file_id ?? ''}>{functionLabel(f.task, f.function)}</option>)}
        </select>
        <span className="eyebrow">Only test case files linked to a function are on the burndown.</span>
      </section>
      {q.isPending || !today ? <Loading /> : q.isError ? <QueryError error={q.error} /> : <View b={q.data.chart} today={today} />}
    </>
  );
}

function View({ b, today }: { b: Schemas['Burndown']; today: string }) {
  const days = b.days;
  const ti = days.findLastIndex((d) => d.date <= today);
  const lastActual = [...days].reverse().find((d) => d.actual_remaining != null)?.actual_remaining ?? b.total;
  const planToday = ti >= 0 ? days[ti].plan_remaining : b.total;
  const gap = lastActual - planToday;
  const chart: Schemas['BurndownChart'] = {
    estimate_h: b.total, start: days[1]?.date ?? days[0]?.date ?? null, end: days.at(-1)?.date ?? null,
    plan_remaining_h: planToday, actual_remaining_h: lastActual, baseline_h: null,
    days: days.map((d, k) => ({
      date: d.date, off: d.off, plan_remaining_h: d.plan_remaining, actual_remaining_h: d.actual_remaining, baseline_remaining_h: null,
      planned_h: k ? days[k - 1].plan_remaining - d.plan_remaining : 0,
      logged_h: k && d.actual_remaining != null && days[k - 1].actual_remaining != null ? (days[k - 1].actual_remaining ?? 0) - d.actual_remaining : 0,
    })),
  };
  const kpi = (label: string, value: string, sub?: string, fg?: string) => (
    <div key={label} className="tc-kpi">
      <span className="tc-kpi-v" style={fg ? { color: fg } : undefined}>{value}</span>
      <span className="tc-kpi-l">{label}</span>
      {sub && <span className="eyebrow">{sub}</span>}
    </div>
  );
  return (
    <>
      {b.without_plan.length > 0 && (
        <div role="note" className="card" style={{ padding: '10px 14px', display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13 }}>
          <Icon name="triangle-alert" size={14} color="var(--hl-amber-fg)" style={{ marginTop: 2, flex: 'none' }} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span className="heading" style={{ fontWeight: 600 }}>Linked without a Create plan: left out of the burndown until their Create step has a Plan Estimation and planned days</span>
            <span style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {b.without_plan.map((w) => {
                const [t, fn] = w.split(' › ');
                return <span key={w} className="tc-chip" style={{ background: 'var(--hl-amber)', color: 'var(--hl-amber-fg)' }}>{fn ? functionLabel(t, fn) : w}</span>;
              })}
            </span>
          </div>
        </div>
      )}
      <div role="group" aria-label="Totals" className="tc-kpis">
        {kpi('In scope', String(b.total), 'cases of the planned functions')}
        {kpi('Worked', n2(b.total - lastActual), 'left the remaining pile')}
        {kpi('Remaining', n2(lastActual), 'not yet tested or pending')}
        {kpi('Plan remaining', n2(planToday), `by plan, end of ${dm(today)}`)}
        {kpi('Gap vs plan', (gap > 0 ? '+' : '') + n2(gap), gap > 0 ? 'cases behind plan' : gap < 0 ? 'cases ahead of plan' : 'on plan',
          gap > 0.005 ? 'var(--hl-red-fg)' : gap < -0.005 ? 'var(--tn-res)' : undefined)}
      </div>
      <section className="card" aria-label="Burndown chart" style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="eyebrow">
          Cases left to test from the day before the start. Plan: the cases of a function ÷ its Create Plan Estimation × the Create hours
          planned each day (Planning › Detail plan). Actual: the In Scope cases not yet worked, each counted on its test date.
        </div>
        <BurndownChart b={chart} today={today} unit="cases" empty="No linked function has cases or a Create plan yet." />
      </section>
      <section className="card" aria-label="Day by day" style={{ minWidth: 0 }}>
        <div className="tc-bar"><span className="title">Day by day</span></div>
        <div style={{ overflowX: 'auto' }}>
          <table className="tc-table">
            <thead><tr><th>Day</th><th className="num">Planned</th><th className="num">Worked</th><th className="num">Plan remaining</th><th className="num">Actual remaining</th></tr></thead>
            <tbody>
              {chart.days.map((d, k) => (
                <tr key={d.date} style={d.off ? { color: 'var(--text-muted)' } : undefined}>
                  <td className="mono">{WDN[D(d.date).getUTCDay()]} {dm(d.date)}{k === 0 ? <span className="muted"> · start</span> : ''}</td>
                  <td className="num mono">{d.planned_h ? n2(d.planned_h) : ''}</td>
                  <td className="num mono">{d.logged_h ? n2(d.logged_h) : ''}</td>
                  <td className="num mono">{n2(d.plan_remaining_h)}</td>
                  <td className="num mono">{d.actual_remaining_h == null ? '—' : n2(d.actual_remaining_h)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
