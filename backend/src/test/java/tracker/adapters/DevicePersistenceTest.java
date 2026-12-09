package tracker.adapters;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.annotation.DirtiesContext;

import tracker.DemoTest;
import tracker.application.devices.BorrowingRepository;
import tracker.application.devices.DeviceCatalogRepository;
import tracker.application.devices.DeviceRepository;
import tracker.domain.devices.Borrowing;
import tracker.domain.devices.BorrowingStatus;
import tracker.domain.devices.Device;
import tracker.domain.devices.DeviceSource;
import tracker.domain.devices.ProjectRef;
import tracker.domain.devices.TypeKind;

/** The device tables round-trip what is saved. */
@DemoTest
@DirtiesContext
class DevicePersistenceTest {
    @Autowired
    DeviceCatalogRepository catalog;
    @Autowired
    DeviceRepository devices;
    @Autowired
    BorrowingRepository borrowings;

    @Test
    void roundTrips() {
        long type = catalog.saveType(null, "Test phone", TypeKind.IOS);
        long a4 = catalog.savePaperSize(null, "Test A4");
        long a3 = catalog.savePaperSize(null, "Test A3");
        long p1 = catalog.saveProject(null, "Test project 1");
        long p2 = catalog.saveProject(null, "Test project 2");
        assertThat(catalog.types()).anySatisfy(t -> assertThat(t.name()).isEqualTo("Test phone"));
        catalog.saveType(type, "Test phone 2", TypeKind.IOS);
        assertThat(catalog.types()).anySatisfy(t -> assertThat(t.name()).isEqualTo("Test phone 2"));

        Device d = new Device(0, "T-001", "Phone", type, "Apple", "18.1", "box 3", DeviceSource.CUSTOMER, LocalDate.parse("2026-10-01"),
                LocalDate.parse("2026-12-31"), ProjectRef.anken("PAY-1100"), p1, "an", List.of(a3, a4), false);
        long id = devices.save(d, "minh", "2026-10-07T00:00:00Z");
        Device saved = devices.findById(id).orElseThrow();
        assertThat(saved).isEqualTo(new Device(id, "T-001", "Phone", type, "Apple", "18.1", "box 3", DeviceSource.CUSTOMER,
                LocalDate.parse("2026-10-01"), LocalDate.parse("2026-12-31"), ProjectRef.anken("PAY-1100"), p1, "an",
                List.of(Math.min(a3, a4), Math.max(a3, a4)), false));

        devices.save(new Device(id, "T-001", "Phone", type, "Apple", null, "", DeviceSource.ADMIN, LocalDate.parse("2026-10-01"), null,
                ProjectRef.own(p2), p1, null, List.of(), false), "minh", "2026-10-07T00:00:00Z");
        assertThat(devices.findById(id).orElseThrow().paperSizeIds()).isEmpty();
        assertThat(devices.findById(id).orElseThrow().responsible()).isEqualTo(ProjectRef.own(p2));

        devices.hide(id, "minh", "2026-10-07T00:00:00Z");
        assertThat(devices.findAll(false)).noneMatch(x -> x.id() == id);
        assertThat(devices.findAll(true)).anyMatch(x -> x.id() == id && x.hidden());

        Borrowing b = new Borrowing(0, id, "an", ProjectRef.own(p2), LocalDateTime.parse("2026-10-07T09:00"),
                LocalDateTime.parse("2026-10-08T18:00"), BorrowingStatus.PENDING, "an", "2026-10-07T00:00:00Z", null, null, null, null, "note");
        long bid = borrowings.save(b);
        assertThat(borrowings.findByDevice(id)).containsExactly(new Borrowing(bid, id, "an", ProjectRef.own(p2),
                LocalDateTime.parse("2026-10-07T09:00"), LocalDateTime.parse("2026-10-08T18:00"), BorrowingStatus.PENDING, "an",
                "2026-10-07T00:00:00Z", null, null, null, null, "note"));
        Borrowing out = new Borrowing(bid, id, "an", ProjectRef.anken("PAY-1300"), b.from(), b.to(), BorrowingStatus.HANDED_OVER, "an",
                b.requestedAt(), "minh", "2026-10-07T01:00:00Z", LocalDateTime.parse("2026-10-07T09:05"), null, "note");
        borrowings.save(out);
        assertThat(borrowings.findById(bid)).contains(out);
        assertThat(borrowings.findAll()).contains(out);

        assertThat(catalog.typeInUse(type)).isTrue();
        assertThat(catalog.paperSizeInUse(a4)).isFalse();
        assertThat(catalog.projectInUse(p1)).isTrue();
        assertThat(catalog.projectInUse(p2)).isTrue();
        long unused = catalog.saveProject(null, "Test project 3");
        assertThat(catalog.projectInUse(unused)).isFalse();
        catalog.deleteProject(unused);
        assertThat(catalog.projects()).noneMatch(p -> p.id() == unused);
    }
}
