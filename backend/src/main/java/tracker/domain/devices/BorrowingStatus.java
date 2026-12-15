package tracker.domain.devices;

import tracker.domain.Values;

/** Where a borrowing is in its flow: Request → Accept / Reject → Handed over → Returned, or cancelled before hand-over. */
public enum BorrowingStatus {
    PENDING("pending"), ACCEPTED("accepted"), REJECTED("rejected"), CANCELLED("cancelled"), HANDED_OVER("handed_over"), RETURNED("returned");

    private final String value;

    BorrowingStatus(String value) {
        this.value = value;
    }

    public String value() {
        return value;
    }

    public static BorrowingStatus of(String value) {
        return Values.of(BorrowingStatus.class, value);
    }

    @Override
    public String toString() {
        return value;
    }
}
