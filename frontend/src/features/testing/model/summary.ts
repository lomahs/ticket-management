import type { Schemas } from '../../../shared/api/types';
import { sortBy, type SortBy } from './sort';

type Row = Schemas['SummaryRow'];
type Status = Schemas['Status'];

/** The ids of the files of one phase; null for every phase (spec 2026-12-13, rules 2 and 9). */
export function filesOfPhase(files: Schemas['FileInfo'][], phase: string | undefined): Set<number> | null {
  return phase ? new Set(files.filter((f) => f.phase === phase).map((f) => f.id)) : null;
}

/** The Summary of one phase: its files and their rows only; the whole Summary for every phase. */
export function ofPhase(v: Schemas['SummaryView'], phase: string | undefined): Schemas['SummaryView'] {
  const ids = filesOfPhase(v.files, phase);
  return ids ? { ...v, files: v.files.filter((f) => ids.has(f.id)), rows: v.rows.filter((r) => ids.has(r.file_id)) } : v;
}

/** How the Summary lists a file: one row per device, per device type (family) or one row for the whole file. */
export type RowMode = 'split' | 'family' | 'combined';

/**
 * The Summary rows of a mode: rows of one scope group and file that share a device (split), a family or nothing (combined)
 * are added up. Sums do not change across modes. A combined row has no device or family; a family row's device is its family.
 */
export function groupRows(rows: Row[], mode: RowMode): Row[] {
  if (mode === 'split') return rows;
  const out = new Map<string, Row>();
  for (const r of rows) {
    const k = `${r.scope_group}\u0000${r.file_id}\u0000${mode === 'family' ? r.family : ''}`;
    const have = out.get(k);
    if (!have) {
      out.set(k, { ...r, device: mode === 'family' ? r.family : '', family: mode === 'family' ? r.family : '', counts: { ...r.counts } });
      continue;
    }
    have.total += r.total;
    for (const [s, n] of Object.entries(r.counts)) have.counts[s] = (have.counts[s] ?? 0) + n;
  }
  return [...out.values()];
}

/** Counted: not an excluded status. Worked: counted and no longer remaining (Cancel with a PIC included). */
export const counted = (s: Status) => !s.excluded;
export const worked = (s: Status) => counted(s) && !s.remaining && !s.empty;

export interface Totals { total: number; worked: number; executed: number; remaining: number; review: number; issues: { status: Status; count: number }[] }

/** The KPI strip: the rows of the groups that count (not excluded), added up. */
export function totals(view: Schemas['SummaryView'], fileId?: number): Totals {
  const excluded = new Set(view.scopes.filter((g) => g.excluded).map((g) => g.key));
  const rows = view.rows.filter((r) => !excluded.has(r.scope_group) && (fileId == null || r.file_id === fileId));
  const sum = (pick: (s: Status) => boolean) => rows.reduce((a, r) => a + view.statuses.filter(pick).reduce((b, s) => b + (r.counts[s.key] ?? 0), 0), 0);
  return {
    total: rows.reduce((a, r) => a + r.total, 0),
    worked: sum(worked),
    executed: sum((s) => s.executed),
    remaining: sum((s) => counted(s) && (s.remaining || s.empty)),
    review: sum((s) => counted(s) && s.review),
    issues: view.statuses.filter((s) => s.issue).map((s) => ({ status: s, count: sum((x) => x.key === s.key) })),
  };
}

/** The cases of a row with an executed status (OK, NG, NG-OK). */
export const executedOf = (r: { counts: Record<string, number> }, statuses: Status[]) =>
  statuses.filter((s) => s.executed).reduce((a, s) => a + (r.counts[s.key] ?? 0), 0);

/** A Summary column: the file, the device, the total, a status (`s:` and its key) or the executed share. */
export type SummaryKey = 'file' | 'device' | 'total' | 'executed' | `s:${string}`;

/** The rows sorted by a column (as they come when unsorted); executed sorts by its share of the row's total. */
export function sortSummary(rows: Row[], sort: SortBy<SummaryKey> | null, nameOf: (fileId: number) => string, statuses: Status[]): Row[] {
  if (!sort) return rows;
  const { key } = sort;
  return sortBy(rows, (r) => {
    if (key === 'file') return nameOf(r.file_id);
    if (key === 'device') return r.device;
    if (key === 'total') return r.total;
    if (key === 'executed') return r.total ? executedOf(r, statuses) / r.total : 0;
    return r.counts[key.slice(2)] ?? 0;
  }, sort.dir);
}
