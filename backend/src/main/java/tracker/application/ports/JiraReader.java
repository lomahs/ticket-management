package tracker.application.ports;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import org.jspecify.annotations.Nullable;

import tracker.application.dto.EpicSnapshot;
import tracker.application.dto.IssueSnapshot;
import tracker.application.dto.JiraField;
import tracker.application.dto.JiraIssueType;
import tracker.application.dto.JiraTransition;

/** Reads a Jira site. Failures to reach it raise {@link JiraError}. */
public interface JiraReader {
    /** A view for one sync. Readers that make no remote calls have nothing to count. */
    default JiraReader measured(JiraRequestStats stats) {
        return this;
    }

    /** Bind mapped field IDs for a fetch. Readers serving complete snapshots need no configuration. */
    default JiraReader withFields(List<String> fields) {
        return this;
    }

    /** Parent tickets of the epics and their sub-tasks, optionally only those updated since a moment (null: all). */
    List<IssueSnapshot> search(List<String> epicKeys, @Nullable Instant updatedSince);

    /**
     * As {@link #search} for what was updated since a moment, and the issues whose parent is not the one in {@code parents} (issue
     * key → parent key as stored; an issue not in it counts too): Jira may give an issue another parent and leave its update time.
     */
    default List<IssueSnapshot> changes(List<String> epicKeys, Instant updatedSince, Map<String, String> parents) {
        return search(epicKeys, updatedSince);
    }

    /** The epic, or empty when there is no such issue or it is not an epic. */
    Optional<EpicSnapshot> findEpic(String key);

    Optional<IssueSnapshot> findIssue(String key);

    List<JiraField> listFields();

    boolean testConnection();

    /** The transitions Jira offers from the issue's current status. */
    List<JiraTransition> transitions(String key);

    /** The issue types the project can create. */
    List<JiraIssueType> issueTypes(String project);
}
