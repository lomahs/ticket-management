import type { Schemas } from '../../../shared/api/types';
import type { Reach } from '../search';

type Row = Schemas['FileSheetRow'];
type Figures = Pick<Row, 'total' | 'counts'>;
export type SheetFigures = Figures & { sheet: string };
export type Breakdown = 'scope' | 'device';

/** Add the supplied totals so excluded statuses keep their own columns without entering Total. */
function add(sum: Figures, row: Figures) {
  sum.total += row.total;
  for (const [key, count] of Object.entries(row.counts)) sum.counts[key] = (sum.counts[key] ?? 0) + count;
}

export function sumRows(rows: Figures[]) {
  const sum: Figures = { total: 0, counts: {} };
  for (const row of rows) add(sum, row);
  return sum;
}

export function bySheet(rows: Row[]) {
  const sheets = new Map<string, SheetFigures>();
  for (const row of rows) {
    const sum = sheets.get(row.sheet) ?? { sheet: row.sheet, total: 0, counts: {} };
    add(sum, row);
    sheets.set(row.sheet, sum);
  }
  return [...sheets.values()];
}

export function caseCounts(rows: Row[], by: Breakdown, sheet?: string) {
  const groups = new Map<string, { sheet: string; value: string; total: number }>();
  for (const row of rows) {
    if (sheet && sheet !== row.sheet) continue;
    const value = by === 'scope' ? row.scope_group : row.device;
    const key = JSON.stringify([row.sheet, value]);
    const group = groups.get(key) ?? { sheet: row.sheet, value, total: 0 };
    group.total += row.total;
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** Missing reason (2026-12-20): an In Scope case whose status needs a reason, with neither a Ticket ID nor a Note. */
export function lacksReason(c: Schemas['CaseRow'], needsReason: string[]) {
  return c.in_scope && needsReason.includes(c.status) && !c.ticket_id.trim() && !c.note.trim();
}

/** In scope, Out scope or All. */
export const inReach = (c: Schemas['CaseRow'], reach: Reach) => reach === 'all' || c.in_scope === (reach === 'in');

/** The choices of the In scope / Out scope switch. */
export const REACH: [Reach, string][] = [['all', 'All'], ['in', 'In scope'], ['out', 'Out scope']];

/** Keep the original relative path for workbook actions and tooltips. */
export const fileName = (path: string) => path.slice(path.lastIndexOf('/') + 1);
