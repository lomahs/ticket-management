import { describe, expect, it } from 'vitest';
import type { DetailPlanView, MatrixLine } from '../features/planning/detail/api';
import { hoursByDay, inOrder, lineMarks, matrixIndex, movedTo, withTyped } from '../features/planning/detail/matrixModel';

type Cell = MatrixLine['cells'][number];

/** A line of the matrix, as the plan sends it: `est` hours to plan, `cells` planned. */
const line = (ref: string, est: number, cells: Cell[], over: Partial<MatrixLine> = {}): MatrixLine => {
  const planned = cells.reduce((a, c) => a + c.hours, 0);
  return {
    ref, row_id: null, task_key: 'PAY-1102', required_slots: [], linked_row_id: null, issue_key: null, phase: 'ITA', subphase: 'Create test case', function: 'Login', step: 'create',
    summary: ref, pic_id: null, pic_slot: null, reporter_id: null, total_h: est, spent_h: 0, planned_h: planned, not_yet_h: est - planned,
    plan_estimate_h: est, plan_h: planned, plan_not_yet_h: est - planned, actual_remaining_h: null, start: null, end: null, cells, logged: [],
    closed: false, pending: false, out_of_order: false, removed: false, edited: false, function_order: null, cancelled: false, ...over,
  };
};
const view = (lines: MatrixLine[], over: Partial<DetailPlanView> = {}) => ({ lines, rows: [], issues: [], over_day: [], ...over }) as unknown as DetailPlanView;

describe('matrix model', () => {
  it('indexes linked and local steps together and keeps Jira steps of pushed rows separate', () => {
    const local = line('1:balr', 1, [], { row_id: 1, step: 'balr' });
    const linked = line('PAY-1', 2, [], { issue_key: 'PAY-1', linked_row_id: 1 });
    const pushed = line('PAY-2', 3, [], { issue_key: 'PAY-2', linked_row_id: 2 });
    const rows = [{ id: 1, phase: 'ITA' }, { id: 2, phase: 'ITA', pushed_at: '2026-10-01' }] as DetailPlanView['rows'];
    const index = matrixIndex(view([local, linked, pushed], { rows }));
    expect(index.linesByRow.get(1)).toEqual([linked, local]);
    expect(index.jiraByPhase.get('ITA')).toEqual([pushed]);
    expect(index.openById.has(2)).toBe(false);
  });

  it('shares each member’s day warnings across their open lines', () => {
    const v = view(['a', 'b'].map((ref) => line(ref, 1, [], { pic_id: 'an' })), {
      over_day: [{ member_id: 'an', date: 'd1', planned_h: 9, limit_h: 8 }],
    });
    const marks = lineMarks(v);
    expect(marks.a.overDay).toBe(marks.b.overDay);
  });

  it('orders functions as dragged, the ones never ordered last, an order not saved yet first', () => {
    const fn = (ref: string, at: number | null) => ({ lines: [line(ref, 1, [], { function_order: at })] });
    const names = (gs: { lines: MatrixLine[] }[]) => gs.map((g) => g.lines[0].ref).join('');
    const gs = [fn('n', null), fn('b', 1), fn('a', 0), fn('m', null)];
    expect(names(inOrder(gs, []))).toBe('abnm');
    expect(names(inOrder(gs, [['m', 'a', 'n', 'b'], ['b', 'm', 'a', 'n']]))).toBe('bman'); // the last one wins
  });

  it('puts a function where the other one was', () => {
    expect(movedTo(['a', 'b', 'c', 'd'], 'a', 'c')).toEqual(['b', 'c', 'a', 'd']);
    expect(movedTo(['a', 'b', 'c', 'd'], 'd', 'b')).toEqual(['a', 'd', 'b', 'c']);
    expect(movedTo(['a', 'b'], 'a', 'z')).toEqual(['a', 'b']);
  });

  it('sums the hours of a day', () => {
    expect(hoursByDay([{ day: 'd1', hours: 2, auto: true }, { day: 'd1', hours: 1.5, auto: false }, { day: 'd2', hours: 1, auto: true }]))
      .toEqual(new Map([['d1', 3.5], ['d2', 1]]));
  });

  it('lays typed cells over the plan and keeps what did not change', () => {
    const v = view([line('a', 8, [{ day: 'd1', hours: 2, auto: true }]), line('b', 4, [])]);
    const t = withTyped(v, [{ ref: 'a', day: 'd1', hours: 5 }, { ref: 'a', day: 'd2', hours: 1 }]);
    expect(t.lines[0].cells).toEqual([{ day: 'd1', hours: 5, auto: false }, { day: 'd2', hours: 1, auto: false }]);
    expect([t.lines[0].plan_h, t.lines[0].plan_not_yet_h]).toEqual([6, 2]);
    expect(t.lines[1]).toBe(v.lines[1]);
    expect(v.lines[0].cells).toEqual([{ day: 'd1', hours: 2, auto: true }]); // the plan itself is left as it is
  });

  it('clears a day typed 0 and lets the last entry win', () => {
    const v = view([line('a', 8, [{ day: 'd1', hours: 2, auto: true }])]);
    expect(withTyped(v, [{ ref: 'a', day: 'd1', hours: 3 }, { ref: 'a', day: 'd1', hours: 0 }]).lines[0].cells).toEqual([]);
  });

  it('returns the plan itself when nothing is typed for its lines', () => {
    const v = view([line('a', 8, [])]);
    expect(withTyped(v, [])).toBe(v);
    expect(withTyped(v, [{ ref: 'gone', day: 'd1', hours: 2 }])).toBe(v);
  });

  it('marks a slot no step has as its PIC on every step of its row', () => {
    const row = { id: 1, ba_id: 'an', bal_id: null, jm_id: null, pushed_at: null };
    const create = line('1:create', 8, [], { row_id: 1, pic_slot: 'ba' });
    const run = line('1:fixb', 1, [], { row_id: 1, pic_slot: 'ba' });
    const v = view([create, run], { rows: [row] as unknown as DetailPlanView['rows'],
      issues: [{ row_id: 1, ref: null, field: 'pic_bal', message: 'pick a BAL', detail: 'pick a BAL' }] });
    const m = lineMarks(v);
    expect(m['1:create'].pic).toEqual(['pick a BAL']); // the BAL has a share of Create only
    expect(m['1:fixb'].pic).toEqual(['pick a BAL']);
  });

  it('puts each problem and day warning on its line', () => {
    const row = { id: 1, ba_id: 'an', bal_id: 'minh', jm_id: null, pushed_at: null };
    const create = line('1:create', 8, [], { row_id: 1, pic_slot: 'ba' });
    const review = line('1:balr', 2, [], { row_id: 1, pic_slot: 'bal' });
    const jira = line('PAY-9', 4, [], { issue_key: 'PAY-9', pic_id: 'binh', pic_slot: null });
    const removed = line('1:fixb', 1, [], { row_id: 1, pic_slot: 'ba', removed: true });
    const v = view([create, review, jira, removed], {
      rows: [row] as unknown as DetailPlanView['rows'],
      issues: [
        { row_id: null, ref: '1:create', field: 'not_yet', message: '8h not planned yet', detail: '8h not planned yet' },
        { row_id: null, ref: 'PAY-9', field: 'order', message: 'out of order', detail: 'out of order' },
        { row_id: null, ref: 'PAY-9', field: 'not_yet', message: '1h not planned yet', detail: '1h not planned yet' },
        { row_id: 1, ref: null, field: 'pic_bal', message: 'pick a BAL', detail: 'pick a BAL' },
        { row_id: 1, ref: null, field: 'task', message: 'choose a Task', detail: 'choose a Task' },
      ],
      over_day: [{ member_id: 'an', date: 'd1', planned_h: 9, limit_h: 8 }, { member_id: 'binh', date: 'd2', planned_h: 9, limit_h: 8 }],
    });
    const m = lineMarks(v);
    const jiras = " · Jira's plan: it does not stop the push, changing it here does";
    expect(m['1:create']).toEqual({ pic: [], notYet: ['8h not planned yet'], notYetJira: [], order: [], orderJira: [], overDay: [v.over_day[0]] });
    expect(m['1:balr']).toEqual({ pic: ['pick a BAL'], notYet: [], notYetJira: [], order: [], orderJira: [], overDay: [] });
    // a sub-task in Jira not changed here: the push does not send it, so what is wrong on it is a warning
    expect(m['PAY-9']).toEqual({ pic: [], notYet: [], order: [], overDay: [v.over_day[1]],
      notYetJira: [`1h not planned yet${jiras}`], orderJira: [`out of order${jiras}`] });
    expect(m['1:fixb']).toEqual({ pic: [], notYet: [], notYetJira: [], order: [], orderJira: [], overDay: [] }); // a removed step: nothing to fix on it
  });
});
