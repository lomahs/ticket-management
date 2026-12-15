package tracker.adapters.persistence.devices;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;

import org.jspecify.annotations.Nullable;

import tracker.domain.devices.ProjectRef;

/** Column helpers shared by the device repositories. */
final class Refs {
    private Refs() {
    }

    static ProjectRef project(ResultSet r, String epicCol, String idCol) throws SQLException {
        String epic = r.getString(epicCol);
        long id = r.getLong(idCol);
        return epic != null ? ProjectRef.anken(epic) : ProjectRef.own(id);
    }

    static @Nullable LocalDate date(@Nullable String s) {
        return s == null ? null : LocalDate.parse(s);
    }

    static @Nullable LocalDateTime dateTime(@Nullable String s) {
        return s == null ? null : LocalDateTime.parse(s);
    }

    static @Nullable String text(@Nullable LocalDate d) {
        return d == null ? null : d.toString();
    }

    /** Minutes, the precision of a borrowing. */
    static @Nullable String text(@Nullable LocalDateTime t) {
        return t == null ? null : t.truncatedTo(ChronoUnit.MINUTES).toString();
    }
}
