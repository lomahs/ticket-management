import { Icon } from '../../../shared/ds';
import { dm, f2, hrs } from '../../../shared/format/dates';
import type { DetailPlanView, MatrixLine } from './api';
import { pushTable } from './pushTable';
import { left } from './StepLine';

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/**
 * Where the plan stands, in the screen's bar between its menus and its actions: what stops the push, the hours not planned yet and the days members are
 * planned above the working hours, by member. Each one shows the lines it is about in the matrix (the Status or PIC filter);
 * nothing to show is said in words. The figures are the ones the matrix and the push already have.
 */
export function PlanHealth({ v, name, onStatus, onMember }: {
  v: DetailPlanView; name: (id: string) => string; onStatus: (s: 'blocked' | 'notyet') => void; onMember: (id: string) => void;
}) {
  const t = pushTable(v, null);
  const blocking = t.failing.length;
  const general = t.general.length;
  const open = v.lines.filter((l: MatrixLine) => left(l));
  const notYet = open.reduce((a, l) => a + l.plan_not_yet_h, 0);
  const byMember = new Map<string, DetailPlanView['over_day']>();
  for (const o of v.over_day) byMember.set(o.member_id, [...(byMember.get(o.member_id) ?? []), o]);
  const clean = blocking + general === 0 && open.length === 0 && byMember.size === 0;
  return (
    <span className="pm-health" role="group" aria-label="Plan status">
      {clean && <span className="pm-hi ok"><Icon name="circle-check" size={14} />All planned, nothing stops the push, nobody above the working hours</span>}
      {general > 0 && <span className="pm-hi bad" title={t.general.join('\n')}><Icon name="circle-alert" size={14} />{t.general[0]}{general > 1 ? ` (+${general - 1})` : ''}</span>}
      {blocking > 0 && (
        <button type="button" className="pm-hi bad" onClick={() => onStatus('blocked')} title="Show the lines that stop the push">
          <Icon name="circle-alert" size={14} />{`${plural(blocking, 'line')} ${blocking === 1 ? 'stops' : 'stop'} the push`}
        </button>
      )}
      {open.length > 0 && (
        <button type="button" className="pm-hi" onClick={() => onStatus('notyet')} title="Show the lines with hours not planned yet">
          <Icon name="clock" size={14} />{`${f2(notYet)}h not planned yet · ${plural(open.length, 'step')}`}
        </button>
      )}
      {byMember.size > 0 && (
        <span className="pm-hi warn" role="group" aria-label="Days above the working hours">
          <Icon name="triangle-alert" size={14} />
          {`${plural(v.over_day.length, 'day')} above the working hours`}
          {[...byMember].map(([m, days]) => (
            <button key={m} type="button" className="pm-hchip" onClick={() => onMember(m)} aria-label={`${name(m)}: ${plural(days.length, 'day')} above the working hours, show their lines`}
              title={`${days.map((o) => `${dm(o.date)}: ${hrs(o.planned_h)} planned, ${hrs(o.limit_h)} working hours`).join('\n')}\nShow ${name(m)}'s lines`}>
              {`${name(m)} · ${plural(days.length, 'day')}`}
            </button>
          ))}
        </span>
      )}
    </span>
  );
}
