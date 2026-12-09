package tracker.application.devices;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.Map;
import java.util.List;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import tracker.application.AppError.Conflict;
import tracker.application.AppError.Forbidden;
import tracker.application.AppError.Invalid;
import tracker.application.AppError.NotFound;
import tracker.application.ports.MemberRepository;
import tracker.domain.Feature;
import tracker.domain.Level;
import tracker.domain.Viewer;
import tracker.domain.devices.Borrowing;
import tracker.domain.devices.BorrowingStatus;
import tracker.domain.devices.Borrowings;
import tracker.domain.devices.Borrowings.Action;
import tracker.domain.devices.Device;
import tracker.domain.devices.DeviceRuleError;
import tracker.domain.devices.ProjectRef;

/**
 * Lending a device to another project: Request → Accept / Reject → Handed over → Returned. Anyone with Devices read requests for
 * themself; deciding, handing over, returning and requesting for another member need write. A request not handed over yet can be
 * cancelled by whoever made it, or with write.
 */
@Service
public class BorrowingService {
    private final BorrowingRepository borrowings;
    private final DeviceRepository devices;
    private final DeviceService deviceService;
    private final MemberRepository members;
    private final Clock clock;

    public BorrowingService(BorrowingRepository borrowings, DeviceRepository devices, DeviceService deviceService, MemberRepository members,
                            Clock clock) {
        this.borrowings = borrowings;
        this.devices = devices;
        this.deviceService = deviceService;
        this.members = members;
        this.clock = clock;
    }

    /** @param borrowerId null: the viewer's own member */
    public record BorrowingIn(long deviceId, @Nullable String borrowerId, ProjectRef project, LocalDateTime from, LocalDateTime to,
                              String note) {
    }

    public record BorrowingRow(Borrowing borrowing, String assetCode, String deviceName, boolean overdue) {
    }

    private LocalDateTime now() {
        return LocalDateTime.now(clock).truncatedTo(ChronoUnit.MINUTES);
    }

    private static String by(Viewer v) {
        return v.memberId() != null ? v.memberId() : v.email();
    }

    private BorrowingRow row(Borrowing b, Map<Long, Device> byId) {
        Device d = byId.get(b.deviceId());
        return new BorrowingRow(b, d == null ? "" : d.assetCode(), d == null ? "" : d.name(), Borrowings.overdue(b, LocalDateTime.now(clock)));
    }

    private BorrowingRow row(Borrowing b) {
        return row(b, devices.findById(b.deviceId()).map(d -> Map.of(d.id(), d)).orElse(Map.of()));
    }

    /** Newest request first; {@code statuses} null or empty means every status. Deleted devices' borrowings stay. */
    public List<BorrowingRow> list(Viewer v, @Nullable Set<BorrowingStatus> statuses) {
        DeviceService.requireRead(v);
        Map<Long, Device> byId = devices.findAll(true).stream().collect(Collectors.toMap(Device::id, Function.identity()));
        return borrowings.findAll().stream().filter(b -> statuses == null || statuses.isEmpty() || statuses.contains(b.status()))
                .map(b -> row(b, byId)).toList();
    }

    @Transactional
    public BorrowingRow request(Viewer v, BorrowingIn in) {
        DeviceService.requireRead(v);
        String borrower = in.borrowerId() != null ? in.borrowerId() : v.memberId();
        if (borrower == null) {
            throw new Invalid("Pick the member who borrows the device", "borrower_id");
        }
        if (!borrower.equals(v.memberId()) && !v.can(Feature.DEVICES, Level.WRITE)) {
            throw new Forbidden("Only a user with write on Devices can request for another member");
        }
        if (members.findById(borrower).isEmpty()) {
            throw new NotFound("Member " + borrower + " was not found", "borrower_id");
        }
        Device d = devices.findById(in.deviceId()).orElseThrow(() -> new NotFound("Device " + in.deviceId() + " was not found", "device_id"));
        deviceService.requireProject(v, in.project(), "project");
        LocalDateTime from = in.from().truncatedTo(ChronoUnit.MINUTES);
        LocalDateTime to = in.to().truncatedTo(ChronoUnit.MINUTES);
        try {
            Borrowings.checkRequest(d, in.project(), from, to);
        } catch (DeviceRuleError e) {
            throw new Invalid(e.getMessage(), e.field());
        }
        Borrowing b = new Borrowing(0, d.id(), borrower, in.project(), from, to, BorrowingStatus.PENDING, by(v), Instant.now(clock).toString(),
                null, null, null, null, in.note() == null ? "" : in.note());
        long id = borrowings.save(b);
        return row(borrowings.findById(id).orElseThrow());
    }

    @Transactional
    public BorrowingRow act(Viewer v, long id, Action a) {
        DeviceService.requireRead(v);
        Borrowing b = borrowings.findById(id).orElseThrow(() -> new NotFound("Borrowing " + id + " was not found", "id"));
        boolean write = v.can(Feature.DEVICES, Level.WRITE);
        boolean own = b.requestedBy().equals(by(v));
        if (!write && !(a == Action.CANCEL && own)) {
            throw new Forbidden(a == Action.CANCEL ? "Only who made the request, or a user with write on Devices, can cancel it"
                    : "Only a user with write on Devices can do this");
        }
        BorrowingStatus next;
        try {
            next = Borrowings.next(b.status(), a);
        } catch (DeviceRuleError e) {
            throw new Invalid(e.getMessage(), e.field());
        }
        // accepting checks the request again against the device as it is now; a deleted device is not handed over either
        Device d = deviceService.device(b.deviceId());
        try {
            if (a == Action.ACCEPT) {
                Borrowings.checkRequest(d, b.project(), b.from(), b.to());
            }
            if (a == Action.HAND_OVER && d.hidden()) {
                throw new DeviceRuleError("This device was deleted", "device_id");
            }
        } catch (DeviceRuleError e) {
            throw new Invalid(e.getMessage(), e.field());
        }
        if (a == Action.ACCEPT && Borrowings.overlaps(b, borrowings.findByDevice(b.deviceId()))) {
            throw new Conflict("It overlaps a borrowing of this device already accepted", "from");
        }
        boolean decides = a == Action.ACCEPT || a == Action.REJECT;
        Borrowing done = new Borrowing(b.id(), b.deviceId(), b.borrowerId(), b.project(), b.from(), b.to(), next, b.requestedBy(),
                b.requestedAt(), decides ? by(v) : b.decidedBy(), decides ? Instant.now(clock).toString() : b.decidedAt(),
                a == Action.HAND_OVER ? now() : b.handedOverAt(), a == Action.RETURN ? now() : b.returnedAt(), b.note());
        borrowings.save(done);
        return row(done);
    }
}
