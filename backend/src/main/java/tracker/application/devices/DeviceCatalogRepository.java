package tracker.application.devices;

import java.util.List;

import org.jspecify.annotations.Nullable;

import tracker.domain.devices.DeviceProject;
import tracker.domain.devices.DeviceType;
import tracker.domain.devices.PaperSize;
import tracker.domain.devices.TypeKind;

/** The customisable lists of the Devices area. Saving with a null id adds; it returns the id. */
public interface DeviceCatalogRepository {
    List<DeviceType> types();

    long saveType(@Nullable Long id, String name, TypeKind kind);

    void deleteType(long id);

    boolean typeInUse(long id);

    List<PaperSize> paperSizes();

    long savePaperSize(@Nullable Long id, String name);

    void deletePaperSize(long id);

    boolean paperSizeInUse(long id);

    List<DeviceProject> projects();

    long saveProject(@Nullable Long id, String name);

    void deleteProject(long id);

    /** Used by a device (responsible or using) or a borrowing. */
    boolean projectInUse(long id);
}
