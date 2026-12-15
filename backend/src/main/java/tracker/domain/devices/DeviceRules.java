package tracker.domain.devices;

import java.time.LocalDate;

/** What a device must hold: fields by its type's kind, and when it is Expired. */
public final class DeviceRules {
    private DeviceRules() {
    }

    /** An iOS version only on a type of kind iOS, paper sizes only on a Printer, and no expiry before the import date. */
    public static void check(Device d, TypeKind kind) {
        if (d.iosVersion() != null && !d.iosVersion().isBlank() && kind != TypeKind.IOS) {
            throw new DeviceRuleError("Only a device of an iOS type has an iOS version", "ios_version");
        }
        if (!d.paperSizeIds().isEmpty() && kind != TypeKind.PRINTER) {
            throw new DeviceRuleError("Only a device of a Printer type has paper sizes", "paper_size_ids");
        }
        if (d.expiresOn() != null && d.expiresOn().isBefore(d.importedOn())) {
            throw new DeviceRuleError("The expiry date is before the import date", "expires_on");
        }
    }

    /** Past the expiry date of its source. */
    public static boolean expired(Device d, LocalDate today) {
        return d.expiresOn() != null && today.isAfter(d.expiresOn());
    }
}
