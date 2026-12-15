package tracker.adapters.web;

import java.util.Arrays;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;

import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import tracker.adapters.web.auth.Requires;
import tracker.application.AppError.Invalid;
import tracker.application.devices.BorrowingService;
import tracker.application.devices.BorrowingService.BorrowingIn;
import tracker.application.devices.BorrowingService.BorrowingRow;
import tracker.application.devices.DeviceService;
import tracker.application.devices.DeviceService.Catalog;
import tracker.application.devices.DeviceService.DeviceIn;
import tracker.application.devices.DeviceService.DeviceRow;
import tracker.domain.Feature;
import tracker.domain.Level;
import tracker.domain.Viewer;
import tracker.domain.devices.BorrowingStatus;
import tracker.domain.devices.Borrowings.Action;
import tracker.domain.devices.TypeKind;

/** The Devices area: its lists, the devices and their borrowing. Services check write and who may cancel. */
@RestController
@RequestMapping("/api/v1/devices")
public class DevicesApi {
    private final DeviceService devices;
    private final BorrowingService borrowings;

    public DevicesApi(DeviceService devices, BorrowingService borrowings) {
        this.devices = devices;
        this.borrowings = borrowings;
    }

    public record TypeIn(@NotNull String name, @NotNull TypeKind kind) {
    }

    public record NameIn(@NotNull String name) {
    }

    // --- the lists --------------------------------------------------------------------------------------------------

    @Requires(feature = Feature.DEVICES, level = Level.READ)
    @GetMapping("/catalog")
    public Catalog catalog(Viewer viewer) {
        return devices.catalog(viewer);
    }

    @Requires(feature = Feature.DEVICES, level = Level.WRITE)
    @PostMapping("/catalog/types")
    public Catalog addType(@RequestBody @Valid TypeIn body, Viewer viewer) {
        return devices.saveType(viewer, null, body.name(), body.kind());
    }

    @Requires(feature = Feature.DEVICES, level = Level.WRITE)
    @PutMapping("/catalog/types/{id}")
    public Catalog saveType(@PathVariable("id") long id, @RequestBody @Valid TypeIn body, Viewer viewer) {
        return devices.saveType(viewer, id, body.name(), body.kind());
    }

    @Requires(feature = Feature.DEVICES, level = Level.WRITE)
    @DeleteMapping("/catalog/types/{id}")
    public Catalog deleteType(@PathVariable("id") long id, Viewer viewer) {
        return devices.deleteType(viewer, id);
    }

    @Requires(feature = Feature.DEVICES, level = Level.WRITE)
    @PostMapping("/catalog/paper-sizes")
    public Catalog addPaperSize(@RequestBody @Valid NameIn body, Viewer viewer) {
        return devices.savePaperSize(viewer, null, body.name());
    }

    @Requires(feature = Feature.DEVICES, level = Level.WRITE)
    @PutMapping("/catalog/paper-sizes/{id}")
    public Catalog savePaperSize(@PathVariable("id") long id, @RequestBody @Valid NameIn body, Viewer viewer) {
        return devices.savePaperSize(viewer, id, body.name());
    }

    @Requires(feature = Feature.DEVICES, level = Level.WRITE)
    @DeleteMapping("/catalog/paper-sizes/{id}")
    public Catalog deletePaperSize(@PathVariable("id") long id, Viewer viewer) {
        return devices.deletePaperSize(viewer, id);
    }

    @Requires(feature = Feature.DEVICES, level = Level.WRITE)
    @PostMapping("/catalog/projects")
    public Catalog addProject(@RequestBody @Valid NameIn body, Viewer viewer) {
        return devices.saveProject(viewer, null, body.name());
    }

    @Requires(feature = Feature.DEVICES, level = Level.WRITE)
    @PutMapping("/catalog/projects/{id}")
    public Catalog saveProject(@PathVariable("id") long id, @RequestBody @Valid NameIn body, Viewer viewer) {
        return devices.saveProject(viewer, id, body.name());
    }

    @Requires(feature = Feature.DEVICES, level = Level.WRITE)
    @DeleteMapping("/catalog/projects/{id}")
    public Catalog deleteProject(@PathVariable("id") long id, Viewer viewer) {
        return devices.deleteProject(viewer, id);
    }

    // --- devices ----------------------------------------------------------------------------------------------------

    @Requires(feature = Feature.DEVICES, level = Level.READ)
    @GetMapping
    public List<DeviceRow> devices(Viewer viewer) {
        return devices.devices(viewer);
    }

    @Requires(feature = Feature.DEVICES, level = Level.WRITE)
    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public DeviceRow create(@RequestBody DeviceIn body, Viewer viewer) {
        return devices.create(viewer, body);
    }

    @Requires(feature = Feature.DEVICES, level = Level.WRITE)
    @PutMapping("/{id}")
    public DeviceRow update(@PathVariable("id") long id, @RequestBody DeviceIn body, Viewer viewer) {
        return devices.update(viewer, id, body);
    }

    /** Deleting a device hides it; its borrowings stay in History. */
    @Requires(feature = Feature.DEVICES, level = Level.WRITE)
    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void hide(@PathVariable("id") long id, Viewer viewer) {
        devices.hide(viewer, id);
    }

    // --- borrowings -------------------------------------------------------------------------------------------------

    /** @param status a comma-separated list of statuses; none means every status */
    @Requires(feature = Feature.DEVICES, level = Level.READ)
    @GetMapping("/borrowings")
    public List<BorrowingRow> borrowings(@RequestParam(name = "status", required = false) @Nullable String status, Viewer viewer) {
        Set<BorrowingStatus> statuses = status == null || status.isBlank() ? null
                : Arrays.stream(status.split(",")).map(String::trim).map(s -> {
                    try {
                        return BorrowingStatus.of(s);
                    } catch (IllegalArgumentException e) {
                        throw new Invalid(e.getMessage(), "status");
                    }
                }).collect(Collectors.toSet());
        return borrowings.list(viewer, statuses);
    }

    @Requires(feature = Feature.DEVICES, level = Level.READ)
    @PostMapping("/borrowings")
    @ResponseStatus(HttpStatus.CREATED)
    public BorrowingRow request(@RequestBody BorrowingIn body, Viewer viewer) {
        return borrowings.request(viewer, body);
    }

    /** @param action accept, reject, hand-over, return or cancel */
    @Requires(feature = Feature.DEVICES, level = Level.READ)
    @PostMapping("/borrowings/{id}/{action}")
    public BorrowingRow act(@PathVariable("id") long id, @PathVariable("action") String action, Viewer viewer) {
        Action a = switch (action) {
            case "accept" -> Action.ACCEPT;
            case "reject" -> Action.REJECT;
            case "hand-over" -> Action.HAND_OVER;
            case "return" -> Action.RETURN;
            case "cancel" -> Action.CANCEL;
            default -> throw new Invalid("Unknown action " + action, "action");
        };
        return borrowings.act(viewer, id, a);
    }
}
