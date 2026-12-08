package tracker.application.dto;

import org.jspecify.annotations.Nullable;

/** An epic as Jira gives it; its status as Jira names it and the status's category (new / indeterminate / done). */
public record EpicSnapshot(String key, String project, String summary, String dueDate, @Nullable String statusName,
                           @Nullable String statusCategory) {
    public EpicSnapshot(String key, String project, String summary, String dueDate) {
        this(key, project, summary, dueDate, null, null);
    }
}
