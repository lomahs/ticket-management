import type { Catalog, ProjectRef } from '../api';

const p2 = (n: number) => String(n).padStart(2, '0');

/**
 * `2026-10-06T18:00:00` → `2026-10-06 18:00`. An instant (`…Z` or with an offset, as `requested_at` and `decided_at` are) is shown in
 * local time; a borrowing's own times are local already.
 */
export function dateTime(s?: string | null): string {
  if (!s) return '';
  if (!/(Z|[+-]\d{2}:\d{2})$/.test(s)) return s.slice(0, 16).replace('T', ' ');
  const d = new Date(s);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

/** A project: the anken key, or the name of a project of the list. */
export function projectLabel(p: ProjectRef | null | undefined, c: Catalog | undefined): string {
  if (!p) return '';
  if (p.epic) return p.epic;
  return c?.projects.find((x) => x.id === p.project_id)?.name ?? `#${p.project_id}`;
}

/** The value of a project in a select: `epic:KEY` or `project:ID`. */
export const projectValue = (p: ProjectRef | null | undefined) => (!p ? '' : p.epic ? `epic:${p.epic}` : `project:${p.project_id}`);

export function parseProject(v: string): ProjectRef | null {
  if (v.startsWith('epic:')) return { epic: v.slice(5), project_id: null };
  if (v.startsWith('project:')) return { epic: null, project_id: Number(v.slice(8)) };
  return null;
}

/**
 * The anken and the projects of the list, as select options, grouped. `keep` is the current value: an anken the viewer does not
 * see is still offered, so an edit can keep it.
 */
export function projectOptions(c: Catalog | undefined, exclude?: ProjectRef | null, keep?: ProjectRef | null) {
  const skip = projectValue(exclude);
  const kept = keep?.epic && !(c?.anken ?? []).some((a) => a.key === keep.epic) ? [{ key: keep.epic, title: '' }] : [];
  return [
    ...[...(c?.anken ?? []), ...kept].map((a) => ({ value: `epic:${a.key}`, label: a.title ? `${a.key} · ${a.title}` : a.key, group: 'Anken' })),
    ...(c?.projects ?? []).map((p) => ({ value: `project:${p.id}`, label: p.name, group: 'Projects' })),
  ].filter((o) => o.value !== skip);
}

export const SOURCE_LABEL = { admin: 'Admin', customer: 'Customer' } as const;

export const STATUS_LABEL = {
  pending: 'Waiting', accepted: 'Accepted', rejected: 'Rejected', cancelled: 'Cancelled', handed_over: 'Borrowed', returned: 'Returned',
} as const;
