package tracker.application.devices;

import java.util.List;
import java.util.Optional;

import tracker.domain.devices.Device;

public interface DeviceRepository {
    /** By asset code; hidden ones only when asked. */
    List<Device> findAll(boolean withHidden);

    Optional<Device> findById(long id);

    /** Adds the device when its id is 0, else replaces it (its paper sizes too); returns the id. */
    long save(Device d, String by, String at);

    void hide(long id, String by, String at);
}
