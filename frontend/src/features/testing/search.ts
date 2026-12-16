import { z } from 'zod';

const fileId = z.coerce.number().int().positive().optional().catch(undefined);
const words = z.array(z.string()).optional().catch(undefined);
/** One test phase (spec 2026-12-13, rule 9): only the files linked to its Execute Task; unset, every phase. */
const phase = z.string().min(1).optional().catch(undefined);

/** Summary: `file` narrows the figures to one test case file (the Function matrix chip links here); `rows` how a file is listed. */
export const summarySearch = z.object({
  phase, file: fileId, rows: z.enum(['split', 'family', 'combined']).optional().catch(undefined),
  /** Files per page of each scope table; unset, 10. */
  per: z.enum(['5', '10', 'all']).optional().catch(undefined),
});
/** Burndown: `file` draws one linked file; without it, every linked file of the anken. */
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined);
/** Daily: one file, device or tester (`pic`: the plan is then hidden) and a range of days. */
export const testDailySearch = z.object({
  phase, file: fileId, device: z.string().optional().catch(undefined), pic: z.string().optional().catch(undefined), from: day, to: day,
});
/**
 * Detail: the cases of these status keys (unset: the statuses to review; empty: every status) and scope groups (unset: the
 * groups that count), of one file, device or device type.
 */
export const testDetailSearch = z.object({
  phase, status: words, scope: words, file: fileId, device: z.string().optional().catch(undefined), family: z.string().optional().catch(undefined),
});
/** Config: which of the four settings is open. */
export const testConfigSearch = z.object({
  tab: z.enum(['result_status', 'scope_groups', 'device_groups', 'sheet_labels']).optional().catch(undefined),
});

export const testToolSearch = z.object({
  view: z.enum(['folder', 'missing', 'untracked']).optional().catch(undefined),
  attention: z.boolean().optional().catch(undefined),
});
