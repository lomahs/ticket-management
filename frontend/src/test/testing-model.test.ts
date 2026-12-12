import { describe, expect, it } from 'vitest';
import { filterCases, sortCases } from '../features/testing/model/detail';
import { pivot } from '../features/testing/model/daily';
import { groupRows } from '../features/testing/model/summary';
import type { Schemas } from '../shared/api/types';

const sr = (file_id: number, device: string, family: string, counts: Record<string, number>, scope_group = 'FPT'): Schemas['SummaryRow'] =>
  ({ scope_group, file_id, device, family, counts, total: Object.values(counts).reduce((a, b) => a + b, 0) });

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

  const c = (over: Partial<Schemas['CaseRow']>): Schemas['CaseRow'] => ({
    file_id: 7, sheet: 'Login', device: 'iPhone 15', family: 'iPhone', row: 3, case_no: '1', scope: 'FPT', scope_group: 'FPT',
    status: 'NG', result: 'NG', test_date: '2026-10-05', pic: 'Lan', ticket_id: '', note: '', ...over,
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

  const dr = (file_id: number, device: string, date: string, pic: string, executed: number): Schemas['DailyRow'] =>
    ({ file_id, device, date, pic, executed, counts: { OK: executed } });
  const daily = [dr(7, 'iPhone 15', '2026-10-05', 'Lan', 3), dr(7, 'iPad Air', '2026-10-05', 'Lan', 2), dr(7, 'iPhone 15', '2026-10-06', 'Huy', 4),
    dr(8, 'iPhone 15', '2026-10-06', 'Lan', 1)];
  const plan = ['2026-10-05', '2026-10-06', '2026-10-07'].map((date) => ({ file_id: 7, date, cases: 5 }));

  it('pivotSumsDevicesIntoTheFileRow', () => {
    const p = pivot(daily, plan, {});
    expect(p.days).toEqual(['2026-10-05', '2026-10-06', '2026-10-07']);
    expect(p.plan).toBe(true);
    const f7 = p.groups.find((g) => g.fileId === 7)!;
    expect(f7.byDay).toEqual({ '2026-10-05': 5, '2026-10-06': 4 });
    expect(f7.total).toBe(9);
    expect(f7.plan).toEqual({ '2026-10-05': 5, '2026-10-06': 5, '2026-10-07': 5 });
    expect(f7.devices.map((d) => [d.device, d.total])).toEqual([['iPad Air', 2], ['iPhone 15', 7]]);
    expect(p.groups.find((g) => g.fileId === 8)!.plan).toEqual({});
    expect(p.byDay).toEqual({ '2026-10-05': 5, '2026-10-06': 5 });
    expect(p.planByDay).toEqual({ '2026-10-05': 5, '2026-10-06': 5, '2026-10-07': 5 });
  });

  it('drops the plan for one PIC and keeps the days in the range', () => {
    const p = pivot(daily, plan, { pic: 'Lan', from: '2026-10-05', to: '2026-10-06' });
    expect(p.plan).toBe(false);
    expect(p.days).toEqual(['2026-10-05', '2026-10-06']);
    expect(p.groups.map((g) => [g.fileId, g.total])).toEqual([[7, 5], [8, 1]]);
    expect(p.planByDay).toEqual({});
    expect(pivot(daily, plan, { file: 8 }).days).toEqual(['2026-10-06']);
  });

  it('drops the plan for one device, since the plan is per file', () => {
    const p = pivot(daily, plan, { device: 'iPhone' });
    expect(p.plan).toBe(false);
    expect(p.planByDay).toEqual({});
  });
});
