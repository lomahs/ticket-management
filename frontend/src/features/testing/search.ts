import { z } from 'zod';

const fileId = z.coerce.number().int().positive().optional().catch(undefined);
const words = z.array(z.string()).optional().catch(undefined);
/** One test phase (spec 2026-12-13, rule 9): unset for every phase. */
const phase = z.string().min(1).optional().catch(undefined);

const report = { group: fileId, epic: z.string().min(1).optional().catch(undefined), phase };
type ReportContext = { anken?: string; group?: number; epic?: string; phase?: string };

/** Carry only the report context across Testing. Workbook filters belong to their source page. */
export function reportContext({ anken, group, epic, phase }: ReportContext): ReportContext {
  return { anken, phase, ...(group && { group, epic }) };
}

/** Reset the current history entry only. File's id identifies its workbook even after leaving a group. */
export function testingReloadUrl(href: string, navigation?: string): string {
  if (navigation !== 'reload') return href;
  const url = new URL(href, 'https://app.invalid');
  const path = url.pathname.replace(/\/+$/, '');
  if (path !== '/testing' && !path.startsWith('/testing/')) return href;
  const params = url.searchParams;
  if (!['group', 'epic', 'phase'].some((key) => params.has(key))) return href;
  if (params.has('group') && ['/testing', '/testing/daily', '/testing/detail'].includes(path)) {
    for (const key of ['file', 'sheet', 'pic', 'device', 'family', 'phased']) params.delete(key);
  }
  for (const key of ['group', 'epic', 'phase']) params.delete(key);
  return url.pathname + url.search + url.hash;
}

/** In scope, Out scope or All cases (2026-12-20). Unset: All. Missing reason counts In Scope cases whatever the choice. */
export const reach = z.enum(['all', 'in', 'out']).optional().catch(undefined);
export type Reach = 'in' | 'all' | 'out';
const rowMode = z.enum(['split', 'family', 'combined']).optional().catch(undefined);
const perPage = z.enum(['5', '10', 'all']).optional().catch(undefined);
const fileState = z.enum(['done', 'wip', 'nys']).optional().catch(undefined);
/**
 * Summary: `file` narrows the figures to one test case file (the Function matrix chip links here). Each of the In scope and
 * Out scope tables has its own: how a file is listed (`inRows`, `outRows`; unset, combined), rows per page (`inPer`,
 * `outPer`; unset, 10), the scope groups it shows (`inScopes`, `outScopes`; unset, every group of the table) and the files
 * of one state only (`inState`, `outState`: done, wip or nys; unset, every file).
 */
export const summarySearch = z.object({
  ...report,
  file: fileId, inRows: rowMode, outRows: rowMode, inPer: perPage, outPer: perPage, inScopes: words, outScopes: words, inState: fileState, outState: fileState,
});
/** Burndown: `file` draws one linked file; without it, every linked file of the anken. */
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined);
/** Daily: one file, device or tester (`pic`: the plan is then hidden) and a range of days. */
export const testDailySearch = z.object({
  ...report,
  file: fileId, device: z.string().optional().catch(undefined), pic: z.string().optional().catch(undefined), from: day, to: day,
});
/**
 * Detail: the cases of these status keys (unset: the statuses to review; empty: every status) and scope groups (unset: the
 * groups that count), of one file, device or device type.
 */
export const testDetailSearch = z.object({
  ...report,
  missing: z.enum(['reason', 'data']).optional().catch(undefined),
  phased: z.boolean().optional().catch(undefined),
  sheet: z.union([z.string().min(1), z.array(z.string()).min(1)]).optional().catch(undefined),
  status: words, scope: words, file: fileId, device: z.string().optional().catch(undefined), family: z.string().optional().catch(undefined),
  reach,
});
const choice = z.string().min(1).optional().catch(undefined);
/** Scope applies to the whole file. Sheet and grouping belong to Case count alone. */
export const testFileSearch = z.object({
  ...report,
  file: fileId, scope: choice, status: choice, sheet: choice,
  by: z.enum(['scope', 'device']).optional().catch(undefined),
  /** Open work shows only the cases missing a reason or missing data (2026-12-20). */
  missing: z.enum(['reason', 'data']).optional().catch(undefined),
  reach,
});

/** Config: which setting is open. */
export const testConfigSearch = z.object({
  ...report,
  tab: z.enum(['result_status', 'scope_groups', 'device_groups', 'sheet_labels', 'groups']).optional().catch(undefined),
});

export const testToolSearch = z.object({
  ...report,
  view: z.enum(['folder', 'missing', 'untracked']).optional().catch(undefined),
  q: z.string().optional().catch(undefined),
  attention: z.boolean().optional().catch(undefined),
});
