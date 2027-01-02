import { z } from 'zod';

/**
 * `date`: a captured day (none: today, live); `phase`: the phase group picked in Process (none: all phases), which the header,
 * the burndown and the Function overview follow. A group overrides the switcher, with an optional single member.
 */
export const dailySearch = z.object({
  group: z.coerce.number().int().positive().optional().catch(undefined),
  epic: z.string().min(1).optional().catch(undefined),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined),
  phase: z.string().optional().catch(undefined),
});
