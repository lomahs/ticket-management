import { useEffect, useState, type CSSProperties, type Ref, type UIEventHandler } from 'react';
import { createPortal } from 'react-dom';
import type { Schemas } from '../../../shared/api/types';
import { Icon } from '../../../shared/ds';
import { dm, f2, WDN } from '../../../shared/format/dates';
import type { DetailPlanView } from './api';
import { InfoTip } from './InfoTip';
import { step } from './StepLine';

type Day = Schemas['DayLoad'];

const weekday = (d: string) => WDN[new Date(`${d}T00:00:00Z`).getUTCDay()];

/** The hovered day and where its cell is on screen: its tasks open above everything, not clipped by the section. */
interface Hover { id: string; rect: DOMRect }

/**
 * How many of the matrix's columns come before its days, and how many of them stay as the days scroll: all of them (step, PIC,
 * Plan Estimation, Planned, Not yet plan, then Start, End, Actual remaining), or only step, PIC, Plan Estimation, Not yet plan.
 */
const leadOf = (full: boolean) => (full ? { lead: 8, held: 5 } : { lead: 4, held: 4 });

/**
 * Effort per member per day, column for column above the plan matrix: the widths of the matrix's columns ({@code cols}, as its
 * header has them) and its days, scrolled with it. Each member's total planned on this anken (this plan and its open sub-tasks
 * in Jira, every day of the plan), then the hours of each day, with the hours on other anken below them. Hovering a day lists
 * its function steps on this anken and the other anken by name. Both together above the hours per working day (Settings) are
 * amber, a full day green; days off are greyed with their reason.
 *
 * Folded, it is its bar alone (who is above the working hours is in the plan status above it).
 *
 * @param gutter the width of the matrix's vertical scrollbar, kept free past the days so that both scroll as far
 * @param full   the matrix shows all its columns ({@link leadOf})
 */
export function EffortDays({ v, name, days, today, cols, gutter = 0, scroller, full = true, open = true, setOpen, onScroll }: {
  v: DetailPlanView; name: (id: string) => string; days: string[]; today: string; cols: number[]; gutter?: number;
  scroller: Ref<HTMLDivElement>; full?: boolean; open?: boolean; setOpen?: (open: boolean) => void; onScroll: UIEventHandler<HTMLDivElement>;
}) {
  const [hover, setHover] = useState<Hover | null>(null);
  useEffect(() => { // the tasks stay where the cell was: they close when anything scrolls
    if (!hover) return;
    const close = () => setHover(null);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => { window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close); };
  }, [hover]);
  if (v.days.length === 0) return null;
  const members = [...new Set(v.days.map((d) => d.member_id))];
  const at = new Map(v.days.map((d) => [`${d.member_id}|${d.date}`, d]));
  // after the plan's days, a day with nothing to show is not sent
  const planEnd = v.window.at(-1) ?? '';
  const total = new Map<string, number>();
  v.days.forEach((d) => total.set(d.member_id, (total.get(d.member_id) ?? 0) + d.planned_h));
  // a day is checked with the hours on every anken, once this plan has some on it
  const loadOf = (x: Day) => (x.planned_h > 0 ? x.planned_h + x.other_h : 0);
  const tone = (load: number, working: number, off: boolean): CSSProperties => {
    if (load > working + 1e-9) return { background: 'var(--hl-amber)', color: 'var(--hl-amber-fg)', fontWeight: 700 };
    if (off) return { background: 'var(--surface-hover)', color: 'var(--text-muted)' };
    if (load > 0 && load >= working - 1e-9) return { background: 'var(--hl-ok)', fontWeight: 600 };
    return {};
  };
  // until the matrix is measured its columns are not known: nothing to line up with yet
  const { lead, held } = leadOf(full);
  const measured = cols.length === lead + days.length;
  const sum = (from: number, to: number) => cols.slice(from, to).reduce((a, w) => a + w, 0);
  // the member's name over the held columns but the last, the total under the last
  const totalAt: CSSProperties = { left: sum(0, held - 1) };
  return (
    <section className="card card-clip pm pm-eff" aria-label="Effort per member per day">
      <div className={`pm-bar${open ? '' : ' pm-bar-folded'}`}>
        {setOpen && (
          <button type="button" className={`pm-fold${open ? '' : ' closed'}`} aria-expanded={open}
            aria-label={open ? 'Fold the effort per member' : 'Show the effort per member'} onClick={() => setOpen(!open)}>
            <Icon name="chevron-down" size={14} />
          </button>
        )}
        <span className="pm-bar-t">Effort per member per day</span>
        <InfoTip label="How to read the effort">
          <span className="pm-tip-r"><span className="pm-k">4.00</span><span><b>Planned on this anken</b>This plan and its open sub-tasks in Jira. JM Review counts for nobody.</span></span>
          <span className="pm-tip-r"><span className="pm-k">+2</span><span><b>On other anken</b>The hours the member has elsewhere that day.</span></span>
          <span className="pm-tip-r"><span className="pm-k"><Icon name="list-todo" size={12} /></span><span><b>Hover or focus a day</b>Lists its steps.</span></span>
          <span className="pm-tip-r"><i className="pm-sw over" /><span><b>Above the working hours</b>This anken and the others together, more than Hours per working day (Settings), half of it on a half-day leave. The push keeps it.</span></span>
          <span className="pm-tip-r"><i className="pm-sw full" /><span><b>Full day</b>Planned up to the working hours of the day, on every anken.</span></span>
          <span className="pm-tip-r"><i className="pm-sw off" /><span><b>Day off</b>Its reason on hover.</span></span>
          <span className="pm-tip-r"><i className="pm-sw under" /><span><b>Under effort</b>With an arrow: Auto allocate&apos;s most tasks a day are reached.</span></span>
        </InfoTip>
        <span className="spacer" />
        {!open && <span className="pm-eff-sum">{`${members.length} member${members.length === 1 ? '' : 's'}: show to see their hours per day`}</span>}
      </div>
      {open && <div className="pm-scroll pm-eff-scroll" ref={scroller} onScroll={onScroll} style={gutter ? { paddingRight: gutter } : undefined}>
        {measured && (
          <table className="pm-table" style={{ tableLayout: 'fixed', width: sum(0, cols.length), minWidth: 0 }}>
            <colgroup>{cols.map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>
            <thead>
              <tr className="pm-head">
                <th scope="col" colSpan={held - 1} className="pm-sticky pm-eff-name">Member</th>
                <th scope="col" className="pm-sticky pm-eff-total" style={totalAt}>Total plan</th>
                {lead > held && <th aria-hidden="true" colSpan={lead - held} />}
                {days.map((d) => (
                  <th key={d} scope="col" aria-label={d} className={`pm-day${d === today ? ' pm-today' : ''}`}>
                    <span className="pm-wd">{d === today ? 'Today' : weekday(d)}</span><span className="pm-dn">{dm(d)}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr key={m}>
                  <th scope="row" colSpan={held - 1} className="pm-sticky pm-eff-name">{name(m)}</th>
                  <td className="pm-sticky pm-eff-total" style={totalAt} aria-label={`Total plan, ${name(m)}`}>{f2(total.get(m) ?? 0)}</td>
                  {lead > held && <td aria-hidden="true" colSpan={lead - held} />}
                  {days.map((d) => {
                    const x = at.get(`${m}|${d}`);
                    const now = d === today ? ' pm-today' : '';
                    if (!x) return <td key={d} className={`pm-cell${now}`}>{d > planEnd ? '–' : ''}</td>;
                    const off = !!x.off;
                    const id = `${m}|${d}`;
                    const empty = x.items.length === 0;
                    // above the working hours: an icon besides the red, and in words for a screen reader
                    const load = loadOf(x);
                    const over = load > x.working_h + 1e-9;
                    // left short by Auto allocate's most tasks a day: an outline and an icon, and in words
                    const under = x.under_effort && !over;
                    const said = [`${name(m)} ${d}`, x.planned_h > 0 && `${f2(x.planned_h)}h planned`, over && 'above the working hours',
                      under && 'under effort: task limit reached',
                      x.other_h > 0 && `${f2(x.other_h)}h on other anken`, x.off].filter(Boolean).join(', ');
                    return (
                      <td key={d} tabIndex={empty ? undefined : 0} aria-label={said} className={`pm-cell${now}${under ? ' pm-under' : ''}`}
                        onMouseEnter={(e) => setHover({ id, rect: e.currentTarget.getBoundingClientRect() })} onMouseLeave={() => setHover(null)}
                        onFocus={(e) => setHover({ id, rect: e.currentTarget.getBoundingClientRect() })} onBlur={() => setHover(null)}
                        title={off ? x.off ?? undefined : under ? 'Under effort: the most tasks of a day are reached (Auto allocate settings)' : undefined}
                        style={{ ...tone(load, x.working_h, off), cursor: empty ? undefined : 'default' }}>
                        {over && <Icon name="triangle-alert" size={10} />}
                        {under && <Icon name="arrow-down" size={10} />}
                        {off && x.planned_h <= 0 && x.other_h <= 0 ? '' : x.planned_h > 0 ? f2(x.planned_h) : '–'}
                        {x.other_h > 0 && <span className="pm-eff-other" title={`${f2(x.other_h)}h on other anken`}>{`+${f2(x.other_h)}`}</span>}
                        {hover?.id === id && !empty && <DayTasks d={x} at={hover.rect} title={`${name(m)} · ${dm(d)}${x.off ? ` · ${x.off}` : ''}`}
                          load={`${f2(x.planned_h + x.other_h)}h planned of ${off ? '0h (day off)' : `${f2(x.working_h)}h working hours`}${x.other_h > 0 ? ` (${f2(x.other_h)}h on other anken)` : ''}`} over={over} />}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>}
    </section>
  );
}

const TIP_W = 360;

/** A task of the day on this anken: its function and step (a ticket, its Summary); another anken by its title. */
const taskName = (i: Day['items'][number]) => {
  if (i.other || !i.function) return i.title;
  const s = step(i.step);
  return s ? `${i.function} – ${s.short}` : i.function;
};

/**
 * A day's tasks on this anken (function and step) and the other anken by name, with their hours: on top of the page, under the
 * cell {@code at}, or above it near the bottom of the window; kept inside the window's width.
 */
function DayTasks({ d, title, load, over, at }: { d: Day; title: string; load: string; over: boolean; at: DOMRect }) {
  const here = d.items.filter((i) => !i.other);
  const other = d.items.filter((i) => i.other);
  const line = (i: Day['items'][number], n: number) => (
    <div key={n} className="pm-daytip-r">
      <span>{taskName(i)}</span>
      <b>{`${f2(i.hours)}h`}</b>
    </div>
  );
  const below = at.bottom < window.innerHeight * 0.6;
  return createPortal(
    <div role="tooltip" className="pm-daytip" style={{
      left: Math.max(8, Math.min(at.left, window.innerWidth - TIP_W - 8)), maxWidth: TIP_W,
      ...(below ? { top: at.bottom + 4 } : { bottom: window.innerHeight - at.top + 4 }),
    }}>
      <span className="eyebrow">{title}</span>
      <span className={`pm-daytip-load${over ? ' over' : ''}`}>{over && <Icon name="triangle-alert" size={12} />}{load}{over ? ': above the working hours' : ''}</span>
      {here.length > 0 && <b>This anken</b>}
      {here.map(line)}
      {other.length > 0 && <b className="pm-daytip-h">Other anken</b>}
      {other.map(line)}
    </div>,
    document.body,
  );
}
