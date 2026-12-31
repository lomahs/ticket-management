import { fileName } from '../model/file';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useMeta } from '../../../shared/api/queries';
import type { Schemas } from '../../../shared/api/types';
import { Icon, IconButton } from '../../../shared/ds';
import { BurndownChart } from '../../../shared/ui/BurndownChart';
import { Loading, QueryError } from '../../../shared/ui/states';
import { burndownQuery, type ReportTarget } from '../api';
import { toneOf } from '../model/tone';

/** Summary's burndown: cases left to test per day, of the phase and file Summary shows. Plan from the Create hours of the Detail plan, actual from the uploaded results. */
export function BurndownCard({ target, file, phase, files }: { target: ReportTarget; file?: number; phase?: string; files: Schemas['FileInfo'][] }) {
  const today = useMeta().data?.today;
  const q = useQuery(burndownQuery(target, file, phase));
  const point = q.data?.chart.days.find((d) => d.date === today);
  const todayGap = point?.actual_remaining != null ? variance(point.plan_remaining, point.actual_remaining) : null;
  const [how, setHow] = useState(false);
  const byId = new Map(files.map((f) => [f.id, f]));
  // Linked files with no Create plan stay out of Plan and Actual (2026-12-20): they are listed so the link gets fixed.
  const unplanned = (q.data?.chart.without_plan ?? []).map((id) => byId.get(id)).filter((f): f is Schemas['FileInfo'] => !!f);
  const names = unplanned.map((f, index) => (
    <span key={f.id}>{index > 0 && ', '}
      <span title={f.name}>{target.group && f.epic + ' · '}{fileName(f.name)}</span>{f.function && ' (' + f.function + ')'}
    </span>
  ));
  if (q.isSuccess && !q.data.chart.days.length) {
    return (
      <section aria-label="Burndown chart" className={names.length ? 'tc-warn' : 'muted'}>
        {names.length ? <>
          <Icon name="triangle-alert" size={14} />
          <span role="status">Plan the Create step in Detail plan for {names}.</span>
        </> : 'Link a file with in-scope cases to a planned function to see the burndown.'}
      </section>
    );
  }
  return (
    <section className="card" aria-label="Burndown chart" style={{ minWidth: 0 }}>
      <div className="tc-bar">
        <span className="title">Burndown</span>
        {todayGap && <span className="tc-chip" style={{ background: todayGap.tone.bg, color: todayGap.tone.fg }}>{todayGap.label}</span>}
        <IconButton icon="info" size="sm" label="How the lines are counted" aria-expanded={how} onClick={() => setHow((o) => !o)} />
        <span className="spacer" />
        <span className="tc-lines">
          <span><span className="tc-line-plan" />Plan</span>
          <span><span className="tc-line-actual" />Actual</span>
          <span><span className="tc-line-today" />Today</span>
        </span>
      </div>
      <div style={{ padding: '14px 16px 12px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        {how && (
          <p className="eyebrow" style={{ margin: 0, maxWidth: '80ch' }}>
            {todayGap && <strong style={{ display: 'block' }}>Plan {todayGap.planned} left · Actual {todayGap.remaining} left</strong>}
            Cases left to test from the day before the start. Plan: the cases of a function ÷ its Create Plan Estimation × the Create
            hours planned each day (Planning › Detail plan). Actual: the In Scope cases not yet worked, each counted on its test date.
            {unplanned.length > 0 && <> Plan the function’s Create step on the Detail plan or give its Create sub-task an estimate.</>}
          </p>
        )}
        {unplanned.length > 0 && (
          <div className="tc-warn" role="status">
            <Icon name="triangle-alert" size={14} />
            <span>No Create plan, not in the chart: {names}</span>
          </div>
        )}
        {q.isPending || !today ? <Loading /> : q.isError ? <QueryError error={q.error} />
          : <BurndownChart b={chartOf(q.data.chart, today)} today={today} unit="cases" height={220} empty="No linked function has cases or a Create plan yet." />}
      </div>
    </section>
  );
}

/** The testing burndown in the shape of the shared chart: cases stand in for hours. */
function chartOf(b: Schemas['Burndown'], today: string): Schemas['BurndownChart'] {
  const days = b.days;
  const ti = days.findLastIndex((d) => d.date <= today);
  return {
    estimate_h: b.total, start: days[1]?.date ?? days[0]?.date ?? null, end: days.at(-1)?.date ?? null,
    plan_remaining_h: ti >= 0 ? days[ti].plan_remaining : b.total,
    actual_remaining_h: [...days].reverse().find((d) => d.actual_remaining != null)?.actual_remaining ?? b.total,
    baseline_h: null, cancelled: null,
    days: days.map((d, k) => ({
      date: d.date, off: d.off, plan_remaining_h: d.plan_remaining, actual_remaining_h: d.actual_remaining, baseline_remaining_h: null, before_cancel_h: null,
      planned_h: k ? days[k - 1].plan_remaining - d.plan_remaining : 0,
      logged_h: k && d.actual_remaining != null && days[k - 1].actual_remaining != null ? (days[k - 1].actual_remaining ?? 0) - d.actual_remaining : 0,
    })),
  };
}

function variance(plan: number, actual: number) {
  const planned = Math.round(plan);
  const remaining = Math.round(actual);
  const gap = remaining - planned;
  const label = gap === 0 ? 'On plan' : `${Math.abs(gap)} ${Math.abs(gap) === 1 ? 'case' : 'cases'} ${gap > 0 ? 'behind' : 'ahead of'} plan`;
  return { label, planned, remaining, tone: toneOf(gap > 0 ? 'warn' : 'success') };
}
