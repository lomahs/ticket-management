import { dm } from '../../../shared/format/dates';
import type { DetailPlanView } from './api';

const days = (n: number) => `${n} day${Math.abs(n) === 1 ? '' : 's'}`;

type Check = DetailPlanView['checks'][number];

/** A phase against the master schedule: when the plan ends it, and how that compares with the master's End. */
export const checkText = (c: Check) => (c.plan_end
  ? `${c.phase} ends ${dm(c.plan_end)} · master ${dm(c.master_end)} · ${c.days_late > 0 ? days(c.days_late) + ' late' : c.days_late < 0 ? days(-c.days_late) + ' early' : 'on time'}`
  : `${c.phase}: nothing planned · master ends ${dm(c.master_end)}`);
