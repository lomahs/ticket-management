import { Link } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { useMemberMap } from '../../../shared/api/queries';
import type { Member, Schemas } from '../../../shared/api/types';
import { Icon } from '../../../shared/ds';
import { dm } from '../../../shared/format/dates';
import { STEPS, statusOf } from '../../../shared/format/labels';
import { useOpenTicket } from '../../../shared/state/ticket';
import { C, CountChip, Initial, SchedPill, StopDot, type Sched, type StopKind } from './metro';

type Group = Schemas['DailyGroup'];
type Task = Schemas['DailySubPhase'];
type Fn = Schemas['DailyFunction'];
type Ticket = Schemas['DailyTicket'];
type Step = Schemas['DailyStep'];

/** Name · the step columns · Schedule. */
const COLS = '240px minmax(0,1fr) 128px';
const JM_STEPS = new Set(['jmr', 'fixj']);
const stepLabel = (k: string) => STEPS.find((s) => s.k === k)?.short ?? k;
/** "10/01 – 10/02": a stop's Planned Start – Planned End. */
const plan = (x: { planned_start?: string | null; planned_end?: string | null }) =>
  (x.planned_start || x.planned_end ? `${dm(x.planned_start) || '?'} – ${dm(x.planned_end) || '?'}` : '');
/** The functions sorted by one step column: its Planned Start, then its Planned End. None: by Create start. */
type StepSort = { step: string; dir: 'asc' | 'desc' } | null;
/** The rows a Task card's chip keeps: its late functions, or those in progress. */
type RowFilter = 'late' | 'ok' | null;

/**
 * The functions and tickets of the phase picked in Process (or of every phase), one card per Task. A Task opens by itself
 * when something in it is late or in progress, and stays closed when it is done or has not started; Expand all / Collapse
 * all override that. Functions run on 5 step columns: a 3-step flow ends on Fix BAL, the JM columns greyed out. `today` is the
 * day shown (live or captured): a stop whose Planned End falls on it is due.
 */
export function FunctionOverview({ groups, phase, none, today }: { groups: Group[]; phase: string | undefined; none: string | null; today: string }) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [sort, setSort] = useState<StepSort>(null);
  const picked = phase != null ? groups.filter((g) => g.name === phase) : [];
  const shown = picked.length ? picked : groups;
  const tasks = shown.flatMap((g) => g.sub_phases);
  const setAll = (v: boolean) => setOpen(Object.fromEntries(tasks.map((t) => [t.key, v])));
  return (
    <section aria-label="Function overview" style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 6, minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <h2 style={{ margin: 0, font: '700 22px/1.2 var(--font-display)', color: 'var(--text-heading)' }}>Function overview</h2>
        <span className="spacer" />
        <Legend />
        <span aria-hidden="true" style={{ width: 1, height: 22, background: 'var(--border-subtle)' }} />
        <span style={{ display: 'inline-flex', gap: 2 }}>
          <button type="button" className="do-mini" onClick={() => setAll(true)}><Icon name="chevrons-up-down" size={14} />Expand all</button>
          <button type="button" className="do-mini" onClick={() => setAll(false)}><Icon name="chevrons-down-up" size={14} />Collapse all</button>
        </span>
      </div>
      {none ? (
        <div className="do-acc" style={{ padding: '22px 18px', textAlign: 'center', fontSize: 13, color: 'var(--text-muted)' }}>{none}</div>
      ) : (
        <div style={{ overflowX: 'auto', margin: '0 -4px', padding: '0 4px 6px' }}>
          <div style={{ minWidth: 980, display: 'flex', flexDirection: 'column', gap: 12 }}>
            {shown.map((g) => (
              <div key={g.name} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {shown.length > 1 && (
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, padding: '10px 2px 0' }}>
                    <b style={{ font: '800 14px/1 var(--font-text)', color: 'var(--text-heading)' }}>{g.name}</b>
                    <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{g.state === 'not_started' ? 'not started' : `${g.pct}% · ${doneText(g)}`}</span>
                  </div>
                )}
                <PhaseBody g={g} today={today} open={open} toggle={(k, v) => setOpen((o) => ({ ...o, [k]: v }))} sort={sort} onSort={setSort} />
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

function Legend() {
  const item = (dot: ReactNode, label: string) => <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>{dot}{label}</span>;
  const ring = (col: string) => <span style={{ width: 14, height: 14, borderRadius: '50%', boxShadow: `inset 0 0 0 2px ${col}` }} />;
  const fill = (col: string) => <span style={{ width: 14, height: 14, borderRadius: '50%', background: col }} />;
  return (
    <span style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 11.5, color: 'var(--text-muted)' }}>
      {item(<span className="do-dot" style={{ width: 14, height: 14, background: C.done }}><Icon name="check" size={9} strokeWidth={3.2} /></span>, 'Done')}
      {item(fill(C.wip), 'Now')}
      {item(fill(C.due), 'Due today')}
      {item(fill(C.late), 'Late')}
      {item(ring(C.jm), 'JM step')}
      <span style={{ display: 'flex', alignItems: 'center', gap: 5 }} title="JM Review and Fix comment JM run side by side; who holds them: JM or FPT">
        <span className="do-pair-r" style={{ background: C.jm, borderColor: C.jm, color: '#fff' }}>JM</span><span className="do-pair-r" style={{ background: C.jm, borderColor: C.jm, color: '#fff' }}>FPT</span>JM pair holder
      </span>
    </span>
  );
}

function PhaseBody({ g, today, open, toggle, sort, onSort }: {
  g: Group; today: string; open: Record<string, boolean>; toggle: (key: string, v: boolean) => void; sort: StepSort; onSort: (s: StepSort) => void;
}) {
  if (g.state === 'not_started' && !g.sub_phases.length) {
    return (
      <div className="do-acc" style={{ padding: '22px 18px', textAlign: 'center', fontSize: 13, color: 'var(--text-muted)' }}>
        <b style={{ color: 'var(--text-heading)' }}>{g.name}</b> has not started: its Tasks and functions show here once they are planned.
      </div>
    );
  }
  if (!g.sub_phases.length) {
    // a group captured before Tasks were rolled up (an older snapshot): one summary card
    const s: Sched = g.state === 'done' ? 'done' : g.late ? 'late' : 'ok';
    return (
      <div className="do-acc" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '14px 18px' }}>
        <b style={{ font: '700 15px/1.2 var(--font-text)', color: 'var(--text-heading)' }}>{g.name}</b>
        <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>{g.closed}/{g.total} done</span>
        <span className="spacer" />
        <SchedPill s={s} late={0} />
      </div>
    );
  }
  return <>{g.sub_phases.map((t) => <TaskCard key={t.key} t={t} today={today} open={open[t.key]} toggle={(v) => toggle(t.key, v)} sort={sort} onSort={onSort} />)}</>;
}

const isDone = (s: Step | Ticket) => s.status === 'C' || s.status === 'R';
const isLate = (s: Step | Ticket) => s.late && !isDone(s);

/** Where a row stands: done, late (the most days late), not started, else on track. */
function schedOf(items: (Step | Ticket)[]): [Sched, number] {
  if (items.every(isDone)) return ['done', 0];
  const late = items.filter(isLate);
  if (late.length) return ['late', Math.max(...late.map((s) => s.late_days))];
  if (items.every((s) => s.status === 'N')) return ['nys', 0];
  return ['ok', 0];
}

const fnSteps = (f: Fn) => f.steps.filter((s): s is Step => s != null);
/** Where a function stands; a cancelled one is neither done nor late. */
const fnSched = (f: Fn): [Sched, number] => (f.cancelled ? ['cancel', 0] : schedOf(fnSteps(f)));
/** "2/5 sub-tasks done"; nothing when every sub-task there is belongs to a cancelled function. */
const doneText = (x: { closed: number; total: number }) => (x.total > 0 ? `${x.closed}/${x.total} sub-tasks done` : 'every function cancelled');

/** A Task's card: a header that keeps its summary when collapsed, and its rows when open. */
function TaskCard({ t, today, open, toggle, sort, onSort }: {
  t: Task; today: string; open: boolean | undefined; toggle: (v: boolean) => void; sort: StepSort; onSort: (s: StepSort) => void;
}) {
  const rows = t.functions.length ? t.functions.map((f) => fnSched(f)[0]) : t.tickets.map((x) => schedOf([x])[0]);
  const late = rows.filter((s) => s === 'late').length || (rows.length ? 0 : t.late);
  const running = rows.filter((s) => s === 'ok').length || (!rows.length && t.pct > 0 && t.pct < 100 ? 1 : 0);
  const unit = t.functions.length ? 'function' : 'sub-task';
  const done = t.total > 0 ? t.closed >= t.total : t.state === 'done';
  const expanded = open ?? ((late > 0 || running > 0) && !done);
  // a chip filters the rows to its own (late / on track and started); a second click shows them all again
  const [only, setOnly] = useState<RowFilter>(null);
  const pick = (f: Exclude<RowFilter, null>) => {
    setOnly(only === f ? null : f);
    if (only !== f) toggle(true);
  };
  const filterable = rows.length > 0;
  const fns = only ? t.functions.filter((f) => fnSched(f)[0] === only) : t.functions;
  const tickets = only ? t.tickets.filter((x) => schedOf([x])[0] === only) : t.tickets;
  return (
    <div className="do-acc">
      <div className="do-acc-h split">
        <button type="button" className="do-acc-t" aria-expanded={expanded} onClick={() => toggle(!expanded)}>
          <Icon name="chevron-right" size={16} style={{ color: 'var(--text-muted)', transition: 'transform var(--duration-fast) var(--easing-standard)', transform: expanded ? 'rotate(90deg)' : 'none' }} />
          <b style={{ font: '700 15px/1.2 var(--font-text)', color: 'var(--text-heading)' }}>{t.name}</b>
          <span style={{ font: '500 12px var(--font-mono)', color: 'var(--text-muted)' }}>{t.key}</span>
          <span aria-hidden="true" style={{ width: 110, height: 6, borderRadius: 99, background: 'var(--border-subtle)', overflow: 'hidden', marginLeft: 6 }}>
            <span style={{ display: 'block', height: 6, width: `${t.pct}%`, background: 'var(--text-heading)', borderRadius: 99 }} />
          </span>
          <span style={{ font: '700 13px/1 var(--font-text)', color: 'var(--text-heading)' }}>{t.pct}%</span>
          <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>{doneText(t)}</span>
        </button>
        {late > 0 && (
          <CountChip tone="late" pressed={only === 'late'} onClick={filterable ? () => pick('late') : undefined}>{late} {unit}{late === 1 ? '' : 's'} late</CountChip>
        )}
        {running > 0 && (
          <CountChip tone="run" pressed={only === 'ok'} onClick={filterable ? () => pick('ok') : undefined}>{running} {unit}{running === 1 ? '' : 's'} in progress</CountChip>
        )}
        {done && <SchedPill s="done" />}
      </div>
      {expanded && (
        <div className="do-acc-b">
          {t.functions.length > 0 && <Functions all={t.functions} fns={fns} only={only} today={today} sort={sort} onSort={onSort} />}
          {tickets.length > 0 && <Tickets tickets={tickets} today={today} />}
          <Unmatched t={t} />
          {!t.functions.length && !t.tickets.length && !t.unmatched && (
            <div style={{ padding: '12px 18px', fontSize: 12.5, color: 'var(--text-muted)' }}>No functions or tickets listed.</div>
          )}
        </div>
      )}
    </div>
  );
}

/** The Task's sub-tasks whose title does not follow the name rule: a warning with a link to Ticket Check. */
function Unmatched({ t }: { t: Task }) {
  if (t.unmatched <= 0) return null;
  return (
    <div role="note" className="do-callout">
      <span style={{ display: 'flex', color: 'var(--do-warn-fg)' }}><Icon name="triangle-alert" size={16} /></span>
      <span><b style={{ color: 'var(--text-heading)' }}>{t.unmatched} sub-task{t.unmatched === 1 ? '' : 's'}</b> of {t.name} do not follow the name rule, so they are not listed here.</span>
      <span className="spacer" />
      <Link to="/ticket-check" search={{ check: 'rule' }} style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>Review in Ticket Check →</Link>
    </div>
  );
}

const firstStart = (f: Fn) => fnSteps(f)[0]?.planned_start ?? '9999';
const stepOf = (f: Fn, k: string) => f.steps.find((s) => s?.step === k);
/** Two dates in the order asked; a missing one comes last either way. */
const byDate = (a: string | null | undefined, b: string | null | undefined, dir: 'asc' | 'desc') =>
  (a && b ? (dir === 'asc' ? a.localeCompare(b) : b.localeCompare(a)) : a ? -1 : b ? 1 : 0);

/** By the step's Planned Start, then its Planned End; with no step sort, by Create start. Ties: by name. The cancelled ones come last in any order. */
function sortFunctions(fns: Fn[], sort: StepSort) {
  return [...fns].sort((a, b) => {
    if (a.cancelled !== b.cancelled) return a.cancelled ? 1 : -1;
    if (sort) {
      const x = stepOf(a, sort.step);
      const y = stepOf(b, sort.step);
      const d = byDate(x?.planned_start, y?.planned_start, sort.dir) || byDate(x?.planned_end, y?.planned_end, sort.dir);
      if (d) return d;
    } else {
      const d = firstStart(a).localeCompare(firstStart(b));
      if (d) return d;
    }
    return a.name.localeCompare(b.name);
  });
}

function StepSummary({ fns, step, today }: { fns: Fn[]; step: string; today: string }) {
  const steps = fns.map((f) => stepOf(f, step)).filter((s): s is Step => s != null);
  const label = stepLabel(step);
  if (!steps.length) return <span role="group" aria-label={`${label}: no sub-tasks`}>–</span>;
  const done = steps.filter(isDone).length;
  const late = steps.filter(isLate).length;
  const due = steps.filter((s) => !isDone(s) && !s.late && s.planned_end === today).length;
  const summary = `${label}: ${done} of ${steps.length} done` + (late ? `, ${late} late` : '') + (due ? `, ${due} due today` : '');
  return (
    <span role="group" aria-label={summary} style={{ fontSize: 11, fontWeight: 600, lineHeight: 1.35, whiteSpace: 'nowrap' }}>
      <span>Done {done}/{steps.length}</span>
      {(late > 0 || due > 0) && (
        <span style={{ display: 'flex', justifyContent: 'center', gap: 6 }}>
          {late > 0 && <span style={{ color: C.late }}>{late} late</span>}
          {due > 0 && <span style={{ color: 'var(--do-res)' }}>{due} due today</span>}
        </span>
      )}
    </span>
  );
}

/** `all`: every function of the Task (the step summary counts those not cancelled); `fns`: the rows shown, `only` the chip filter on. */
function Functions({ all, fns, only, today, sort, onSort }: {
  all: Fn[]; fns: Fn[]; only: RowFilter; today: string; sort: StepSort; onSort: (s: StepSort) => void;
}) {
  const short = all.every((f) => f.steps.length < STEPS.length);
  const rows = sortFunctions(fns, sort);
  const by = sort ? STEPS.find((s) => s.k === sort.step)?.short : null;
  return (
    <>
      <div className="do-head" style={{ gridTemplateColumns: COLS }}>
        <span>
          Function <span style={{ fontWeight: 500, color: 'var(--text-muted)' }}>· {by ? `sorted by ${by}` : 'sorted by Create start'}</span>
          {only && <span style={{ display: 'block', marginTop: 6, fontWeight: 500, color: 'var(--text-muted)' }}>{rows.length} of {all.length} shown · {only === 'late' ? 'late' : 'in progress'} only</span>}
        </span>
        <span style={{ display: 'grid', gridTemplateColumns: `repeat(${STEPS.length},minmax(0,1fr))`, textAlign: 'center' }}>
          {STEPS.map((s, i) => {
            if (short && i >= 3) {
              return (
                <span key={s.k} style={{ gridRow: 'span 2', color: 'var(--text-disabled)', background: 'var(--do-zone)', margin: '-10px 0 -8px', padding: '10px 0 8px' }}>
                  {s.short} <span className="do-tag" style={{ marginLeft: 4 }}>N/A</span>
                </span>
              );
            }
            const dir = sort?.step === s.k ? sort.dir : null;
            // first click: earliest first; then latest first; then back to the normal order
            const next: StepSort = !dir ? { step: s.k, dir: 'asc' } : dir === 'asc' ? { step: s.k, dir: 'desc' } : null;
            return (
              <span key={s.k} style={{ display: 'grid', gridRow: 'span 2', gridTemplateRows: 'subgrid', rowGap: 6 }}>
                <button type="button" className="do-sorth" style={JM_STEPS.has(s.k) ? { color: C.jm } : undefined}
                  aria-label={`${s.short} · sort by start, then end${dir ? (dir === 'asc' ? ', ascending' : ', descending') : ''}`}
                  title={dir === 'asc' ? 'Latest first' : dir === 'desc' ? 'Back to Create start order' : 'Earliest start first'}
                  onClick={() => onSort(next)}>
                  {s.short}
                  {dir && <Icon name={dir === 'asc' ? 'arrow-up' : 'arrow-down'} size={12} strokeWidth={2.4} />}
                </button>
                <StepSummary fns={all.filter((f) => !f.cancelled)} step={s.k} today={today} />
              </span>
            );
          })}
        </span>
        <span>Schedule</span>
      </div>
      <div className="do-rows">{rows.map((f) => <FunctionLine key={f.id} f={f} today={today} />)}</div>
    </>
  );
}

/**
 * Where a function's JM round is while its JM Review is under way (WIP or Resolved): the JM Review's assignee tells. A JM:
 * waiting for the JM review; a team member: the team is fixing JM's comments on Fix comment JM. The index of that step, or -1.
 * JM Review and Fix comment JM run side by side: each round the JM Review goes back to the JM, and both close together.
 */
function jmRoundAt(steps: Fn['steps']): number {
  const at = steps.findIndex((c) => c?.step === 'jmr');
  const review = steps[at];
  if (!review || (review.status !== 'W' && review.status !== 'R')) return -1;
  if (review.with_jm) return at;
  return review.assignee_id ? steps.findIndex((c) => c?.step === 'fixj') : -1;
}

function NameCell({ who, title, sub, m }: { who: string | null | undefined; title: string; sub: ReactNode; m: Member | undefined }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
      <Initial m={m} id={who} />
      <div style={{ minWidth: 0 }}>
        <div className="ellipsis" style={{ font: '700 14px/1.35 var(--font-text)', color: 'var(--text-heading)' }} title={title}>{title}</div>
        <div style={{ font: '500 12.5px/1.4 var(--font-text)', color: 'var(--text-body)', marginTop: 2 }}>{sub}</div>
      </div>
    </div>
  );
}

/** One function on the 5 step columns: done stops, the step it is on now (with its holder), the stops ahead; its schedule. */
function FunctionLine({ f, today }: { f: Fn; today: string }) {
  const members = useMemberMap();
  const open = useOpenTicket();
  const n = STEPS.length;
  const have = f.steps.length;
  const cur = f.steps.findIndex((s) => s != null && s.status !== 'C');
  const round = jmRoundAt(f.steps);
  const [sched, late] = fnSched(f);
  const at = round >= 0 ? round : cur; // in a JM round, the side holding it is the step on now
  const now = at >= 0 ? f.steps[at] : null;
  const jmr = f.steps.find((s) => s?.step === 'jmr');
  const fixj = f.steps.find((s) => s?.step === 'fixj');
  const pair = jmr && fixj && !f.cancelled ? f.steps.indexOf(jmr) : -1;
  const segs: ReactNode[] = [];
  for (let i = 0; i < have - 1; i++) {
    if (i === pair && jmr && fixj) {
      segs.push(<JmPair key="pair" jmr={jmr} fixj={fixj} at={i} n={n} who={members[(jmr.with_jm ? jmr : fixj).assignee_id ?? '']?.name} />);
      continue;
    }
    const s = f.steps[i];
    const next = f.steps[i + 1];
    const bg = f.cancelled ? C.line : s?.status === 'C' && next?.status === 'C' ? C.done
      : s?.status === 'C' && i + 1 === cur ? (next?.late ? C.late : C.done) : C.line;
    segs.push(<span key={`s${i}`} className="do-seg" style={{ left: `${((i + 0.5) / n) * 100}%`, width: `${100 / n}%`, background: bg }} />);
  }
  if (have < n) {
    segs.push(<span key="zone" className="do-zone" style={{ left: `${(have / n) * 100}%` }} />);
    segs.push(<span key="flag" className="do-flag" title="Last step of this flow" style={{ left: `calc(${((have - 0.5) / n) * 100}% + 16px)` }}><Icon name="flag" size={14} /></span>);
  }
  return (
    <div className={'do-row' + (sched === 'late' ? ' late' : f.cancelled ? ' cancel' : '')} style={{ gridTemplateColumns: COLS }}>
      <NameCell who={f.ba_id} m={members[f.ba_id ?? '']} title={f.name}
        sub={f.cancelled ? <span style={{ color: 'var(--text-muted)' }}>Closed with no hours logged</span> : !now ? 'All steps done' : round >= 0 && jmr ? (
          <><span style={{ color: 'var(--text-muted)' }}>Now</span> <b style={{ fontWeight: 600, color: C.jm }}>{jmr.with_jm ? 'With JM' : 'With FPT'}</b> · {jmr.with_jm ? 'reviewing' : 'fixing JM comments'} · {members[now.assignee_id ?? '']?.name ?? 'unassigned'}</>
        ) : <><span style={{ color: 'var(--text-muted)' }}>Now</span> <b style={{ fontWeight: 600 }}>{stepLabel(now.step)}</b> · {members[now.assignee_id ?? '']?.name ?? 'unassigned'}</>} />
      <div className="do-track" style={{ gridTemplateColumns: `repeat(${n},1fr)` }}>
        {segs}
        {Array.from({ length: n }, (_, i) => {
          const s = f.steps[i];
          if (!s) return <span key={i} />;
          return <StepStop key={i} s={s} cancelled={f.cancelled} today={today} now={i === at} round={i === round} m={members[s.assignee_id ?? '']} open={() => open(s.key)}
            waits={s.step === 'fixj' && jmr != null && jmr.status !== 'C' && jmr.status !== 'N' ? s.status : null} />;
        })}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 5, alignItems: 'flex-start' }}>
        <SchedPill s={sched} late={late} />
        {!f.cancelled && <span style={{ font: '500 12px/1.3 var(--font-mono)', color: 'var(--text-body)' }}>finish {dm(fnSteps(f).at(-1)?.planned_end) || '–'}</span>}
      </div>
    </div>
  );
}

/**
 * A step's stop; it opens the sub-task. Only a started step shows its holder and the highlight (NYS stays a ring, red when
 * late); a step due today that is not that is a small yellow dot. Its tooltip says the step, status, holder, plan, rounds and where the JM round is.
 */
function StepStop({ s, cancelled, today, now, round, m, open, waits }: {
  s: Step; cancelled: boolean; today: string; now: boolean; round: boolean; m: Member | undefined; open: () => void;
  /** Fix comment JM while its JM Review is under way: its status, which says what it waits for */
  waits?: string | null;
}) {
  const jm = JM_STEPS.has(s.step);
  const late = s.late && s.status !== 'C' ? s.late_days : 0;
  const due = s.status !== 'C' && s.planned_end === today;
  const started = s.status !== 'N';
  const col = late ? C.late : due ? C.due : jm ? C.jm : C.wip;
  // a cancelled function's steps are closed but nothing was done: an empty grey stop
  const kind: StopKind = cancelled ? 'todo' : s.status === 'C' ? 'done' : now && started ? 'now' : due ? 'due' : started ? 'open' : 'todo';
  const st = statusOf(s.status);
  const where = s.with_jm ? 'JM' : 'FPT';
  const tip = `${s.key} · ${STEPS.find((x) => x.k === s.step)?.label ?? s.step} · ${st.label}${late ? ` · ${late} working days late` : ''}${due ? ' · due today' : ''} · ${m?.name ?? 'unassigned'}`
    + ` · plan ${dm(s.planned_start) || '?'} – ${dm(s.planned_end) || '?'}${s.step === 'jmr' && s.status !== 'N' && s.status !== 'C' ? ` · with ${where}` : ''}`
    + (round ? ` · now: ${s.step === 'jmr' ? 'waiting for the JM review' : 'fixing JM comments'}` : '')
    + (waits === 'N' ? ' · starts when JM comments' : waits === 'R' || waits === 'W' ? ' · closes when the JM Review is OK' : '');
  return (
    <button type="button" className="do-st" title={tip} aria-label={`${stepLabel(s.step)} · ${cancelled ? 'Cancel' : s.status === 'C' ? 'Done' : st.label}${late ? ` · ${late}d late` : ''}${due ? ' · due today' : ''}`} onClick={open}>
      <span className="do-node"><StopDot kind={kind} col={kind === 'todo' ? (cancelled ? C.lineStrong : late ? C.late : jm ? C.jm : C.lineStrong) : col} initial={(m?.name ?? '?').slice(0, 1)} /></span>
      <span className="do-dl">{plan(s)}</span>
      {late > 0 && <span style={{ font: '800 10.5px/1 var(--font-text)', color: C.late }}>+{late}d</span>}
      {!late && s.step !== 'jmr' && s.rounds > 1 && <span style={{ font: '700 10.5px/1 var(--font-text)', color: 'var(--text-muted)' }}>↻{s.rounds}</span>}
    </button>
  );
}

/** Single tickets: one stop each, with their plan. */
function Tickets({ tickets, today }: { tickets: Ticket[]; today: string }) {
  const rows = [...tickets].sort((a, b) => (a.planned_start ?? '9999').localeCompare(b.planned_start ?? '9999') || a.key.localeCompare(b.key));
  return (
    <>
      <div className="do-head" style={{ gridTemplateColumns: COLS }}>
        <span>Ticket <span style={{ fontWeight: 500, color: 'var(--text-muted)' }}>· sorted by plan start</span></span>
        <span style={{ textAlign: 'center' }}>Plan</span>
        <span>Schedule</span>
      </div>
      <div className="do-rows">{rows.map((x) => <TicketLine key={x.key} x={x} today={today} />)}</div>
    </>
  );
}

function TicketLine({ x, today }: { x: Ticket; today: string }) {
  const members = useMemberMap();
  const open = useOpenTicket();
  const m = members[x.assignee_id ?? ''];
  const [sched, late] = schedOf([x]);
  const st = statusOf(x.status);
  const due = x.status !== 'C' && x.planned_end === today;
  const col = late ? C.late : due ? C.due : C.wip;
  const kind: StopKind = x.status === 'C' ? 'done' : x.status !== 'N' ? 'now' : due ? 'due' : 'todo';
  return (
    <div className={'do-row' + (sched === 'late' ? ' late' : '')} style={{ gridTemplateColumns: COLS }}>
      <NameCell who={x.assignee_id} m={m} title={`${x.name} · ${x.key}`}
        sub={x.status === 'C' ? 'Done' : <><span style={{ color: 'var(--text-muted)' }}>Now</span> <b style={{ fontWeight: 600 }}>{st.label}</b> · {m?.name ?? 'unassigned'}</>} />
      <div className="do-track">
        <button type="button" className="do-st" onClick={() => open(x.key)}
          title={`${x.key} · ${st.label}${late ? ` · ${late} working days late` : ''}${due ? ' · due today' : ''} · plan ${dm(x.planned_start) || '?'} – ${dm(x.planned_end) || '?'}`}
          aria-label={`${x.status === 'C' ? 'Done' : st.label}${late ? ` · ${late}d late` : ''}${due ? ' · due today' : ''}`}>
          <span className="do-node"><StopDot kind={kind} col={kind === 'todo' ? (late ? C.late : C.lineStrong) : col} initial={(m?.name ?? '?').slice(0, 1)} /></span>
          <span className="do-dl">{plan(x)}</span>
          {late > 0 && <span style={{ font: '800 10.5px/1 var(--font-text)', color: C.late }}>+{late}d</span>}
        </button>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 5, alignItems: 'flex-start' }}>
        <SchedPill s={sched} late={late} />
        <span style={{ font: '500 12px/1.3 var(--font-mono)', color: 'var(--text-body)' }}>finish {dm(x.planned_end) || '–'}</span>
      </div>
    </div>
  );
}

/**
 * JM Review and Fix comment JM side by side: a double line between the two stops (they run in parallel and close together)
 * with who holds them: JM while the JM reviews, FPT while FPT fixes the comments, OK once the JM Review is OK and Fix
 * comment JM can close, ✓ when both closed. The JM round count ({@code jmr.rounds}) is not shown for now.
 */
function JmPair({ jmr, fixj, at, n, who }: { jmr: Step; fixj: Step; at: number; n: number; who: string | undefined }) {
  const ok = jmr.status === 'C'; // JM Review OK: Fix comment JM can close
  const done = ok && fixj.status === 'C';
  const on = jmr.status === 'W' || jmr.status === 'R';
  const col = ok ? C.done : on ? C.jm : C.line;
  const text = done ? '✓' : ok ? 'OK' : jmr.with_jm ? 'JM' : 'FPT';
  const tip = done ? 'JM Review OK, both closed'
    : ok ? 'JM Review OK: Fix comment JM can close'
    : on ? `${jmr.with_jm ? 'With JM, reviewing' : 'With FPT, fixing the JM comments'}${who ? ` · ${who}` : ''}. JM Review and Fix comment JM run side by side and close together`
      : 'JM Review and Fix comment JM run side by side and close together';
  return (
    <span className="do-pair" style={{ left: `${((at + 0.5) / n) * 100}%`, width: `${100 / n}%`, color: col }} title={tip} aria-label={tip}>
      {jmr.status !== 'N' && <span className="do-pair-r" style={on ? { background: col, borderColor: col, color: '#fff' } : undefined}>{text}</span>}
    </span>
  );
}
