package tracker.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;

import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.annotation.DirtiesContext;

import tracker.DemoTest;
import tracker.application.AppError.Conflict;
import tracker.application.AppError.Forbidden;
import tracker.application.AppError.Invalid;
import tracker.application.devices.BorrowingService;
import tracker.application.devices.BorrowingService.BorrowingIn;
import tracker.application.devices.BorrowingService.BorrowingRow;
import tracker.application.devices.DeviceService;
import tracker.application.devices.DeviceService.DeviceIn;
import tracker.domain.Role;
import tracker.domain.Viewer;
import tracker.domain.devices.BorrowingStatus;
import tracker.domain.devices.Borrowings.Action;
import tracker.domain.devices.DeviceSource;
import tracker.domain.devices.ProjectRef;
import tracker.domain.devices.TypeKind;

/** Borrowing a device: request, accept / reject, hand over, return, cancel; demo "today" = 2026-10-07. */
@DemoTest
@DirtiesContext
class BorrowingServiceTest {
    static final AtomicInteger N = new AtomicInteger();

    @Autowired
    DeviceService devices;
    @Autowired
    BorrowingService service;

    final Viewer pm = DeviceServiceTest.viewer("pmv", Role.PM);
    final Viewer an = DeviceServiceTest.viewer("an", Role.BA);
    final Viewer binh = DeviceServiceTest.viewer("binh", Role.BA);

    long device() {
        int n = N.incrementAndGet();
        devices.saveType(pm, null, "BS type " + n, TypeKind.OTHER);
        long type = devices.catalog(pm).types().stream().filter(t -> t.name().equals("BS type " + n)).findFirst().orElseThrow().id();
        devices.saveProject(pm, null, "BS project " + n);
        long project = devices.catalog(pm).projects().stream().filter(p -> p.name().equals("BS project " + n)).findFirst().orElseThrow().id();
        return devices.create(pm, new DeviceIn("BS-" + n, "Device " + n, type, "", null, "", DeviceSource.CUSTOMER, LocalDate.parse("2026-09-01"),
                null, ProjectRef.anken("PAY-1100"), project, null, List.of())).device().id();
    }

    static LocalDateTime t(String s) {
        return LocalDateTime.parse(s);
    }

    static BorrowingIn in(long device, @Nullable String borrower, String from, String to) {
        return new BorrowingIn(device, borrower, ProjectRef.anken("PAY-1300"), t(from), t(to), "");
    }

    @Test
    void fullFlow() {
        long d = device();
        BorrowingRow r = service.request(an, in(d, null, "2026-10-08T09:00", "2026-10-09T18:00"));
        assertThat(r.borrowing().status()).isEqualTo(BorrowingStatus.PENDING);
        assertThat(r.borrowing().borrowerId()).isEqualTo("an");
        long id = r.borrowing().id();
        assertThat(service.act(pm, id, Action.ACCEPT).borrowing().status()).isEqualTo(BorrowingStatus.ACCEPTED);
        BorrowingRow out = service.act(pm, id, Action.HAND_OVER);
        assertThat(out.borrowing().status()).isEqualTo(BorrowingStatus.HANDED_OVER);
        assertThat(out.borrowing().handedOverAt()).isNotNull();
        assertThat(devices.devices(an)).filteredOn(x -> x.device().id() == d).singleElement()
                .satisfies(x -> assertThat(x.open()).isNotNull());
        BorrowingRow back = service.act(pm, id, Action.RETURN);
        assertThat(back.borrowing().status()).isEqualTo(BorrowingStatus.RETURNED);
        assertThat(back.borrowing().returnedAt()).isNotNull();
        assertThat(back.borrowing().decidedBy()).isEqualTo("pmv");
    }

    @Test
    void acceptRefusesAnOverlap() {
        long d = device();
        long a = service.request(an, in(d, null, "2026-10-08T09:00", "2026-10-09T18:00")).borrowing().id();
        long b = service.request(binh, in(d, null, "2026-10-09T09:00", "2026-10-10T18:00")).borrowing().id();
        service.act(pm, a, Action.ACCEPT);
        assertThatThrownBy(() -> service.act(pm, b, Action.ACCEPT)).isInstanceOf(Conflict.class);
        assertThat(service.list(pm, null)).filteredOn(x -> x.borrowing().id() == b).singleElement()
                .satisfies(x -> assertThat(x.borrowing().status()).isEqualTo(BorrowingStatus.PENDING));
    }

    @Test
    void readUserMayOnlyBookForSelf() {
        long d = device();
        assertThatThrownBy(() -> service.request(an, in(d, "binh", "2026-10-08T09:00", "2026-10-09T18:00"))).isInstanceOf(Forbidden.class);
        assertThat(service.request(pm, in(d, "binh", "2026-10-08T09:00", "2026-10-09T18:00")).borrowing().borrowerId()).isEqualTo("binh");
    }

    @Test
    void requestChecksTheRules() {
        long d = device();
        assertThatThrownBy(() -> service.request(an, new BorrowingIn(d, null, ProjectRef.anken("PAY-1100"), t("2026-10-08T09:00"),
                t("2026-10-09T18:00"), ""))).isInstanceOf(Invalid.class).extracting(e -> ((Invalid) e).field()).isEqualTo("project");
        assertThatThrownBy(() -> service.request(an, in(d, null, "2026-08-08T09:00", "2026-10-09T18:00")))
                .isInstanceOf(Invalid.class).extracting(e -> ((Invalid) e).field()).isEqualTo("from");
    }

    @Test
    void cancelByRequesterOrWrite() {
        long d = device();
        long a = service.request(an, in(d, null, "2026-10-08T09:00", "2026-10-09T18:00")).borrowing().id();
        assertThatThrownBy(() -> service.act(binh, a, Action.CANCEL)).isInstanceOf(Forbidden.class);
        assertThat(service.act(an, a, Action.CANCEL).borrowing().status()).isEqualTo(BorrowingStatus.CANCELLED);
        long b = service.request(an, in(d, null, "2026-10-10T09:00", "2026-10-11T18:00")).borrowing().id();
        service.act(pm, b, Action.ACCEPT);
        service.act(pm, b, Action.HAND_OVER);
        assertThatThrownBy(() -> service.act(pm, b, Action.CANCEL)).isInstanceOf(Invalid.class)
                .extracting(e -> ((Invalid) e).field()).isEqualTo("status");
    }

    @Test
    void readUserCannotDecide() {
        long d = device();
        long a = service.request(an, in(d, null, "2026-10-08T09:00", "2026-10-09T18:00")).borrowing().id();
        for (Action act : List.of(Action.ACCEPT, Action.REJECT)) {
            assertThatThrownBy(() -> service.act(an, a, act)).isInstanceOf(Forbidden.class);
        }
    }

    @Test
    void overdueInTheList() {
        long d = device();
        long a = service.request(pm, in(d, "an", "2026-10-05T09:00", "2026-10-06T18:00")).borrowing().id();
        service.act(pm, a, Action.ACCEPT);
        service.act(pm, a, Action.HAND_OVER);
        assertThat(service.list(an, Set.of(BorrowingStatus.HANDED_OVER))).filteredOn(x -> x.borrowing().id() == a).singleElement()
                .satisfies(x -> assertThat(x.overdue()).isTrue());
        assertThat(service.list(an, Set.of(BorrowingStatus.PENDING))).noneMatch(x -> x.borrowing().id() == a);
    }

    @Test
    void hiddenDeviceKeepsHistoryButTakesNoRequest() {
        long d = device();
        long a = service.request(an, in(d, null, "2026-10-08T09:00", "2026-10-09T18:00")).borrowing().id();
        service.act(pm, a, Action.REJECT);
        devices.hide(pm, d);
        assertThat(service.list(an, null)).anySatisfy(x -> {
            assertThat(x.borrowing().id()).isEqualTo(a);
            assertThat(x.assetCode()).startsWith("BS-");
        });
        assertThatThrownBy(() -> service.request(an, in(d, null, "2026-10-12T09:00", "2026-10-13T18:00")))
                .isInstanceOf(Invalid.class).extracting(e -> ((Invalid) e).field()).isEqualTo("device_id");
    }

    @Test
    void acceptChecksTheRequestAgainstTheDeviceAsItIsNow() {
        long d = device();
        long a = service.request(an, in(d, null, "2026-10-08T09:00", "2026-10-09T18:00")).borrowing().id();
        var now = devices.devices(pm).stream().filter(r -> r.device().id() == d).findFirst().orElseThrow().device();
        DeviceIn shorter = new DeviceIn(now.assetCode(), "Device", now.typeId(), "", null, "", DeviceSource.CUSTOMER, LocalDate.parse("2026-09-01"),
                LocalDate.parse("2026-10-08"), ProjectRef.anken("PAY-1100"), now.usingProjectId(), null, List.of());
        devices.update(pm, d, shorter);
        assertThatThrownBy(() -> service.act(pm, a, Action.ACCEPT))
                .isInstanceOf(Invalid.class).extracting(e -> ((Invalid) e).field()).isEqualTo("to");
    }

    @Test
    void aDeletedDeviceIsNeitherAcceptedNorHandedOver() {
        long d = device();
        long waiting = service.request(an, in(d, null, "2026-10-08T09:00", "2026-10-09T18:00")).borrowing().id();
        long accepted = service.request(an, in(d, null, "2026-10-12T09:00", "2026-10-13T18:00")).borrowing().id();
        service.act(pm, accepted, Action.ACCEPT);
        devices.hide(pm, d);
        assertThatThrownBy(() -> service.act(pm, waiting, Action.ACCEPT))
                .isInstanceOf(Invalid.class).extracting(e -> ((Invalid) e).field()).isEqualTo("device_id");
        assertThatThrownBy(() -> service.act(pm, accepted, Action.HAND_OVER))
                .isInstanceOf(Invalid.class).extracting(e -> ((Invalid) e).field()).isEqualTo("device_id");
        assertThat(service.act(pm, waiting, Action.REJECT).borrowing().status()).isEqualTo(BorrowingStatus.REJECTED);
        assertThat(service.act(pm, accepted, Action.CANCEL).borrowing().status()).isEqualTo(BorrowingStatus.CANCELLED);
    }
}
