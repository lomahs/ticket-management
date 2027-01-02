import { testingReloadUrl } from '../features/testing/search';
import { describe, expect, it } from 'vitest';
import { filterCases, sortCases } from '../features/testing/model/detail';
import { copyRows, pivot, sortDaily } from '../features/testing/model/daily';
import { scopeSelection, executedOf, ofPhase, fileStates, groupRows, itemCount, sortSummary, statusTotals } from '../features/testing/model/summary';
import { releaseSummary, statuses } from './fixtures/testing';
import type { Schemas } from '../shared/api/types';
import { excelText } from '../shared/clipboard';

const sr = (file_id: number, device: string, family: string, counts: Record<string, number>, scope_group = 'FPT', items: number[] = []): Schemas['SummaryRow'] =>
  ({ scope_group, file_id, device, family, counts, total: Object.values(counts).reduce((a, b) => a + b, 0), items });

const rows = [
  sr(1, 'iPhone 15', 'iPhone', { OK: 3, NG: 1, NYS: 2 }),
  sr(1, 'iPhone SE', 'iPhone', { OK: 1, NG: 0, NYS: 4 }),
  sr(1, 'iPad Air', 'iPad', { OK: 2, NG: 2, NYS: 0 }),
  sr(2, 'iPhone 15', 'iPhone', { OK: 5, NG: 0, NYS: 1 }),
  sr(1, 'iPhone 15', 'iPhone', { OK: 1, NG: 0, NYS: 0 }, 'JP'),
];

const sums = (list: Schemas['SummaryRow'][]) => ({
  total: list.reduce((a, r) => a + r.total, 0),
  OK: list.reduce((a, r) => a + (r.counts.OK ?? 0), 0),
  NG: list.reduce((a, r) => a + (r.counts.NG ?? 0), 0),
});

describe('Testing models', () => {
  it('resets report context only for a Testing reload and keeps workbook identity', () => {
    const url = '/testing/detail?anken=A&group=12&epic=B&phase=P&file=7&pic=Lan&sheet=S&device=D&family=F&phased=true&ticket=T#here';
    expect(testingReloadUrl(url, 'reload')).toBe('/testing/detail?anken=A&ticket=T#here');
    expect(testingReloadUrl(url, 'navigate')).toBe(url);
    expect(testingReloadUrl(url, 'back_forward')).toBe(url);
    expect(testingReloadUrl('/testing/file?group=1&file=7&sheet=S&phase=P', 'reload')).toBe('/testing/file?file=7&sheet=S');
    expect(testingReloadUrl('/testing?phase=P&file=7', 'reload')).toBe('/testing?file=7');
    expect(testingReloadUrl('/testing/tool?group=2&q=word&attention=true', 'reload')).toBe('/testing/tool?q=word&attention=true');
    expect(testingReloadUrl('/testing-other?phase=P', 'reload')).toBe('/testing-other?phase=P');
  });

  it('uses available scopes before narrowing and includes groups with only excluded statuses', () => {
    const groups = releaseSummary.scopes.filter((g) => !g.excluded);
    const data = [...rows, { ...sr(1, 'iPad', 'iPad', { OOS: 3 }, 'JM'), total: 0 }];
    expect(scopeSelection(groups, data, ['JM', 'gone']).picked).toEqual(['JM']);
    expect(scopeSelection(groups, data, []).groups.map((g) => [g.key, g.count])).toEqual([['FPT', 21], ['JM', 3]]);
    expect(scopeSelection(groups, [...rows, sr(1, 'iPad', 'iPad', { OK: 0 }, 'JM')], ['JM']).effective).toEqual(['FPT']);
  });

  it('filters by file owner and phase while recomputing group totals and distinct items', () => {
    const v = releaseSummary as Schemas['SummaryView'];
    expect(statusTotals(ofPhase(v, undefined, 'PAY-1100')).total).toBe(30);
    expect(statusTotals(ofPhase(v, 'ITA', 'PAY-1300')).total).toBe(0);
    expect(statusTotals(v).total).toBe(42);
    expect(executedOf(statusTotals(v), statuses)).toBe(30);
    expect(itemCount(v.rows.filter((r) => r.scope_group === 'FPT'))).toBe(32);
  });

  it('adds up each status over the scope groups that count, for every file or one', () => {
    const view = {
      statuses, files: [], phases: [],
      scopes: [{ key: 'FPT', label: 'FPT', excluded: false }, { key: 'JP', label: 'JP', excluded: true }],
      rows: [sr(1, 'iPhone 15', 'iPhone', { OK: 3, NG: 1 }), sr(2, 'iPad', 'iPad', { OK: 2, NYS: 4 }), sr(1, 'iPhone 15', 'iPhone', { OK: 9 }, 'JP')],
    } as unknown as Schemas['SummaryView'];
    expect(statusTotals(view)).toEqual({ total: 10, counts: { OK: 5, NG: 1, NYS: 4 } });
    expect(statusTotals(view, 1)).toEqual({ total: 4, counts: { OK: 3, NG: 1 } });
  });

  it('groupRowsKeepsTotals', () => {
    const split = groupRows(rows, 'split');
    const family = groupRows(rows, 'family');
    const combined = groupRows(rows, 'combined');
    expect(split).toHaveLength(5);
    expect(family.map((r) => `${r.scope_group}|${r.file_id}|${r.family}`)).toEqual(['FPT|1|iPhone', 'FPT|1|iPad', 'FPT|2|iPhone', 'JP|1|iPhone']);
    expect(family[0].counts).toEqual({ OK: 4, NG: 1, NYS: 6 });
    expect(combined.map((r) => `${r.scope_group}|${r.file_id}`)).toEqual(['FPT|1', 'FPT|2', 'JP|1']);
    expect(sums(split)).toEqual(sums(rows));
    expect(sums(family)).toEqual(sums(rows));
    expect(sums(combined)).toEqual(sums(rows));
  });

  it('joins test items across devices: an item tested on 4 devices is 1 item and 4 cases', () => {
    const four = ['iPhone 15', 'iPhone SE', 'iPad Air', 'iPad mini'].map((d) => sr(1, d, d.startsWith('iPad') ? 'iPad' : 'iPhone', { OK: 1 }, 'FPT', [0]));
    const more = [...four, sr(1, 'iPhone 15', 'iPhone', { OK: 1 }, 'FPT', [1]), sr(2, 'iPhone 15', 'iPhone', { OK: 1 }, 'FPT', [0])];
    const combined = groupRows(more, 'combined');
    expect(combined.map((r) => [r.file_id, r.total, r.items])).toEqual([[1, 5, [0, 1]], [2, 1, [0]]]);
    expect(groupRows(more, 'family').map((r) => [r.family, r.items])).toEqual([['iPhone', [0, 1]], ['iPad', [0]], ['iPhone', [0]]]);
    expect(groupRows(four, 'split').map((r) => r.items)).toEqual([[0], [0], [0], [0]]);
    expect(itemCount(four)).toBe(1);
    expect(itemCount(more)).toBe(3);
    expect(more[0].items).toEqual([0]); // the rows given are not changed
  });

  it('sorts Summary rows by a column, executed as a share of the total', () => {
    const list = groupRows(rows, 'split').filter((r) => r.scope_group === 'FPT');
    const name = (id: number) => (id === 1 ? 'B.xlsx' : 'A.xlsx');
    const key = (l: Schemas['SummaryRow'][]) => l.map((r) => `${r.file_id}|${r.device}`);
    expect(key(sortSummary(list, { key: 's:NG', dir: 'desc' }, name, statuses))).toEqual(['1|iPad Air', '1|iPhone 15', '1|iPhone SE', '2|iPhone 15']);
    expect(key(sortSummary(list, { key: 'file', dir: 'asc' }, name, statuses))[0]).toBe('2|iPhone 15');
    expect(key(sortSummary(list, { key: 'executed', dir: 'desc' }, name, statuses))).toEqual(['1|iPad Air', '2|iPhone 15', '1|iPhone 15', '1|iPhone SE']);
    expect(key(sortSummary(list, null, name, statuses))).toEqual(key(list));
  });

  const c = (over: Partial<Schemas['CaseRow']>): Schemas['CaseRow'] => ({
    file_id: 7, sheet: 'Login', device: 'iPhone 15', family: 'iPhone', row: 3, case_no: '1', scope: 'FPT', scope_group: 'FPT',
    status: 'NG', result: 'NG', test_date: '2026-10-05', pic: 'Lan', ticket_id: '', note: '', in_scope: true, missing_data: false, ...over,
  });

  it('filters cases by scope, device, PIC, dates and words', () => {
    const cases = [c({ case_no: '1' }), c({ case_no: '2', scope_group: 'JP' }), c({ case_no: '3', pic: 'Huy', test_date: '2026-10-07' }),
      c({ case_no: '4', note: 'Crash on login', test_date: null }), c({ case_no: '5', device: 'iPad Air', family: 'iPad' })];
    const no = (l: Schemas['CaseRow'][]) => l.map((x) => x.case_no);
    expect(no(filterCases(cases, { scopes: ['FPT'] }))).toEqual(['1', '3', '4', '5']);
    expect(no(filterCases(cases, { family: 'iPad' }))).toEqual(['5']);
    expect(no(filterCases(cases, { pic: 'Huy' }))).toEqual(['3']);
    expect(no(filterCases(cases, { from: '2026-10-06', to: '2026-10-07' }))).toEqual(['3']);
    expect(no(filterCases(cases, { q: 'crash' }))).toEqual(['4']);
  });

  it('sorts cases with numbers in order and blanks last', () => {
    const cases = [c({ case_no: '10' }), c({ case_no: '2' }), c({ case_no: '1', test_date: null })];
    expect(sortCases(cases, 'case_no', 'asc').map((x) => x.case_no)).toEqual(['1', '2', '10']);
    expect(sortCases(cases, 'test_date', 'asc').map((x) => x.case_no)).toEqual(['10', '2', '1']);
    expect(sortCases(cases, 'case_no', 'desc').map((x) => x.case_no)).toEqual(['10', '2', '1']);
  });

  it('sorts File by the displayed filename and preserves ties across folders', () => {
    const files = new Map([[1, 'a/Test10.xlsx'], [3, 'z/Test2.xlsx'], [2, 'b/Test2.xlsx']]);
    const rows = [1, 3, 2].map((file_id) => c({ file_id }));
    expect(sortCases(rows, 'file_id', 'asc', files).map((r) => r.file_id)).toEqual([3, 2, 1]);
    expect(sortCases(rows, 'file_id', 'desc', files).map((r) => r.file_id)).toEqual([1, 3, 2]);
  });

  const dr = (file_id: number, device: string, date: string, pic: string, executed: number): Schemas['DailyRow'] =>
    ({ file_id, device, date, pic, executed, counts: { OK: executed } });
  const daily = [dr(7, 'iPhone 15', '2026-10-05', 'Lan', 3), dr(7, 'iPad Air', '2026-10-05', 'Lan', 2), dr(7, 'iPhone 15', '2026-10-06', 'Huy', 4),
    dr(8, 'iPhone 15', '2026-10-06', 'Lan', 1)];
  const plan = ['2026-10-05', '2026-10-06', '2026-10-07'].map((date) => ({ file_id: 7, date, cases: 5 }));

  it('keeps excluded status columns out of every Daily total', () => {
    const p = pivot([{ ...daily[0], counts: { OK: 3, OOS: 1, Other: 2 } }], [], {}, undefined, statuses);
    const d = p.dates[0];
    for (const level of [d.files[0].rows[0], d.files[0], d, p.totals]) {
      expect(level.total).toBe(3);
      expect(level.counts).toEqual({ OK: 3, OOS: 1, Other: 2 });
    }
  });

  it('uses only counted executions in Summary', () => {
    const custom = statuses.map((s) => ({ ...s, excluded: s.key === 'OK' || s.excluded, remaining: false }));
    expect(executedOf({ counts: { OK: 2, NG: 1 } }, custom)).toBe(1);
  });

  it('treats an empty result as remaining even when the remaining flag is off', () => {
    const custom = statuses.map((s) => ({ ...s, remaining: false }));
    expect(fileStates([sr(7, 'iPhone', 'iPhone', { NG: 1, NYS: 1 })], custom).get(7)).toBe('wip');
  });

  it('hides plans that round to zero without rounding the raw values used in totals', () => {
    const tiny = { ...plan[0], cases: 0.003 };
    const p = pivot([daily[0]], [tiny, { ...tiny, date: plan[1].date }], {});
    expect(p.days).toEqual([tiny.date]);
    expect(p.planByDay).toEqual({});
    for (const level of [p.dates[0].files[0], p.dates[0], p.totals]) {
      expect(level.plan).toBeUndefined();
    }
    const boundary = pivot([], [{ ...tiny, cases: 0.005 }], {});
    expect(boundary.totals.plan).toBe(0.005);
    const sum = pivot([], [tiny, { ...tiny, file_id: 8 }], {});
    expect(sum.planByDay[tiny.date]).toBe(0.006);
    expect(sum.totals.plan).toBe(0.006);
  });

  it('builds the Daily tree: date, file, then device and PIC', () => {
    const p = pivot(daily, plan, {});
    expect(p.days).toEqual(['2026-10-05', '2026-10-06', '2026-10-07']);
    expect(p.plan).toBe(true);
    expect(p.byDay).toEqual({ '2026-10-05': 5, '2026-10-06': 5 });
    expect(p.planByDay).toEqual({ '2026-10-05': 5, '2026-10-06': 5, '2026-10-07': 5 });
    expect(p.dates.map((d) => [d.date, d.executed, d.plan, d.pics])).toEqual([
      ['2026-10-05', 5, 5, 1], ['2026-10-06', 5, 5, 2], ['2026-10-07', 0, 5, 0]]);
    expect(p.dates[0]).not.toHaveProperty('cumulative');
    const oct5 = p.dates[0];
    expect(oct5.files.map((f) => [f.fileId, f.total, f.plan])).toEqual([[7, 5, 5]]);
    expect(oct5.files[0].rows.map((r) => [r.device, r.pic, r.total])).toEqual([['iPad Air', 'Lan', 2], ['iPhone 15', 'Lan', 3]]);
    expect(p.dates[1].files.map((f) => [f.fileId, f.plan])).toEqual([[7, 5], [8, undefined]]);
    expect(p.dates[2].files.map((f) => [f.fileId, f.total, f.plan])).toEqual([[7, 0, 5]]);
    expect(p.totals).toMatchObject({ total: 10, executed: 10, plan: 15, pics: 2 });
  });

  it('leaves planned days after today out of the tree and its totals, but not out of the bars', () => {
    const p = pivot(daily, plan, {}, '2026-10-06');
    expect(p.dates.map((d) => d.date)).toEqual(['2026-10-05', '2026-10-06']);
    expect(p.totals.plan).toBe(10);
    expect(p.days).toEqual(['2026-10-05', '2026-10-06', '2026-10-07']);
  });

  it('sorts the Daily tree: newest day first by default, numbers at every level', () => {
    const p = pivot(daily, plan, {});
    const name = (id: number) => `F${id}`;
    expect(sortDaily(p.dates, { key: 'date', dir: 'desc' }, name).map((d) => d.date)).toEqual(['2026-10-07', '2026-10-06', '2026-10-05']);
    const byExec = sortDaily(p.dates, { key: 'executed', dir: 'desc' }, name);
    expect(byExec.map((d) => d.date)).toEqual(['2026-10-05', '2026-10-06', '2026-10-07']);
    expect(byExec[1].files.map((f) => f.fileId)).toEqual([7, 8]);
    const byPic = sortDaily(p.dates, { key: 'pic', dir: 'desc' }, name);
    expect(byPic.find((d) => d.date === '2026-10-05')!.files[0].rows.map((r) => r.device)).toEqual(['iPad Air', 'iPhone 15']);
    expect(sortDaily(p.dates, { key: 'device', dir: 'desc' }, name).find((d) => d.date === '2026-10-05')!.files[0].rows.map((r) => r.device))
      .toEqual(['iPhone 15', 'iPad Air']);
  });

  it('copies a row per day, file and PIC, with the devices of a PIC added up', () => {
    const name = (id: number) => `F${id}.xlsx`;
    const rows = [...daily, { ...dr(8, 'iPad Air', '2026-10-06', 'Lan', 0), counts: { NG: 1, 'NG-OK': 2, Pending: 3, Cancel: 4, OOS: 5 } },
      { ...dr(8, 'iPad Air', '2026-10-06', '', 0), counts: { OOS: 2 } }];
    const dates = sortDaily(pivot(rows, plan, {}, undefined, statuses).dates, { key: 'date', dir: 'desc' }, name);
    expect(copyRows(dates, statuses, name)).toEqual([
      ['Date', 'File', 'PIC', 'Total', 'OK', 'NG', 'NG-OK', 'Pending', 'Cancel'],
      ['2026/10/06', 'F7.xlsx', 'Huy', 4, 4, 0, 0, 0, 0],
      ['2026/10/06', 'F8.xlsx', 'Lan', 11, 1, 1, 2, 3, 4], // no row for the one with Out Of Scope cases only
      ['2026/10/05', 'F7.xlsx', 'Lan', 5, 5, 0, 0, 0, 0],
    ]);
    const renamed = statuses.filter((s) => s.key !== 'Cancel').map((s) => (s.key === 'OK' ? { ...s, key: 'PASS', label: 'OK' } : s));
    expect(copyRows(pivot([{ ...daily[0], counts: { PASS: 3 } }], [], {}).dates, renamed, name)[1])
      .toEqual(['2026/10/05', 'F7.xlsx', 'Lan', 3, 3, 0, 0, 0, '']);
  });

  it('writes cells as Excel reads them from the clipboard', () => {
    expect(excelText([['a', 1], ['b\tc', 'say "x"']])).toBe('a\t1\r\n"b\tc"\t"say ""x"""');
  });

  it('drops the plan for one PIC and keeps the days in the range', () => {
    const p = pivot(daily, plan, { pic: 'Lan', from: '2026-10-05', to: '2026-10-06' });
    expect(p.plan).toBe(false);
    expect(p.days).toEqual(['2026-10-05', '2026-10-06']);
    expect(p.dates.map((d) => [d.date, d.total, d.plan])).toEqual([['2026-10-05', 5, undefined], ['2026-10-06', 1, undefined]]);
    expect(p.planByDay).toEqual({});
    expect(pivot(daily, plan, { file: 8 }).days).toEqual(['2026-10-06']);
  });

  it('drops the plan for one device, since the plan is per file', () => {
    const p = pivot(daily, plan, { device: 'iPhone' });
    expect(p.plan).toBe(false);
    expect(p.planByDay).toEqual({});
  });
});
