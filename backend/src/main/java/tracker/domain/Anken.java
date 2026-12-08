package tracker.domain;

import org.jspecify.annotations.Nullable;

/**
 * A tracked Jira epic.
 *
 * @param status the epic's own status value (N / W / R / C), null until a sync reads it
 */
public record Anken(String key, String project, String title, String dueDate, @Nullable String status) {
    public Anken(String key, String project, String title, String dueDate) {
        this(key, project, title, dueDate, null);
    }
}
