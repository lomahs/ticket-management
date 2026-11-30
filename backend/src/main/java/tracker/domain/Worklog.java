package tracker.domain;

import org.jspecify.annotations.Nullable;

/**
 * @param date    the day the work was done (Jira's Started)
 * @param entered the day it was logged in Jira; null when unknown (synced before it was kept)
 */
public record Worklog(String date, String memberId, double hours, String note, @Nullable String entered) {

    public Worklog(String date, String memberId, double hours, String note) {
        this(date, memberId, hours, note, null);
    }

    public Worklog(String date, String memberId, double hours) {
        this(date, memberId, hours, "");
    }
}
