import { dm, f2, hrs } from '../../../shared/format/dates';
import type { DetailPlanView } from './api';

type OverDay = DetailPlanView['over_day'][number];

/** The overrun of a member on one day, in words (a day cell's warning, a chip's hover). */
export const overDayText = (o: OverDay, name: (id: string) => string) =>
  `${name(o.member_id)}: ${hrs(o.planned_h)} on ${dm(o.date)} on every anken, above the ${hrs(o.limit_h)} working hours`;

/** A day above the working hours, short (the list's heading says planned / working hours): "9.00 / 8.00h", "2.00 / day off". */
const overText = (o: OverDay, off?: string | null) => `${f2(o.planned_h)} / ${off ? 'day off' : hrs(o.limit_h)}`;

/**
 * The days members are planned above the working hours, one line per member with each day as a chip (its date, the hours planned
 * on every anken / working hours; the sentence on hover), instead of a sentence a day.
 */
export function OverDays({ v, name }: { v: DetailPlanView; name: (id: string) => string }) {
  const byMember = new Map<string, OverDay[]>();
  for (const o of v.over_day) byMember.set(o.member_id, [...(byMember.get(o.member_id) ?? []), o]);
  const offOf = (o: OverDay) => v.days.find((d) => d.member_id === o.member_id && d.date === o.date)?.off;
  return (
    <ul className="pw-list" aria-label="Days above the working hours">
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
