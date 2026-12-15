import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useMeta } from '../../../shared/api/queries';
import type { Schemas } from '../../../shared/api/types';
import { IconButton } from '../../../shared/ds';
import { BurndownChart } from '../../../shared/ui/BurndownChart';
import { Loading, QueryError } from '../../../shared/ui/states';
import { burndownQuery } from '../api';

/** Summary's burndown: cases left to test per day, of the phase and file Summary shows. Plan from the Create hours of the Detail plan, actual from the uploaded results. */
export function BurndownCard({ epic, file, phase }: { epic: string; file?: number; phase?: string }) {
  const today = useMeta().data?.today;
  const q = useQuery({ ...burndownQuery(epic, file, phase), placeholderData: keepPreviousData });
  const [how, setHow] = useState(false);
  return (
    <section className="card" aria-label="Burndown chart" style={{ minWidth: 0 }}>
      <div className="tc-bar">
        <span className="title">Burndown</span>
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
            Cases left to test from the day before the start. Plan: the cases of a function ÷ its Create Plan Estimation × the Create
            hours planned each day (Planning › Detail plan). Actual: the In Scope cases not yet worked, each counted on its test date.
          </p>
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
    baseline_h: null,
    days: days.map((d, k) => ({
      date: d.date, off: d.off, plan_remaining_h: d.plan_remaining, actual_remaining_h: d.actual_remaining, baseline_remaining_h: null,
      planned_h: k ? days[k - 1].plan_remaining - d.plan_remaining : 0,
      logged_h: k && d.actual_remaining != null && days[k - 1].actual_remaining != null ? (days[k - 1].actual_remaining ?? 0) - d.actual_remaining : 0,
    })),
  };
}
