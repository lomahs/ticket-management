import { z } from 'zod';

const fileId = z.coerce.number().int().positive().optional().catch(undefined);
const words = z.array(z.string()).optional().catch(undefined);

/** Summary: `file` narrows the figures to one test case file (the Function matrix chip links here); `rows` how a file is listed. */
export const summarySearch = z.object({ file: fileId, rows: z.enum(['split', 'family', 'combined']).optional().catch(undefined) });
/** Burndown: `file` draws one linked file; without it, every linked file of the anken. */
export const testBurndownSearch = z.object({ file: fileId });
/** Daily: `pic` shows one tester's columns. */
export const testDailySearch = z.object({ pic: z.string().optional().catch(undefined), file: fileId });
/**
 * Detail: the cases of these status keys (unset: the statuses to review; empty: every status) and scope groups (unset: the
 * groups that count), of one file, device or device type.
 */
export const testDetailSearch = z.object({
  status: words, scope: words, file: fileId, device: z.string().optional().catch(undefined), family: z.string().optional().catch(undefined),
});
/** Config: which of the four settings is open. */
export const testConfigSearch = z.object({
  tab: z.enum(['result_status', 'scope_groups', 'device_groups', 'sheet_labels']).optional().catch(undefined),
});
