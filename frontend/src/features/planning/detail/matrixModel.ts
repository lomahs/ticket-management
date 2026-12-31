import type { Schemas } from '../../../shared/api/types';
import { STEPS } from '../../../shared/format/labels';
import type { CellIn, DetailPlanView, MatrixLine } from './api';
import { picIssues, rowSlots, sends } from './pushTable';

type Slot = 'ba_id' | 'bal_id' | 'jm_id';
const SLOT: Record<string, Slot> = { ba: 'ba_id', bal: 'bal_id', jm: 'jm_id' };

function append<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const values = map.get(key);
  if (values) values.push(value);
  else map.set(key, [value]);
}

/** Where a line's step comes in its function (a ticket first). */
const stepOrder = (l: MatrixLine) => (l.step ? STEPS.findIndex((x) => x.k === l.step) + 1 : 0);

/** Local and linked steps share an open row. The other Jira steps keep their original order within each phase. */
export function matrixIndex(v: DetailPlanView) {
  const openById = new Map(v.rows.filter((r) => !r.pushed_at).map((r) => [r.id, r]));
  const rowsByPhase = new Map<string, DetailPlanView['rows']>();
  for (const row of openById.values()) append(rowsByPhase, row.phase, row);
  const phases = new Set(rowsByPhase.keys());
  const linesByRow = new Map<number, MatrixLine[]>();
  const jiraByPhase = new Map<string, MatrixLine[]>();
  const byRef = new Map<string, MatrixLine>();
  for (const l of v.lines) {
    phases.add(l.phase);
    byRef.set(l.ref, l);
    const id = l.row_id ?? l.linked_row_id;
    if (id != null && openById.has(id)) append(linesByRow, id, l);
    else if (l.issue_key != null) append(jiraByPhase, l.phase, l);
  }
  for (const lines of linesByRow.values()) lines.sort((a, b) => stepOrder(a) - stepOrder(b));
  const taskIssues = new Map<number, string[]>();
  for (const i of v.issues) {
    if (i.field === 'task' && i.row_id != null) append(taskIssues, i.row_id, i.message);
  }
  return { phases: [...phases], openById, rowsByPhase, linesByRow, jiraByPhase, byRef, taskIssues };
}

const byDayOf = new WeakMap<MatrixLine['cells'], ReadonlyMap<string, number>>();

/**
 * The hours of each day of a line's cells (or its hours logged), once per cells array: the plan keeps a line's cells while they do
 * not change, so each folded level, the total per day and the line itself share one map.
 */
export function hoursByDay(cells: MatrixLine['cells']): ReadonlyMap<string, number> {
  const hit = byDayOf.get(cells);
  if (hit) return hit;
  const out = new Map<string, number>();
  for (const c of cells) out.set(c.day, (out.get(c.day) ?? 0) + c.hours);
  byDayOf.set(cells, out);
  return out;
}

/**
 * The plan with the cells typed and not saved yet laid over it, as the server will save them: a typed day replaces the line's
 * cell (typed by hand), 0 clears it; Planned and Not yet plan follow. A later entry wins. The lines with nothing typed, and the
 * plan itself when nothing is typed for any of its lines, are kept as they are, so what did not change is not drawn again.
 */
export function withTyped(v: DetailPlanView, typed: CellIn[]): DetailPlanView {
  const byRef = new Map<string, Map<string, number>>();
  for (const c of typed) {
    if (c.day) byRef.set(c.ref, (byRef.get(c.ref) ?? new Map<string, number>()).set(c.day, c.hours ?? 0));
  }
  let changed = false;
  const lines = v.lines.map((l) => {
    const days = byRef.get(l.ref);
    if (!days) return l;
    changed = true;
    const cells = [...l.cells.filter((c) => !days.has(c.day)),
      ...[...days].filter(([, h]) => h > 0).map(([day, hours]) => ({ day, hours, auto: false }))]
      .sort((a, b) => a.day.localeCompare(b.day));
    const plan = cells.reduce((a, c) => a + c.hours, 0);
    return { ...l, cells, plan_h: plan, plan_not_yet_h: l.plan_estimate_h - plan };
  });
  return changed ? { ...v, lines } : v;
}

/**
 * What is wrong on a line: its PIC, its Not yet plan, its step order, and the days its PIC is planned over the working hours.
 * `notYetJira`, `orderJira`: the same of a sub-task in Jira the push does not send (nothing changed here), which do not stop it.
 */
export interface LineMarks {
  pic: string[]; notYet: string[]; notYetJira: string[]; order: string[]; orderJira: string[]; overDay: Schemas['DayOverrun'][];
}

/**
 * The functions of a sub-phase in the order dragged there: an order not saved yet ({@code moved}, the last one first), else the
 * one of the plan; those never ordered come after, as they were.
 */
export function inOrder<G extends { lines: MatrixLine[] }>(groups: G[], moved: string[][]): G[] {
  const place = (g: G) => {
    for (const refs of [...moved].reverse()) {
      const i = refs.findIndex((r) => g.lines.some((l) => l.ref === r));
      if (i >= 0) return i;
    }
    return g.lines.find((l) => l.function_order != null)?.function_order ?? Number.MAX_SAFE_INTEGER;
  };
  return groups.map((g) => [place(g), g] as const).sort((a, b) => a[0] - b[0]).map(([, g]) => g);
}

/** {@code list} with {@code item} where {@code target} was: after it when it comes from above, before it when from below. */
export function movedTo<T>(list: T[], item: T, target: T): T[] {
  const to = list.indexOf(target);
  if (to < 0 || !list.includes(item)) return list;
  const out = list.filter((x) => x !== item);
  out.splice(to, 0, item);
  return out;
}

const JIRAS = " · Jira's plan: it does not stop the push, changing it here does";

/**
 * The marks of each line, by its ref: the problems on the line (or, for its PIC, on its row's slot, and on every line of the row
 * for a slot none of them has) and the days its PIC is over the working hours. A removed step has no PIC mark; a removed or closed
 * one no day warning.
 */
export function lineMarks(v: DetailPlanView): Record<string, LineMarks> {
  const open = new Map(v.rows.filter((r) => !r.pushed_at).map((r) => [r.id, r]));
  const slots = rowSlots(v.lines);
  const byRef = new Map<string, DetailPlanView['issues']>();
  const byRow = new Map<number, DetailPlanView['issues']>();
  for (const issue of v.issues) {
    if (issue.ref != null) append(byRef, issue.ref, issue);
    else if (issue.row_id != null) append(byRow, issue.row_id, issue);
  }
  const overByMember = new Map<string, DetailPlanView['over_day']>();
  for (const day of v.over_day) append(overByMember, day.member_id, day);
  const out: Record<string, LineMarks> = {};
  for (const l of v.lines) {
    const slot = l.issue_key == null && l.pic_slot ? SLOT[l.pic_slot] ?? null : null;
    const row = l.row_id == null ? undefined : open.get(l.row_id);
    const pic = (slot && row ? row[slot] : l.pic_id) ?? '';
    const on = (field: string) => (byRef.get(l.ref) ?? []).filter((i) => i.field === field).map((i) => i.message);
    out[l.ref] = {
      pic: l.pic_slot && !l.removed && l.row_id != null ? picIssues(byRow.get(l.row_id) ?? [], l, slots).map((i) => i.message) : [],
      notYet: sends(l) ? on('not_yet') : [],
      notYetJira: sends(l) ? [] : on('not_yet').map((m) => m + JIRAS),
      order: sends(l) ? on('order') : [],
      orderJira: sends(l) ? [] : on('order').map((m) => m + JIRAS),
      overDay: l.removed || l.closed ? [] : overByMember.get(pic) ?? [],
    };
  }
  return out;
}
