package tracker.domain.devices;

import java.time.LocalDateTime;

import org.jspecify.annotations.Nullable;

/**
 * Another project's use of a device by one member.
 *
 * @param to          the expected return date-time
 * @param requestedBy the member id of who made the request (their e-mail when they have none)
 * @param returnedAt  the actual return date-time
 */
public record Borrowing(long id, long deviceId, String borrowerId, ProjectRef project, LocalDateTime from, LocalDateTime to,
                        BorrowingStatus status, String requestedBy, String requestedAt, @Nullable String decidedBy, @Nullable String decidedAt,
                        @Nullable LocalDateTime handedOverAt, @Nullable LocalDateTime returnedAt, String note) {

    public Borrowing with(BorrowingStatus s) {
        return new Borrowing(id, deviceId, borrowerId, project, from, to, s, requestedBy, requestedAt, decidedBy, decidedAt, handedOverAt,
                returnedAt, note);
    }
}
