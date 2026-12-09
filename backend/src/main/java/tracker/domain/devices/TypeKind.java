package tracker.domain.devices;

import tracker.domain.Values;

/** What a device type is: it decides which fields a device of that type has (iOS version, paper sizes). */
public enum TypeKind {
    IOS("ios"), PRINTER("printer"), OTHER("other");

    private final String value;

    TypeKind(String value) {
        this.value = value;
    }

    public String value() {
        return value;
    }

    public static TypeKind of(String value) {
        return Values.of(TypeKind.class, value);
    }

    @Override
    public String toString() {
        return value;
    }
}
