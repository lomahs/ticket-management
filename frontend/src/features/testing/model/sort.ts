/** A table's sort: a column key and a direction. */
export type SortDir = 'asc' | 'desc';
export interface SortBy<K extends string = string> { key: K; dir: SortDir }

/** Numbers by value; text in natural order ("TC_2" before "TC_10"). */
export const compare = (a: string | number, b: string | number) =>
  typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true });

/** A stable sort of a copy by one value. */
export function sortBy<T>(list: T[], value: (x: T) => string | number, dir: SortDir): T[] {
  const k = dir === 'asc' ? 1 : -1;
  return [...list].sort((a, b) => k * compare(value(a), value(b)));
}
