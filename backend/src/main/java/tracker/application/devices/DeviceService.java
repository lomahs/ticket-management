package tracker.application.devices;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.Comparator;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import tracker.application.AppError.Conflict;
import tracker.application.AppError.Forbidden;
import tracker.application.AppError.Invalid;
import tracker.application.AppError.NotFound;
import tracker.application.ports.AnkenRepository;
import tracker.application.ports.MemberRepository;
import tracker.application.service.ScopeService;
import tracker.domain.Feature;
import tracker.domain.Level;
import tracker.domain.Viewer;
import tracker.domain.devices.Borrowing;
import tracker.domain.devices.BorrowingStatus;
import tracker.domain.devices.Borrowings;
import tracker.domain.devices.Device;
import tracker.domain.devices.DeviceProject;
import tracker.domain.devices.DeviceRuleError;
import tracker.domain.devices.DeviceRules;
import tracker.domain.devices.DeviceSource;
import tracker.domain.devices.DeviceType;
import tracker.domain.devices.PaperSize;
import tracker.domain.devices.ProjectRef;
import tracker.domain.devices.TypeKind;

/** The devices of the Devices area and its customisable lists. Reading needs Devices read; any change needs write. */
@Service
public class DeviceService {
    private final DeviceCatalogRepository catalog;
    private final DeviceRepository devices;
    private final BorrowingRepository borrowings;
    private final AnkenRepository anken;
    private final MemberRepository members;
    private final ScopeService scopes;
    private final Clock clock;

    public DeviceService(DeviceCatalogRepository catalog, DeviceRepository devices, BorrowingRepository borrowings, AnkenRepository anken,
                         MemberRepository members, ScopeService scopes, Clock clock) {
        this.catalog = catalog;
        this.devices = devices;
        this.borrowings = borrowings;
        this.anken = anken;
        this.members = members;
        this.scopes = scopes;
        this.clock = clock;
    }

    /** An anken a project can be: its epic key and title. */
    public record AnkenOption(String key, String title) {
    }

    public record Catalog(List<DeviceType> types, List<PaperSize> paperSizes, List<DeviceProject> projects, List<AnkenOption> anken) {
    }

    /**
     * A device with its open borrowing (the one handed over, else the earliest accepted one), whether it is Expired and whether that
     * borrowing is Overdue.
     */
    public record DeviceRow(Device device, @Nullable Borrowing open, boolean expired, boolean overdue) {
    }

    public record DeviceIn(String assetCode, String name, long typeId, String brand, @Nullable String iosVersion, String otherInfo,
                           DeviceSource source, LocalDate importedOn, @Nullable LocalDate expiresOn, ProjectRef responsible,
                           long usingProjectId, @Nullable String usingMemberId, List<Long> paperSizeIds) {
    }

    static void requireRead(Viewer v) {
        if (!v.can(Feature.DEVICES, Level.READ)) {
            throw new Forbidden("You cannot see the Devices area");
        }
    }

    static void requireWrite(Viewer v) {
        if (!v.can(Feature.DEVICES, Level.WRITE)) {
            throw new Forbidden("Only a user with write on Devices can do this");
        }
    }

    private String now() {
        return Instant.now(clock).toString();
    }

    private static String by(Viewer v) {
        return v.memberId() != null ? v.memberId() : v.email();
    }

    // --- the catalogue ----------------------------------------------------------------------------------------------

    /** The anken offered as projects are those the viewer sees. */
    public Catalog catalog(Viewer v) {
        requireRead(v);
        Set<String> visible = scopes.visible(v);
        List<AnkenOption> ankens = anken.findAll().stream().filter(a -> visible.contains(a.key())).map(a -> new AnkenOption(a.key(), a.title()))
                .sorted(Comparator.comparing(AnkenOption::key)).toList();
        return new Catalog(catalog.types(), catalog.paperSizes(), catalog.projects(), ankens);
    }

    private static String name(String name) {
        if (name == null || name.isBlank()) {
            throw new Invalid("Enter a name", "name");
        }
        return name.trim();
    }

    private record Named(long id, String name) {
    }

    /** A name is unique in its list (case ignored); saving an id not in the list is not found. */
    private Catalog saved(Viewer v, @Nullable Long id, String name, List<Named> list, Runnable save) {
        requireWrite(v);
        if (id != null && list.stream().noneMatch(x -> x.id() == id)) {
            throw new NotFound("Entry " + id + " was not found", "id");
        }
        if (list.stream().anyMatch(x -> x.name().equalsIgnoreCase(name) && (id == null || x.id() != id))) {
            throw new Conflict(name + " is already in the list", "name");
        }
        save.run();
        return catalog(v);
    }

    @Transactional
    public Catalog saveType(Viewer v, @Nullable Long id, String name, TypeKind kind) {
        String n = name(name);
        return saved(v, id, n, catalog.types().stream().map(x -> new Named(x.id(), x.name())).toList(), () -> catalog.saveType(id, n, kind));
    }

    @Transactional
    public Catalog savePaperSize(Viewer v, @Nullable Long id, String name) {
        String n = name(name);
        return saved(v, id, n, catalog.paperSizes().stream().map(x -> new Named(x.id(), x.name())).toList(), () -> catalog.savePaperSize(id, n));
    }

    @Transactional
    public Catalog saveProject(Viewer v, @Nullable Long id, String name) {
        String n = name(name);
        return saved(v, id, n, catalog.projects().stream().map(x -> new Named(x.id(), x.name())).toList(), () -> catalog.saveProject(id, n));
    }

    private Catalog deleted(Viewer v, boolean inUse, Runnable delete) {
        requireWrite(v);
        if (inUse) {
            throw new Conflict("It is used by a device or a borrowing, so it cannot be deleted", "id");
        }
        delete.run();
        return catalog(v);
    }

    @Transactional
    public Catalog deleteType(Viewer v, long id) {
        return deleted(v, catalog.typeInUse(id), () -> catalog.deleteType(id));
    }

    @Transactional
    public Catalog deletePaperSize(Viewer v, long id) {
        return deleted(v, catalog.paperSizeInUse(id), () -> catalog.deletePaperSize(id));
    }

    @Transactional
    public Catalog deleteProject(Viewer v, long id) {
        return deleted(v, catalog.projectInUse(id), () -> catalog.deleteProject(id));
    }

    // --- devices ----------------------------------------------------------------------------------------------------

    private DeviceRow row(Device d, List<Borrowing> ofDevice) {
        Borrowing open = ofDevice.stream().filter(b -> b.status() == BorrowingStatus.HANDED_OVER).findFirst()
                .or(() -> ofDevice.stream().filter(b -> b.status() == BorrowingStatus.ACCEPTED).min(Comparator.comparing(Borrowing::from)))
                .orElse(null);
        boolean overdue = open != null && Borrowings.overdue(open, LocalDateTime.now(clock));
        return new DeviceRow(d, open, DeviceRules.expired(d, LocalDate.now(clock)), overdue);
    }

    /** The devices not deleted, by asset code. */
    public List<DeviceRow> devices(Viewer v) {
        requireRead(v);
        var byDevice = borrowings.findAll().stream().collect(Collectors.groupingBy(Borrowing::deviceId));
        return devices.findAll(false).stream().map(d -> row(d, byDevice.getOrDefault(d.id(), List.of()))).toList();
    }

    /** A project reference must name an anken the viewer sees or a project of the list. */
    void requireProject(Viewer v, ProjectRef p, String field) {
        if (p.epic() != null && !scopes.visible(v).contains(p.epic())) {
            throw new NotFound("Anken " + p.epic() + " is not tracked", field);
        }
        if (p.projectId() != null && catalog.projects().stream().noneMatch(x -> x.id() == p.projectId())) {
            throw new NotFound("Project " + p.projectId() + " was not found", field);
        }
    }

    /** {@code kept}: the responsible project the device has now, which an edit may keep even when the editor does not see its anken. */
    private Device check(Viewer v, long id, DeviceIn in, @Nullable ProjectRef kept) {
        if (in.assetCode() == null || in.assetCode().isBlank()) {
            throw new Invalid("Enter the asset code", "asset_code");
        }
        if (in.name() == null || in.name().isBlank()) {
            throw new Invalid("Enter the device name", "name");
        }
        DeviceType type = catalog.types().stream().filter(t -> t.id() == in.typeId()).findFirst()
                .orElseThrow(() -> new NotFound("Type " + in.typeId() + " was not found", "type_id"));
        if (!in.responsible().equals(kept)) {
            requireProject(v, in.responsible(), "responsible");
        }
        requireProject(v, ProjectRef.own(in.usingProjectId()), "using_project_id");
        if (in.usingMemberId() != null && members.findById(in.usingMemberId()).isEmpty()) {
            throw new NotFound("Member " + in.usingMemberId() + " was not found", "using_member_id");
        }
        Set<Long> papers = catalog.paperSizes().stream().map(PaperSize::id).collect(Collectors.toSet());
        if (!papers.containsAll(in.paperSizeIds())) {
            throw new NotFound("A paper size was not found", "paper_size_ids");
        }
        String ios = in.iosVersion() == null || in.iosVersion().isBlank() ? null : in.iosVersion().trim();
        Device d = new Device(id, in.assetCode().trim(), in.name().trim(), in.typeId(), in.brand() == null ? "" : in.brand().trim(), ios,
                in.otherInfo() == null ? "" : in.otherInfo(), in.source(), in.importedOn(), in.expiresOn(), in.responsible(),
                in.usingProjectId(), in.usingMemberId(), in.paperSizeIds().stream().distinct().sorted().toList(), false);
        try {
            DeviceRules.check(d, type.kind());
        } catch (DeviceRuleError e) {
            throw new Invalid(e.getMessage(), e.field());
        }
        return d;
    }

    private DeviceRow store(Viewer v, Device d) {
        if (devices.findAll(true).stream().anyMatch(x -> x.id() != d.id() && x.assetCode().equalsIgnoreCase(d.assetCode()))) {
            throw new Conflict("Asset code " + d.assetCode() + " is already used", "asset_code");
        }
        long id = devices.save(d, by(v), now());
        Device saved = devices.findById(id).orElseThrow();
        return row(saved, borrowings.findByDevice(id));
    }

    @Transactional
    public DeviceRow create(Viewer v, DeviceIn in) {
        requireWrite(v);
        return store(v, check(v, 0, in, null));
    }

    @Transactional
    public DeviceRow update(Viewer v, long id, DeviceIn in) {
        requireWrite(v);
        Device old = device(id);
        if (old.hidden()) {
            throw new NotFound("Device " + id + " was not found", "id");
        }
        return store(v, check(v, id, in, old.responsible()));
    }

    /** Deleting a device hides it; its borrowings stay. */
    @Transactional
    public void hide(Viewer v, long id) {
        requireWrite(v);
        device(id);
        devices.hide(id, by(v), now());
    }

    Device device(long id) {
        return devices.findById(id).orElseThrow(() -> new NotFound("Device " + id + " was not found", "id"));
    }
}
