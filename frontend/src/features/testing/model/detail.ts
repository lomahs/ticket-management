import type { Schemas } from '../../../shared/api/types';
import { fileName } from './file';

type Case = Schemas['CaseRow'];

/**
 * The Detail filters besides the statuses (those are asked of the server). Unset: no filter. `scopes`: the groups shown;
 * `reach`: In Scope cases, the others, or all.
 */
export interface CaseFilter {
  reach?: 'all' | 'in' | 'out'; scopes?: string[] | null; file?: number; sheet?: string | string[]; device?: string; family?: string; pic?: string; from?: string; to?: string; q?: string;
}

export function filterCases(cases: Case[], f: CaseFilter): Case[] {
  const q = f.q?.trim().toLowerCase();
  const sheets = Array.isArray(f.sheet) ? new Set(f.sheet) : undefined;
  return cases.filter((c) =>
    (!f.scopes || f.scopes.includes(c.scope_group))
    && (!f.reach || f.reach === 'all' || c.in_scope === (f.reach === 'in'))
    && (f.file == null || c.file_id === f.file)
    && (!f.sheet || (sheets ? sheets.has(c.sheet) : c.sheet === f.sheet))
    && (!f.device || c.device === f.device)
    && (!f.family || c.family === f.family)
    && (!f.pic || c.pic === f.pic)
    && (!f.from || (!!c.test_date && c.test_date >= f.from))
    && (!f.to || (!!c.test_date && c.test_date <= f.to))
    && (!q || [c.case_no, c.sheet, c.device, c.scope, c.result, c.pic, c.ticket_id, c.note].some((v) => v.toLowerCase().includes(q))));
}

export type CaseKey = 'file_id' | 'sheet' | 'device' | 'case_no' | 'scope' | 'status' | 'test_date' | 'pic' | 'ticket_id' | 'note';

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Sorted on one column, numbers in number order ("2" before "10"); blanks last either way; ties keep their order. */
export function sortCases(cases: Case[], key: CaseKey, dir: 'asc' | 'desc', files?: ReadonlyMap<number, string>): Case[] {
  const names = key === 'file_id' && files ? new Map([...files].map(([id, path]) => [id, fileName(path)])) : null;
  const text = (c: Case) => {
    if (names) return names.get(c.file_id) ?? String(c.file_id);
    const v = c[key];
    return v == null ? '' : String(v);
  };
  const sign = dir === 'asc' ? 1 : -1;
  return [...cases].sort((a, b) => {
    const x = text(a);
    const y = text(b);
    if (!x || !y) return x === y ? 0 : x ? -1 : 1;
    return sign * collator.compare(x, y);
  });
}
