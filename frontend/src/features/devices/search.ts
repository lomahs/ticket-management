import { z } from 'zod';

/** Filters of the Devices list. */
export const devicesSearch = z.object({
  type: z.coerce.number().int().optional().catch(undefined),
  source: z.enum(['admin', 'customer']).optional().catch(undefined),
  project: z.coerce.number().int().optional().catch(undefined),
  q: z.string().optional().catch(undefined),
});
