import type { Schemas } from '../../../shared/api/types';
import { ymd } from '../../../shared/format/dates';
import { sortBy, type SortBy } from './sort';

/** Daily's filters; unset: no filter. Dates are ISO and inclusive. */
export interface DailyFilter { phase?: string; file?: number; device?: string; pic?: string; from?: string; to?: string }

/** Cases of a row by status, counted total and executions (OK, NG, NG-OK). */
export interface DailyCounts { counts: Record<string, number>; total: number; executed: number }
/** One device and PIC of a file on a day. */
export interface DailyLeaf extends DailyCounts { device: string; pic: string }
/** A file on a day; plan: its cases planned that day (none when the plan is hidden or the file has none). */
export interface DailyFile extends DailyCounts { fileId: number; plan?: number; rows: DailyLeaf[] }
/** A day: its files and its PICs. */
export interface DailyDate extends DailyCounts { date: string; plan?: number; pics: number; files: DailyFile[] }

const add = (m: Record<string, number>, k: string, n: number) => { m[k] = (m[k] ?? 0) + n; };
const empty = (): DailyCounts => ({ counts: {}, total: 0, executed: 0 });
const take = (to: DailyCounts, from: DailyCounts) => {
  for (const [k, n] of Object.entries(from.counts)) add(to.counts, k, n);
  to.total += from.total;
  to.executed += from.executed;
};
const byText = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

/** Group with raw values first. A plan smaller than half a hundredth has no visible target. */
export const roundedPlan = (n: number) => Math.round(n * 100) / 100;

/**
 * Daily's figures: per day, per file, per device and PIC, with each file's plan of the day. The plan is kept except for one
 * PIC or one device, since the plan is per file. Days (the bars): every day with a count or a plan, in the range, oldest first.
 * Dates (the table and its totals): the same, less the days after today that have only a plan.
 */
export function pivot(rows: Schemas['DailyRow'][], plan: Schemas['PlanCell'][], f: DailyFilter, today?: string, statuses: Schemas['Status'][] = []) {
  const excluded = new Set(statuses.filter((s) => s.excluded).map((s) => s.key));
  const inRange = (d: string) => (!f.from || d >= f.from) && (!f.to || d <= f.to);
  const shownPlan = !f.pic && !f.device;
  const kept = rows.filter((r) => (f.file == null || r.file_id === f.file) && (!f.device || r.device === f.device) && (!f.pic || r.pic === f.pic) && inRange(r.date));
  const cells = shownPlan ? plan.filter((p) => (f.file == null || p.file_id === f.file) && inRange(p.date) && p.cases > 0) : [];

  const days = new Map<string, Map<number, DailyFile>>();
  const file = (date: string, fileId: number) => {
    let d = days.get(date);
    if (!d) days.set(date, (d = new Map()));
    let x = d.get(fileId);
    if (!x) d.set(fileId, (x = { fileId, ...empty(), rows: [] }));
    return x;
  };
  const byDay: Record<string, number> = {};
  for (const r of kept) {
    const x = file(r.date, r.file_id);
    const leaf: DailyLeaf = { device: r.device, pic: r.pic, counts: { ...r.counts }, executed: r.executed,
      total: Object.entries(r.counts).reduce((a, [k, n]) => excluded.has(k) ? a : a + n, 0) };
    x.rows.push(leaf);
    take(x, leaf);
    add(byDay, r.date, r.executed);
  }
  const planByDay: Record<string, number> = {};
  for (const p of cells) {
    const x = file(p.date, p.file_id);
    x.plan = (x.plan ?? 0) + p.cases;
    add(planByDay, p.date, p.cases);
  }

  for (const [date, files] of days) {
    if (!roundedPlan(planByDay[date] ?? 0)) delete planByDay[date];
    for (const [id, x] of files) {
      if (x.plan != null && !roundedPlan(x.plan)) {
        delete x.plan;
        if (!x.rows.length) files.delete(id);
      }
    }
    if (!files.size && !planByDay[date]) days.delete(date);
  }

  const all = [...days.keys()].sort();
  const dates: DailyDate[] = all.filter((date) => !today || date <= today || [...days.get(date)!.values()].some((x) => x.rows.length)).map((date) => {
    const files = [...days.get(date)!.values()].sort((a, b) => a.fileId - b.fileId);
    const day: DailyDate = { date, ...empty(), pics: 0, files };
    const pics = new Set<string>();
    for (const x of files) {
      x.rows.sort((a, b) => byText(a.device, b.device) || byText(a.pic, b.pic));
      x.rows.forEach((r) => { if (r.pic) pics.add(r.pic); });
      take(day, x);
    }
    day.plan = planByDay[date];
    day.pics = pics.size;
    return day;
  });

  const totals = { ...empty(), plan: undefined as number | undefined, pics: new Set(kept.map((r) => r.pic).filter(Boolean)).size };
  for (const d of dates) {
    take(totals, d);
    if (d.plan != null) totals.plan = (totals.plan ?? 0) + d.plan;
  }
  return { days: all, dates, totals, byDay, planByDay, plan: shownPlan };
}

/** A Daily column: the day, file, device or PIC, a count (total, executed, a status as `s:` and its key) or the plan. */
export type DailyKey = 'date' | 'file' | 'device' | 'pic' | 'total' | 'executed' | 'plan' | `s:${string}`;

/**
 * The tree sorted by a column. Date sorts the days, file the files of each day, device and PIC the rows of each file (the
 * days then newest first); a number sorts every level by it.
 */
export function sortDaily(dates: DailyDate[], sort: SortBy<DailyKey>, nameOf: (fileId: number) => string): DailyDate[] {
  const { key, dir } = sort;
  const num = (x: DailyCounts & { plan?: number }): number => {
    if (key === 'total') return x.total;
    if (key === 'executed') return x.executed;
    if (key === 'plan') return x.plan ?? -1;
    return key.startsWith('s:') ? x.counts[key.slice(2)] ?? 0 : 0;
  };
  const text = !['date', 'file', 'device', 'pic'].includes(key) ? null : key;
  const days = text === 'date' ? sortBy(dates, (d) => d.date, dir) : text ? sortBy(dates, (d) => d.date, 'desc') : sortBy(dates, num, dir);
  return days.map((d) => ({
    ...d,
    files: (text === 'file' ? sortBy(d.files, (x) => nameOf(x.fileId), dir) : text ? d.files : sortBy(d.files, num, dir)).map((x) => ({
      ...x,
      rows: text === 'device' ? sortBy(x.rows, (r) => r.device, dir) : text === 'pic' ? sortBy(x.rows, (r) => r.pic, dir) : text ? x.rows : sortBy(x.rows, num, dir),
    })),
  }));
}

/** The statuses Copy takes, in its column order. */
const COPIED = ['OK', 'NG', 'NG-OK', 'Pending', 'Cancel'];

/**
 * Daily's table for Excel: a header, then a row per day, file and PIC in the table's order. Copy has no device column, so a
 * PIC's devices are added up. A row with none of the copied figures (only Out Of Scope cases) is left out; a status the
 * settings no longer have is blank.
 */
export function copyRows(dates: DailyDate[], statuses: Schemas['Status'][], nameOf: (fileId: number) => string): (string | number)[][] {
  const keys = COPIED.map((c) => (statuses.find((s) => s.key === c) ?? statuses.find((s) => s.label === c))?.key);
  const rows: (string | number)[][] = [['Date', 'File', 'PIC', 'Total', ...COPIED]];
  for (const day of dates) {
    for (const file of day.files) {
      const byPic = new Map<string, DailyCounts>();
      for (const leaf of file.rows) {
        const sum = byPic.get(leaf.pic) ?? empty();
        take(sum, leaf);
        byPic.set(leaf.pic, sum);
      }
      for (const [pic, x] of byPic) {
        const counts = keys.map((k) => (k == null ? '' : x.counts[k] ?? 0));
        if (x.total || counts.some(Boolean)) rows.push([ymd(day.date), nameOf(file.fileId), pic, x.total, ...counts]);
      }
    }
  }
  return rows;
}
