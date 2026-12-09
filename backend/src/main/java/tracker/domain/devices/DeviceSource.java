package tracker.domain.devices;

import tracker.domain.Values;

/** Who gave the device to the team. */
public enum DeviceSource {
    ADMIN("admin"), CUSTOMER("customer");

    private final String value;

    DeviceSource(String value) {
        this.value = value;
    }

    public String value() {
        return value;
    }

    public static DeviceSource of(String value) {
        return Values.of(DeviceSource.class, value);
    }

    @Override
    public String toString() {
        return value;
    }
}
