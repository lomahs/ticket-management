import { Icon } from '../../../shared/ds';
import { dm, f2, hrs } from '../../../shared/format/dates';
import { AllocationMatrix } from './AllocationMatrix';
import type { DetailPlanView } from './api';

type OverDay = DetailPlanView['over_day'][number];

/** The overrun of a member on one day, in words (a day cell's warning, a chip's hover). */
export const overDayText = (o: OverDay, name: (id: string) => string) =>
  `${name(o.member_id)}: ${hrs(o.planned_h)} on ${dm(o.date)}, above the ${hrs(o.allocation_h)} allocation`;

/** A day above the allocation, short (the list's heading says planned / allocated): "9.00 / 8.00h", "2.00 / day off". */
const overText = (o: OverDay, off?: string | null) => `${f2(o.planned_h)} / ${off ? 'day off' : hrs(o.allocation_h)}`;

/**
 * The days members are planned above their allocation, one line per member with each day as a chip (its date, the hours planned
 * / allocated; the sentence on hover), instead of a sentence a day.
 */
export function OverDays({ v, name }: { v: DetailPlanView; name: (id: string) => string }) {
  const byMember = new Map<string, OverDay[]>();
  for (const o of v.over_day) byMember.set(o.member_id, [...(byMember.get(o.member_id) ?? []), o]);
  const offOf = (o: OverDay) => v.days.find((d) => d.member_id === o.member_id && d.date === o.date)?.off;
  return (
    <ul className="pw-list" aria-label="Days above the allocation">
      {[...byMember].map(([m, days]) => (
        <li key={m} className="pw-row">
          <span className="pw-who">{name(m)}</span>
          <span className="pw-chips">
            {days.map((o) => {
              const off = offOf(o);
              return <span key={o.date} className="pw-chip" title={off ? `${overDayText(o, name)} · ${off}` : overDayText(o, name)}><b>{dm(o.date)}</b>{` ${overText(o, off)}`}</span>;
            })}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * What the plan warns about without stopping the push: the members over budget in a phase (with what they are allocated to) and
 * the days above the allocation.
 */
export function Warnings({ id, epic, v, name }: { id?: string; epic: string; v: DetailPlanView; name: (id: string) => string }) {
  return (
    <div id={id} role="region" aria-label="Warnings" className="pw">
      <span className="pw-h"><Icon name="triangle-alert" size={14} />Warnings<span className="pw-note">They don&apos;t block the push.</span></span>
      {v.over_budget.length > 0 && (
        <>
          <span className="pw-sub">Over budget</span>
          <ul className="pw-list" aria-label="Over budget">
            {v.over_budget.map((o) => (
              <li key={o.member_id + o.phase} className="pw-row">
                <span className="pw-who">{name(o.member_id)}</span>
                <span>{`${o.phase}: ${hrs(o.planned_h)} of ${hrs(o.budget_h)} budget`}</span>
              </li>
            ))}
          </ul>
          {v.allocated.length > 0 && <div className="pw-box"><AllocationMatrix epic={epic} rows={v.allocated} name={name} /></div>}
        </>
      )}
      {v.over_day.length > 0 && (
        <>
          <span className="pw-sub">Days above the allocation<span className="pw-unit">planned / allocated</span></span>
          <OverDays v={v} name={name} />
        </>
      )}
    </div>
  );
}
