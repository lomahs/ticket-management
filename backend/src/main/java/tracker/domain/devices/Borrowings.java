package tracker.domain.devices;

import java.time.LocalDateTime;
import java.util.List;

/** The rules of borrowing a device: what a request may ask, the flow, overlaps and Overdue. */
public final class Borrowings {
    private Borrowings() {
    }

    public enum Action { ACCEPT, REJECT, HAND_OVER, RETURN, CANCEL }

    /**
     * A request is for another project than the device's responsible one, from before to, within [import date, expiry date] of its
     * source (no expiry date, no end limit), and never for a hidden device.
     */
    public static void checkRequest(Device d, ProjectRef project, LocalDateTime from, LocalDateTime to) {
        if (d.hidden()) {
            throw new DeviceRuleError("This device was deleted", "device_id");
        }
        if (project.equals(d.responsible())) {
            throw new DeviceRuleError("A request lends the device to another project than its responsible one", "project");
        }
        if (!from.isBefore(to)) {
            throw new DeviceRuleError("The return must be after the borrow", "to");
        }
        if (from.toLocalDate().isBefore(d.importedOn())) {
            throw new DeviceRuleError("The device is imported on " + d.importedOn(), "from");
        }
        if (d.expiresOn() != null && to.toLocalDate().isAfter(d.expiresOn())) {
            throw new DeviceRuleError("The device expires on " + d.expiresOn(), "to");
        }
    }

    /** Whether another accepted or handed-over borrowing of the same device shares some time with {@code b}. */
    public static boolean overlaps(Borrowing b, List<Borrowing> others) {
        return others.stream().filter(o -> o.id() != b.id() && o.deviceId() == b.deviceId())
                .filter(o -> o.status() == BorrowingStatus.ACCEPTED || o.status() == BorrowingStatus.HANDED_OVER)
                .anyMatch(o -> o.from().isBefore(b.to()) && b.from().isBefore(o.to()));
    }

    /** The status an action leads to; an action the status does not allow is refused. */
    public static BorrowingStatus next(BorrowingStatus from, Action a) {
        BorrowingStatus to = switch (from) {
            case PENDING -> switch (a) {
                case ACCEPT -> BorrowingStatus.ACCEPTED;
                case REJECT -> BorrowingStatus.REJECTED;
                case CANCEL -> BorrowingStatus.CANCELLED;
                default -> null;
            };
            case ACCEPTED -> switch (a) {
                case HAND_OVER -> BorrowingStatus.HANDED_OVER;
                case CANCEL -> BorrowingStatus.CANCELLED;
                default -> null;
            };
            case HANDED_OVER -> a == Action.RETURN ? BorrowingStatus.RETURNED : null;
            default -> null;
        };
        if (to == null) {
            throw new DeviceRuleError("This borrowing is " + from.value().replace('_', ' '), "status");
        }
        return to;
    }

    /** Handed over and past its expected return date-time. */
    public static boolean overdue(Borrowing b, LocalDateTime now) {
        return b.status() == BorrowingStatus.HANDED_OVER && now.isAfter(b.to());
    }
}
