import type { Schemas } from '../../../shared/api/types';
import { sortBy, type SortBy } from './sort';

type Row = Schemas['SummaryRow'];
type Status = Schemas['Status'];

/** The ids of the files of one phase; null for every phase (spec 2026-12-13, rules 2 and 9). */
export function filesOfPhase(files: Schemas['FileInfo'][], phase: string | undefined, epic?: string): Set<number> | null {
  return phase || epic ? new Set(files.filter((f) => (!phase || f.phase === phase) && (!epic || f.epic === epic)).map((f) => f.id)) : null;
}

/** The Summary of one phase: its files and their rows only; the whole Summary for every phase. */
export function ofPhase(v: Schemas['SummaryView'], phase: string | undefined, epic?: string): Schemas['SummaryView'] {
  const ids = filesOfPhase(v.files, phase, epic);
  return ids ? { ...v, files: v.files.filter((f) => ids.has(f.id)), rows: v.rows.filter((r) => ids.has(r.file_id)) } : v;
}

type Scope = Pick<Schemas['Group'], 'key' | 'label'>;

/** Availability includes excluded statuses. Only the counted total is used when one exists. */
export function scopeSelection(configured: Scope[], rows: Row[], selection?: string[]) {
  const counts = new Map<string, { total: number; cases: number }>();
  for (const row of rows) {
    const sum = counts.get(row.scope_group) ?? { total: 0, cases: 0 };
    sum.total += row.total;
    sum.cases += Object.values(row.counts).reduce((n, count) => n + count, 0);
    counts.set(row.scope_group, sum);
  }
  const groups = configured.flatMap(({ key, label }) => {
    const sum = counts.get(key);
    return sum?.cases ? [{ key, label, count: sum.total || sum.cases }] : [];
  });
  const keys = groups.map((g) => g.key);
  const picked = keys.filter((key) => selection?.includes(key));
  return { groups, picked, effective: picked.length ? picked : keys };
}

/** How the Summary lists a file: one row per device, per device type (family) or one row for the whole file. */
export type RowMode = 'split' | 'family' | 'combined';

/**
 * The Summary rows of a mode: rows of one scope group and file that share a device (split), a family or nothing (combined)
 * are added up. Sums do not change across modes. A combined row has no device or family; a family row's device is its family.
 * Test items are joined, not added: an item tested on two devices is one item of the combined row.
 */
export function groupRows(rows: Row[], mode: RowMode): Row[] {
  const out = new Map<string, Row>();
  for (const r of rows) {
    const k = `${r.scope_group}\u0000${r.file_id}\u0000${mode === 'split' ? r.device : mode === 'family' ? r.family : ''}`;
    const have = out.get(k);
    if (!have) {
      out.set(k, mode === 'split' ? { ...r, counts: { ...r.counts } }
        : { ...r, device: mode === 'family' ? r.family : '', family: mode === 'family' ? r.family : '', counts: { ...r.counts } });
      continue;
    }
    have.total += r.total;
    if (r.items.length) have.items = [...new Set([...have.items, ...r.items])].sort((a, b) => a - b);
    for (const [s, n] of Object.entries(r.counts)) have.counts[s] = (have.counts[s] ?? 0) + n;
  }
  return [...out.values()];
}

/** Test items (a row of a sheet, its cases on every device) with a counted case over the rows, each counted once. */
export function itemCount(rows: Row[]): number {
  const seen = new Set<string>();
  for (const r of rows) for (const i of r.items) seen.add(`${r.file_id}:${i}`);
  return seen.size;
}

/** Counted: not an excluded status. Worked: counted and no longer remaining (Cancel with a PIC included). */
export const counted = (s: Status) => !s.excluded;
export const worked = (s: Status) => counted(s) && !s.remaining && !s.empty;

/** The Summary card: the cases of the groups that count (not excluded), in all and per status, for every file or one. */
export function statusTotals(view: Schemas['SummaryView'], fileId?: number): { total: number; counts: Record<string, number> } {
  const excluded = new Set(view.scopes.filter((g) => g.excluded).map((g) => g.key));
  const out = { total: 0, counts: {} as Record<string, number> };
  for (const r of view.rows) {
    if (excluded.has(r.scope_group) || (fileId != null && r.file_id !== fileId)) continue;
    out.total += r.total;
    for (const [k, n] of Object.entries(r.counts)) out.counts[k] = (out.counts[k] ?? 0) + n;
  }
  return out;
}

/** Where a file stands in the Summary: every counted case done, some still to do, or none run yet. */
export type FileState = 'done' | 'wip' | 'nys';

/**
 * The state of each file from its counted cases (an excluded status, such as Out Of Scope or Other, left out), over the given
 * rows: NYS when every case is still empty (not yet run), Done when none is left to do (no Pending, no NYS), else WIP.
 */
export function fileStates(rows: Row[], statuses: Status[]): Map<number, FileState> {
  const per = new Map<number, { n: number; left: number; empty: number }>();
  for (const r of rows) {
    const f = per.get(r.file_id) ?? { n: 0, left: 0, empty: 0 };
    for (const s of statuses) {
      const k = r.counts[s.key] ?? 0;
      if (!k || s.excluded) continue;
      f.n += k;
      if (s.remaining || s.empty) f.left += k;
      if (s.empty) f.empty += k;
    }
    per.set(r.file_id, f);
  }
  return new Map([...per].map(([id, f]) => [id, f.empty === f.n ? 'nys' : f.left === 0 ? 'done' : 'wip']));
}

/** The cases of a row with an executed status (OK, NG, NG-OK). */
export const executedOf = (r: { counts: Record<string, number> }, statuses: Status[]) =>
  statuses.filter((s) => counted(s) && s.executed).reduce((a, s) => a + (r.counts[s.key] ?? 0), 0);

/** A Summary column: the file, the device, the test items, the total, a status (`s:` and its key) or the executed share. */
export type SummaryKey = 'file' | 'device' | 'items' | 'total' | 'executed' | `s:${string}`;

/**
 * The rows sorted by a column (as they come when unsorted); executed sorts by its share of the row's total. The device column
 * sorts by `deviceOf` when given (a combined row: its file's device count), else by the device name.
 */
export function sortSummary(rows: Row[], sort: SortBy<SummaryKey> | null, nameOf: (fileId: number) => string, statuses: Status[],
  deviceOf?: (r: Row) => string | number): Row[] {
  if (!sort) return rows;
  const { key } = sort;
  return sortBy(rows, (r) => {
    if (key === 'file') return nameOf(r.file_id);
    if (key === 'device') return deviceOf ? deviceOf(r) : r.device;
    if (key === 'items') return r.items.length;
    if (key === 'total') return r.total;
    if (key === 'executed') return r.total ? executedOf(r, statuses) / r.total : 0;
    return r.counts[key.slice(2)] ?? 0;
  }, sort.dir);
}
