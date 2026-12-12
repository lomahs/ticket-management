import type { Schemas } from '../../../shared/api/types';

type Row = Schemas['SummaryRow'];
type Status = Schemas['Status'];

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
