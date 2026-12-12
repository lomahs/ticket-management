import { z } from 'zod';

const fileId = z.coerce.number().int().positive().optional().catch(undefined);

/** Summary: `file` narrows the figures to one test case file (the Function matrix chip links here). */
export const summarySearch = z.object({ file: fileId });
/** Burndown: `file` draws one linked file; without it, every linked file of the anken. */
export const testBurndownSearch = z.object({ file: fileId });
/** Daily: `pic` shows one tester's columns. */
export const testDailySearch = z.object({ pic: z.string().optional().catch(undefined), file: fileId });
/** Detail: the cases of these status keys (none: every status), of one file. */
export const testDetailSearch = z.object({ status: z.array(z.string()).optional().catch(undefined), file: fileId });
/** Config: which of the four settings is open. */
export const testConfigSearch = z.object({
  tab: z.enum(['result_status', 'scope_groups', 'device_groups', 'sheet_labels']).optional().catch(undefined),
});
