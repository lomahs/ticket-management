import { Icon } from '../../../shared/ds';

/** A borrowing past its expected return and not returned. */
export const OverdueChip = () => <span className="dv-chip dv-overdue"><Icon name="alarm-clock" size={12} />Overdue</span>;

/** A device past the expiry date of its source. */
export const ExpiredChip = () => <span className="dv-chip dv-expired"><Icon name="triangle-alert" size={12} />Expired</span>;
