package tracker.application.dto;

/**
 * @param date    YYYY-MM-DD the work was done
 * @param entered YYYY-MM-DD it was logged in Jira
 */
public record WorklogSnapshot(UserSnapshot author, String date, double hours, String comment, String entered) {
}
