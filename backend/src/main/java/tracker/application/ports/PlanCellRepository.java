package tracker.application.ports;

import java.util.List;
import java.util.Map;

import org.jspecify.annotations.Nullable;

import tracker.domain.FunctionOrder;

/** The Detail plan's hours per step and day, the Jira changes not pushed yet, and the order of its functions. */
public interface PlanCellRepository {
    /** @param auto filled by Auto allocate, not typed */
    record Cell(String ref, String day, double hours, boolean auto) {}

    /** A Jira row's changes not pushed yet; a null field keeps Jira's value. */
    /** @param functionName its function renamed: the new name, which takes the old one's place in its Summary; null keeps it */
    record JiraEdit(String issueKey, @Nullable Double remainingH, @Nullable String assigneeId, @Nullable String functionName) {
        public JiraEdit(String issueKey, @Nullable Double remainingH, @Nullable String assigneeId) {
            this(issueKey, remainingH, assigneeId, null);
        }
    }

    /** Cells of the epic's unpushed rows. */
    List<Cell> rowCells(String epic);

    /** Upsert by (ref, day); hours <= 0 deletes. The row id is the part of the ref before ':'. */
    void saveRowCells(List<Cell> cells);

    void deleteRowCells(String epic, boolean autoOnly);

    /** Issue key → cells (Cell.ref = the key), 0-hour ones included. */
    Map<String, List<Cell>> jiraCells(String epic);

    /**
     * Upsert by (key, day); a 0-hour cell is kept (the day is cleared). A key with any row here has pending cells, so Jira's plan
     * from today on no longer shows for it.
     */
    void saveJiraCells(String epic, List<Cell> cells);

    List<JiraEdit> jiraEdits(String epic);

    /** Replaces the edit; an edit with every field null is deleted. */
    void saveJiraEdit(String epic, JiraEdit edit);

    /** Its cells and edit (after a push). */
    void deleteJira(String issueKey);

    /** @param autoOnly only the auto cells go, edits stay */
    void deleteJiraAll(String epic, boolean autoOnly);

    /** The order of the functions of the epic's Tasks, as dragged. */
    FunctionOrder functionOrder(String epic);

    /** Upsert by (Task, function). */
    void saveFunctionOrder(String epic, List<FunctionOrder.Place> places);
}
