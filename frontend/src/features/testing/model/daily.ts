import type { Schemas } from '../../../shared/api/types';

/** Daily's filters; unset: no filter. Dates are ISO and inclusive. */
export interface DailyFilter { file?: number; device?: string; pic?: string; from?: string; to?: string }

export interface DailyDevice { device: string; byDay: Record<string, number>; total: number }
export interface DailyGroup { fileId: number; byDay: Record<string, number>; total: number; plan: Record<string, number>; devices: DailyDevice[] }

const add = (m: Record<string, number>, k: string, n: number) => { m[k] = (m[k] ?? 0) + n; };

/**
 * Executed cases per file × device × day, a file's row adding up its devices. The plan of the day (cases to test, per file) is
 * kept except for one PIC or one device, since the plan is per file. Days: every day with a count or a plan, in the range.
 */
export function pivot(rows: Schemas['DailyRow'][], plan: Schemas['PlanCell'][], f: DailyFilter) {
  const inRange = (d: string) => (!f.from || d >= f.from) && (!f.to || d <= f.to);
  const shownPlan = !f.pic && !f.device;
  const kept = rows.filter((r) => (f.file == null || r.file_id === f.file) && (!f.device || r.device === f.device) && (!f.pic || r.pic === f.pic) && inRange(r.date));
  const cells = shownPlan ? plan.filter((p) => (f.file == null || p.file_id === f.file) && inRange(p.date) && p.cases > 0) : [];
  const groups = new Map<number, DailyGroup>();
  const group = (fileId: number) => {
    let g = groups.get(fileId);
    if (!g) groups.set(fileId, (g = { fileId, byDay: {}, total: 0, plan: {}, devices: [] }));
    return g;
  };
  const byDay: Record<string, number> = {};
  for (const r of kept) {
    const g = group(r.file_id);
    add(g.byDay, r.date, r.executed);
    g.total += r.executed;
    let d = g.devices.find((x) => x.device === r.device);
    if (!d) g.devices.push((d = { device: r.device, byDay: {}, total: 0 }));
    add(d.byDay, r.date, r.executed);
    d.total += r.executed;
    add(byDay, r.date, r.executed);
  }
  const planByDay: Record<string, number> = {};
  for (const p of cells) {
    add(group(p.file_id).plan, p.date, p.cases);
    add(planByDay, p.date, p.cases);
  }
  for (const g of groups.values()) g.devices.sort((a, b) => a.device.localeCompare(b.device, undefined, { numeric: true }));
  const days = [...new Set([...Object.keys(byDay), ...Object.keys(planByDay)])].sort();
  return { days, groups: [...groups.values()].sort((a, b) => a.fileId - b.fileId), byDay, planByDay, plan: shownPlan };
}
