import { z } from 'zod';

/**
 * Planning › Detail plan: the anken, whether the Done lines show, whether the matrix shows every column (Planned, Start, End and
 * Actual remaining besides the step, PIC, Plan Estimation and Not yet plan), and whether the effort per member is folded.
 */
export const detailSearch = z.object({
  anken: z.string().optional().catch(undefined),
  done: z.boolean().optional().catch(undefined),
  cols: z.boolean().optional().catch(undefined),
  effort: z.literal('folded').optional().catch(undefined),
});

export const planningSearch = z.object({
  start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined),
  weeks: z.coerce.number().pipe(z.union([z.literal(1), z.literal(2)])).optional().catch(undefined),
  hide: z.string().optional().catch(undefined),
  /** a sub-task key: the function it is a step of is open in the side panel */
  fn: z.string().min(1).optional().catch(undefined),
});
