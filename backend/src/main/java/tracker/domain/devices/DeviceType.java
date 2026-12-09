package tracker.domain.devices;

/** An entry of the customisable type list. */
public record DeviceType(long id, String name, TypeKind kind) {
}
