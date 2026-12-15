package tracker.domain.devices;

import java.time.LocalDate;
import java.util.List;

import org.jspecify.annotations.Nullable;

/**
 * A device to be managed.
 *
 * @param iosVersion     the current iOS version, for a type of kind iOS only
 * @param importedOn     the import date of its source
 * @param expiresOn      the expiry date of its source, optional
 * @param responsible    the project the admin or the customer gave it to
 * @param usingProjectId the project temporarily using it, from the hand-entered list
 * @param usingMemberId  the person using it, optional
 * @param paperSizeIds   the paper sizes it can use, for a type of kind Printer only
 * @param hidden         deleted: off the list, its borrowings kept
 */
public record Device(long id, String assetCode, String name, long typeId, String brand, @Nullable String iosVersion, String otherInfo,
                     DeviceSource source, LocalDate importedOn, @Nullable LocalDate expiresOn, ProjectRef responsible, long usingProjectId,
                     @Nullable String usingMemberId, List<Long> paperSizeIds, boolean hidden) {
}
