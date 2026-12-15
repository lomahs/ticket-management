package tracker.domain.devices;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.Test;

import tracker.domain.devices.Borrowings.Action;

class BorrowingsTest {
    static Device device(@Nullable LocalDate expires, boolean hidden) {
        return new Device(1, "A-001", "iPhone 15", 1, "Apple", "18.1", "", DeviceSource.CUSTOMER, LocalDate.parse("2026-10-01"),
                expires, ProjectRef.anken("PAY-1100"), 1, null, List.of(), hidden);
    }

    static final Device D = device(LocalDate.parse("2026-12-31"), false);

    static LocalDateTime t(String s) {
        return LocalDateTime.parse(s);
    }

    static Borrowing b(long id, long device, BorrowingStatus st, String from, String to) {
        return new Borrowing(id, device, "an", ProjectRef.own(3), t(from), t(to), st, "an", "2026-10-01T00:00:00Z", null, null, null, null, "");
    }

    static void refused(Runnable r, String field) {
        assertThatThrownBy(r::run).isInstanceOf(DeviceRuleError.class).extracting(e -> ((DeviceRuleError) e).field()).isEqualTo(field);
    }

    @Test
    void borrowingMustFitTheSourceDates() {
        refused(() -> Borrowings.checkRequest(D, ProjectRef.own(3), t("2026-09-30T09:00"), t("2026-10-02T09:00")), "from");
        refused(() -> Borrowings.checkRequest(D, ProjectRef.own(3), t("2026-12-30T09:00"), t("2027-01-01T09:00")), "to");
        Borrowings.checkRequest(D, ProjectRef.own(3), t("2026-10-01T09:00"), t("2026-12-31T18:00"));
        Borrowings.checkRequest(device(null, false), ProjectRef.own(3), t("2026-10-01T09:00"), t("2027-06-01T09:00"));
    }

    @Test
    void fromMustBeBeforeTo() {
        refused(() -> Borrowings.checkRequest(D, ProjectRef.own(3), t("2026-10-05T09:00"), t("2026-10-05T09:00")), "to");
        refused(() -> Borrowings.checkRequest(D, ProjectRef.own(3), t("2026-10-05T09:00"), t("2026-10-04T09:00")), "to");
    }

    @Test
    void aRequestIsForAnotherProject() {
        refused(() -> Borrowings.checkRequest(D, ProjectRef.anken("PAY-1100"), t("2026-10-05T09:00"), t("2026-10-06T09:00")), "project");
        Borrowings.checkRequest(D, ProjectRef.anken("PAY-1300"), t("2026-10-05T09:00"), t("2026-10-06T09:00"));
    }

    @Test
    void hiddenDeviceTakesNoRequest() {
        refused(() -> Borrowings.checkRequest(device(null, true), ProjectRef.own(3), t("2026-10-05T09:00"), t("2026-10-06T09:00")), "device_id");
    }

    @Test
    void overlapIsBetweenAcceptedOrHandedOverOnly() {
        Borrowing x = b(1, 1, BorrowingStatus.PENDING, "2026-10-05T10:00", "2026-10-05T12:00");
        assertThat(Borrowings.overlaps(x, List.of(b(2, 1, BorrowingStatus.ACCEPTED, "2026-10-05T11:00", "2026-10-05T13:00")))).isTrue();
        assertThat(Borrowings.overlaps(x, List.of(b(2, 1, BorrowingStatus.HANDED_OVER, "2026-10-05T09:00", "2026-10-05T10:30")))).isTrue();
        for (BorrowingStatus st : List.of(BorrowingStatus.PENDING, BorrowingStatus.REJECTED, BorrowingStatus.CANCELLED, BorrowingStatus.RETURNED)) {
            assertThat(Borrowings.overlaps(x, List.of(b(2, 1, st, "2026-10-05T11:00", "2026-10-05T13:00")))).as(st.value()).isFalse();
        }
        assertThat(Borrowings.overlaps(x, List.of(b(2, 1, BorrowingStatus.ACCEPTED, "2026-10-05T12:00", "2026-10-05T14:00")))).isFalse();
        assertThat(Borrowings.overlaps(x, List.of(b(2, 9, BorrowingStatus.ACCEPTED, "2026-10-05T11:00", "2026-10-05T13:00")))).isFalse();
        // a borrowing never overlaps itself
        assertThat(Borrowings.overlaps(x, List.of(b(1, 1, BorrowingStatus.ACCEPTED, "2026-10-05T10:00", "2026-10-05T12:00")))).isFalse();
    }

    @Test
    void transitions() {
        assertThat(Borrowings.next(BorrowingStatus.PENDING, Action.ACCEPT)).isEqualTo(BorrowingStatus.ACCEPTED);
        assertThat(Borrowings.next(BorrowingStatus.PENDING, Action.REJECT)).isEqualTo(BorrowingStatus.REJECTED);
        assertThat(Borrowings.next(BorrowingStatus.PENDING, Action.CANCEL)).isEqualTo(BorrowingStatus.CANCELLED);
        assertThat(Borrowings.next(BorrowingStatus.ACCEPTED, Action.HAND_OVER)).isEqualTo(BorrowingStatus.HANDED_OVER);
        assertThat(Borrowings.next(BorrowingStatus.ACCEPTED, Action.CANCEL)).isEqualTo(BorrowingStatus.CANCELLED);
        assertThat(Borrowings.next(BorrowingStatus.HANDED_OVER, Action.RETURN)).isEqualTo(BorrowingStatus.RETURNED);
        refused(() -> Borrowings.next(BorrowingStatus.RETURNED, Action.CANCEL), "status");
        refused(() -> Borrowings.next(BorrowingStatus.HANDED_OVER, Action.CANCEL), "status");
        refused(() -> Borrowings.next(BorrowingStatus.PENDING, Action.RETURN), "status");
        refused(() -> Borrowings.next(BorrowingStatus.ACCEPTED, Action.ACCEPT), "status");
    }

    @Test
    void overdueOnlyWhenHandedOverPastTo() {
        Borrowing out = b(1, 1, BorrowingStatus.HANDED_OVER, "2026-10-05T09:00", "2026-10-06T18:00");
        assertThat(Borrowings.overdue(out, t("2026-10-06T18:01"))).isTrue();
        assertThat(Borrowings.overdue(out, t("2026-10-06T18:00"))).isFalse();
        assertThat(Borrowings.overdue(b(1, 1, BorrowingStatus.ACCEPTED, "2026-10-05T09:00", "2026-10-06T18:00"), t("2026-10-07T09:00"))).isFalse();
    }

    @Test
    void projectRefIsOneOfTheTwo() {
        assertThatThrownBy(() -> new ProjectRef(null, null)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new ProjectRef("PAY-1100", 3L)).isInstanceOf(IllegalArgumentException.class);
        assertThat(ProjectRef.anken("PAY-1100")).isEqualTo(new ProjectRef("PAY-1100", null));
    }
}
