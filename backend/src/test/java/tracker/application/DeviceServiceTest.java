package tracker.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.LocalDate;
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
import tracker.application.AppError.NotFound;
import tracker.application.devices.DeviceService;
import tracker.application.devices.DeviceService.Catalog;
import tracker.application.devices.DeviceService.DeviceIn;
import tracker.application.devices.DeviceService.DeviceRow;
import tracker.domain.AccessStatus;
import tracker.domain.Permissions;
import tracker.domain.Role;
import tracker.domain.Viewer;
import tracker.domain.devices.DeviceSource;
import tracker.domain.devices.ProjectRef;
import tracker.domain.devices.TypeKind;

/** Devices and the catalogue lists, on the demo data ("today" = 2026-10-07). */
@DemoTest
@DirtiesContext
class DeviceServiceTest {
    static final AtomicInteger N = new AtomicInteger();

    @Autowired
    DeviceService service;

    static Viewer viewer(String id, Role role) {
        return new Viewer(id + "@acme.vn", id, id, role, false, AccessStatus.ACTIVE, Permissions.defaults(role), true, Set.of());
    }

    final Viewer pm = viewer("pmv", Role.PM);
    final Viewer ba = viewer("an", Role.BA);

    static String unique(String s) {
        return s + " " + N.incrementAndGet();
    }

    long type(TypeKind kind) {
        Catalog c = service.saveType(pm, null, unique("Type"), kind);
        return c.types().stream().filter(t -> t.kind() == kind).mapToLong(t -> t.id()).max().orElseThrow();
    }

    long project() {
        String name = unique("Project");
        return service.saveProject(pm, null, name).projects().stream().filter(p -> p.name().equals(name)).findFirst().orElseThrow().id();
    }

    DeviceIn in(String code, long type, @Nullable String ios, List<Long> paper, @Nullable LocalDate expires, long using,
                @Nullable String member) {
        return new DeviceIn(code, "Device " + code, type, "Brand", ios, "", DeviceSource.ADMIN, LocalDate.parse("2026-09-01"), expires,
                ProjectRef.anken("PAY-1100"), using, member, paper);
    }

    @Test
    void writeUserCreatesAndListsADevice() {
        long t = type(TypeKind.IOS);
        DeviceRow row = service.create(pm, in(unique("A"), t, "18.1", List.of(), null, project(), "an"));
        assertThat(row.device().iosVersion()).isEqualTo("18.1");
        assertThat(service.devices(ba)).anySatisfy(r -> {
            assertThat(r.device().id()).isEqualTo(row.device().id());
            assertThat(r.expired()).isFalse();
            assertThat(r.open()).isNull();
        });
        assertThat(service.catalog(ba).anken()).anySatisfy(a -> assertThat(a.key()).isEqualTo("PAY-1100"));
    }

    @Test
    void readUserCannotManage() {
        long t = type(TypeKind.OTHER);
        long p = project();
        assertThatThrownBy(() -> service.create(ba, in(unique("B"), t, null, List.of(), null, p, null))).isInstanceOf(Forbidden.class);
        assertThatThrownBy(() -> service.saveProject(ba, null, unique("P"))).isInstanceOf(Forbidden.class);
    }

    @Test
    void fieldsFollowTypeKind() {
        long t = type(TypeKind.IOS);
        long paper = service.savePaperSize(pm, null, unique("Paper")).paperSizes().get(0).id();
        assertThatThrownBy(() -> service.create(pm, in(unique("C"), t, null, List.of(paper), null, project(), null)))
                .isInstanceOf(Invalid.class).extracting(e -> ((Invalid) e).field()).isEqualTo("paper_size_ids");
    }

    @Test
    void assetCodeIsUnique() {
        long t = type(TypeKind.OTHER);
        long p = project();
        String code = unique("D");
        service.create(pm, in(code, t, null, List.of(), null, p, null));
        assertThatThrownBy(() -> service.create(pm, in(code, t, null, List.of(), null, p, null)))
                .isInstanceOf(Conflict.class).extracting(e -> ((Conflict) e).field()).isEqualTo("asset_code");
    }

    @Test
    void unknownReferencesAreNotFound() {
        long t = type(TypeKind.OTHER);
        long p = project();
        assertThatThrownBy(() -> service.create(pm, in(unique("E"), t, null, List.of(), null, p, "nobody"))).isInstanceOf(NotFound.class);
        assertThatThrownBy(() -> service.create(pm, in(unique("E"), 999_999, null, List.of(), null, p, null))).isInstanceOf(NotFound.class);
        assertThatThrownBy(() -> service.create(pm, in(unique("E"), t, null, List.of(), null, 999_999, null))).isInstanceOf(NotFound.class);
        DeviceIn badEpic = new DeviceIn(unique("E"), "X", t, "", null, "", DeviceSource.CUSTOMER, LocalDate.parse("2026-09-01"), null,
                ProjectRef.anken("NOPE-1"), p, null, List.of());
        assertThatThrownBy(() -> service.create(pm, badEpic)).isInstanceOf(NotFound.class);
    }

    @Test
    void expiredFollowsTheClock() {
        DeviceRow row = service.create(pm, in(unique("F"), type(TypeKind.OTHER), null, List.of(), LocalDate.parse("2026-10-06"), project(), null));
        assertThat(service.devices(ba)).filteredOn(r -> r.device().id() == row.device().id()).singleElement()
                .satisfies(r -> assertThat(r.expired()).isTrue());
    }

    @Test
    void updateChangesTheDevice() {
        long t = type(TypeKind.OTHER);
        DeviceRow row = service.create(pm, in(unique("G"), t, null, List.of(), null, project(), null));
        long p2 = project();
        DeviceRow up = service.update(pm, row.device().id(), in(row.device().assetCode(), t, null, List.of(), null, p2, "binh"));
        assertThat(up.device().usingProjectId()).isEqualTo(p2);
        assertThat(up.device().usingMemberId()).isEqualTo("binh");
        assertThatThrownBy(() -> service.update(pm, 999_999, in(unique("G"), t, null, List.of(), null, p2, null))).isInstanceOf(NotFound.class);
    }

    @Test
    void anUpdateKeepsAResponsibleAnkenTheEditorDoesNotSee() {
        long t = type(TypeKind.OTHER);
        long p = project();
        DeviceIn of1300 = new DeviceIn(unique("K"), "Kiosk", t, "", null, "", DeviceSource.CUSTOMER, LocalDate.parse("2026-09-01"), null,
                ProjectRef.anken("PAY-1300"), p, null, List.of());
        DeviceRow row = service.create(pm, of1300);
        Viewer narrow = new Viewer("pmn@acme.vn", "pmn", "pmn", Role.PM, false, AccessStatus.ACTIVE, Permissions.defaults(Role.PM), false,
                Set.of("PAY-1100"));
        DeviceIn renamed = new DeviceIn(of1300.assetCode(), "Kiosk 2", t, "", null, "", DeviceSource.CUSTOMER, LocalDate.parse("2026-09-01"),
                null, ProjectRef.anken("PAY-1300"), p, null, List.of());
        assertThat(service.update(narrow, row.device().id(), renamed).device().name()).isEqualTo("Kiosk 2");
        DeviceIn other = new DeviceIn(unique("K"), "Kiosk", t, "", null, "", DeviceSource.CUSTOMER, LocalDate.parse("2026-09-01"), null,
                ProjectRef.anken("PAY-1300"), p, null, List.of());
        assertThatThrownBy(() -> service.create(narrow, other)).isInstanceOf(NotFound.class);
    }

    @Test
    void hiddenDeviceLeavesTheList() {
        DeviceRow row = service.create(pm, in(unique("H"), type(TypeKind.OTHER), null, List.of(), null, project(), null));
        service.hide(pm, row.device().id());
        assertThat(service.devices(ba)).noneMatch(r -> r.device().id() == row.device().id());
    }

    @Test
    void catalogItemInUseCannotBeDeleted() {
        long t = type(TypeKind.OTHER);
        service.create(pm, in(unique("I"), t, null, List.of(), null, project(), null));
        assertThatThrownBy(() -> service.deleteType(pm, t)).isInstanceOf(Conflict.class);
        long unused = type(TypeKind.PRINTER);
        assertThat(service.deleteType(pm, unused).types()).noneMatch(x -> x.id() == unused);
    }

    @Test
    void catalogNamesAreUnique() {
        String name = unique("Same");
        service.saveProject(pm, null, name);
        assertThatThrownBy(() -> service.saveProject(pm, null, name)).isInstanceOf(Conflict.class)
                .extracting(e -> ((Conflict) e).field()).isEqualTo("name");
    }
}
