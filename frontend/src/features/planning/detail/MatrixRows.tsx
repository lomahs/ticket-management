import { memo, use, useState } from 'react';
import type { Schemas } from '../../../shared/api/types';
import { Icon } from '../../../shared/ds';
import { f2 } from '../../../shared/format/dates';
import type { MatrixLine } from './api';
import { hoursByDay } from './matrixModel';
import { LineActionsContext, Mark, OrderControls } from './StepLine';

type Row = Schemas['EstimationRow'];

/** A sum on a folded row: "–" for none. */
export const sumText = (n: number) => (Math.abs(n) < 0.005 ? '–' : f2(n));
const total = (lines: MatrixLine[], f: (l: MatrixLine) => number) => lines.reduce((a, l) => a + f(l), 0);

/**
 * Props equal when each is the same value, an array holding the same values counting as the same: the rows of the matrix get
 * arrays built again on every render of it (their lines, their messages), and render again only when what is in them changes.
 */
function sameProps<P extends object>(a: P, b: P): boolean {
  return (Object.keys(a) as (keyof P)[]).every((k) => {
    const x = a[k];
    const y = b[k];
    return x === y || (Array.isArray(x) && Array.isArray(y) && x.length === y.length && x.every((v, i) => v === y[i]));
  });
}

/** Whether a line's hours count in the sums: not a removed step, nor one of a cancelled function. */
export const counts = (l: MatrixLine) => !l.removed && !l.cancelled;

/** The day cells of a level: folded, its steps' hours per day (removed and cancelled ones aside); empty while it is open. */
function SumCells({ lines, closed, days, today }: { lines: MatrixLine[]; closed: boolean; days: string[]; today: string }) {
  const per = closed ? lines.filter(counts).map((l) => hoursByDay(l.cells)) : [];
  return days.map((d) => {
    const t = per.reduce((a, m) => a + (m.get(d) ?? 0), 0);
    return <td key={d} className={`pm-cell pm-sum${d === today ? ' pm-today' : ''}${closed && t < 0.005 ? ' zero' : ''}`}>{closed ? sumText(t) : ''}</td>;
  });
}

/** The empty Start, End and Actual remaining of a row that has none, while they show. */
function Tail({ full }: { full: boolean }) {
  return full ? <><td className="pm-c5" /><td className="pm-c6" /><td className="pm-c7" /></> : null;
}

function FoldButton({ k, closed, what }: { k: string; closed: boolean; what: string }) {
  const act = use(LineActionsContext);
  return (
    <button type="button" className={`pm-fold${closed ? ' closed' : ''}`} aria-expanded={!closed}
      aria-label={`${closed ? 'Show' : 'Hide'} ${what}`} title={`${closed ? 'Show' : 'Hide'} ${what}`} onClick={() => act.fold(k)}>
      <Icon name="chevron-down" size={14} />
    </button>
  );
}

/** A phase or a sub-phase (a Task): its name and count, what it says about the plan, and its steps' hours per day once folded. */
export const LevelRow = memo(function LevelRow({ level, k, name, count, meta, late, warnings, lines, closed, days, today, full = true }: {
  level: 'phase' | 'sub'; k: string; name: string; count: string; meta: string; late: boolean; warnings: string[]; lines: MatrixLine[];
  closed: boolean; days: string[]; today: string; full?: boolean;
}) {
  const what = `the functions of ${name}`;
  return (
    <tr className={level === 'phase' ? 'pm-phase' : 'pm-sub'} aria-label={`${level === 'phase' ? 'Phase' : 'Sub-phase'} ${name}`}>
      <th scope="row" className="pm-c0">
        {level === 'phase'
          ? <span className="pm-ph"><FoldButton k={k} closed={closed} what={what} /><span className="pm-ph-name">{name}</span><span className="pm-badge">{count}</span><Mark level="warning" msgs={warnings} /></span>
          : <span className="pm-sb"><FoldButton k={k} closed={closed} what={what} /><Icon name="layers" size={13} color="var(--pm-today)" />
            <span className="pm-sb-name" title={name}>{name}</span><span className="pm-badge">{count}</span></span>}
      </th>
      <td colSpan={full ? 4 : 3} className={`pm-meta${late ? ' late' : ''}`}>{meta}</td>
      <Tail full={full} />
      <SumCells lines={lines} closed={closed} days={days} today={today} />
    </tr>
  );
}, sameProps);

/** The name of a function typed in place: Enter or leaving it renames, Escape puts it back. */
function NameInput({ name, done }: { name: string; done: (to: string | null) => void }) {
  const [text, setText] = useState(name);
  const leave = () => { const t = text.trim(); done(t && t !== name ? t : null); };
  return (
    <input className="pm-fn-in" aria-label={`Name of ${name}`} value={text} autoFocus onChange={(e) => setText(e.target.value)} onBlur={leave}
      onFocus={(e) => e.currentTarget.select()}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); else if (e.key === 'Escape') { setText(name); done(null); } }} />
  );
}

/**
 * A function: a row not in Jira yet (its Task problems, its warnings) or a function in Jira; folded, the sums of its
 * steps. Its box picks all its steps; its name can be changed, and every step's with it; it moves within its sub-phase.
 *
 * @param lines     its steps that show: what it sums
 * @param pick      how many of its steps that can be picked are, shown or not; {@code canPick} whether it has any
 * @param renamable its name can be changed: a row, or a function in Jira with a sub-task not Done
 * @param prev      the function shown above it in its sub-phase; {@code next} the one below
 */
export const GroupRow = memo(function GroupRow({ k, name, row: r, lines, closed, pick, canPick, renamable, admin, issues, warnings, prev, next, days, today, full = true }: {
  k: string; name: string; row?: Row; lines: MatrixLine[]; closed: boolean; pick: 'all' | 'some' | 'none'; canPick: boolean; renamable: boolean; admin: boolean;
  issues: string[]; warnings: string[]; prev?: string; next?: string; days: string[]; today: string; full?: boolean;
}) {
  const act = use(LineActionsContext);
  const [editing, setEditing] = useState(false);
  const live = lines.filter(counts);
  return (
    <tr className="pm-fn" aria-label={`Function ${name}`} data-fn={k}>
      {/* open, its name spans Step to Not yet plan; folded, it leaves the sums their columns */}
      <th scope="row" colSpan={closed ? 2 : full ? 5 : 4} className={`pm-c0 ${closed ? 'pm-span2' : 'pm-span5'}`}>
        <span className="pm-fnh">
          {admin && <input type="checkbox" className="pm-pick" aria-label={`Pick ${name}`} title="Pick all its steps to shift or push"
            checked={pick === 'all'} aria-checked={pick === 'some' ? 'mixed' : pick === 'all'} disabled={!canPick}
            ref={(el) => { if (el) el.indeterminate = pick === 'some'; }} onChange={() => act.pickAll(k)} />}
          <FoldButton k={k} closed={closed} what={`the steps of ${name}`} />
          {editing
            ? <NameInput name={name} done={(to) => { setEditing(false); if (to) act.rename(k, to); }} />
            : <span className="pm-fn-name ellipsis" title={name}>{name}</span>}
          {lines.some((l) => l.cancelled) && <span className="status-pill" title="Every step closed with no hours logged: its hours count in no total"><Icon name="ban" size={11} />Cancel</span>}
          {admin && renamable && !editing && (
            <button type="button" className="pm-ren" aria-label={`Rename ${name}`}
              title={r ? 'Rename the function: every step takes the name' : 'Rename the function: its sub-tasks take the name in Jira with the push'}
              onClick={() => setEditing(true)}><Icon name="pencil" size={13} /></button>
          )}
          {r && <Mark level="error" msgs={issues} />}
          {r && <Mark level="warning" msgs={warnings} />}
          <span className="spacer" />
          {admin && <OrderControls k={k} name={name} prev={prev} next={next} />}
        </span>
      </th>
      {closed && (
        <>
          <td className="pm-c2">{sumText(total(live, (l) => l.plan_estimate_h))}</td>
          {full && <td className="pm-c3">{sumText(total(live, (l) => l.plan_h))}</td>}
          <td className="pm-c4">{sumText(total(live.filter((l) => !l.closed), (l) => l.plan_not_yet_h))}</td>
        </>
      )}
      <Tail full={full} />
      <SumCells lines={lines} closed={closed} days={days} today={today} />
    </tr>
  );
}, sameProps);

/** The total per day of the lines shown (removed and cancelled ones aside), with their Plan Estimation, Planned and Not yet plan. */
export const FootRow = memo(function FootRow({ lines, days, today, full = true }: { lines: MatrixLine[]; days: string[]; today: string; full?: boolean }) {
  const per = lines.map((l) => hoursByDay(l.cells));
  return (
    <tr className="pm-foot">
      <th scope="row" className="pm-c0">Total per day</th>
      <td className="pm-c1" />
      <td className="pm-c2">{sumText(total(lines, (l) => l.plan_estimate_h))}</td>
      {full && <td className="pm-c3">{sumText(total(lines, (l) => l.plan_h))}</td>}
      <td className="pm-c4">{sumText(total(lines.filter((l) => !l.closed), (l) => l.plan_not_yet_h))}</td>
      <Tail full={full} />
      {days.map((d) => {
        const t = per.reduce((a, m) => a + (m.get(d) ?? 0), 0);
        return <td key={d} className={`pm-cell${d === today ? ' pm-today' : ''}${t < 0.005 ? ' zero' : ''}`}>{sumText(t)}</td>;
      })}
    </tr>
  );
}, sameProps);
