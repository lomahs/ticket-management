package tracker.domain;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Objects;

import org.jspecify.annotations.Nullable;

/**
 * A function: its sub-tasks grouped by (epic, parent Task, function id).
 *
 * @param parentKey the Jira Task the sub-tasks belong to
 * @param cells     one slot per step of the 5-step workflow, null when that sub-task does not exist
 */
public record Function(String epicKey, String parentKey, String id, String name, List<Issue> cells) {

    public Function {
        cells = Collections.unmodifiableList(new ArrayList<>(cells));
    }

    /** The Create step's assignee: the legacy worker identity, used by Planning only. */
    public String ownerId() {
        Issue create = cells.get(0);
        if (create != null) {
            return create.assigneeId();
        }
        return cells.stream().filter(Objects::nonNull).map(Issue::assigneeId).findFirst().orElse(null);
    }

    private static boolean has(Map<String, Member> members, @Nullable String id, Role role) {
        Member m = id != null ? members.get(id) : null;
        return m != null && m.role() == role;
    }

    /**
     * The function's BA: the Create step's assignee when they have the BA role; else the latest assignee with the BA role in
     * its history (the Create step goes back to PIM to be closed, or was handed over); else none.
     */
    public @Nullable String baId(Map<String, Member> members) {
        Issue create = cells.get(0);
        if (create == null) {
            return null;
        }
        if (has(members, create.assigneeId(), Role.BA)) {
            return create.assigneeId();
        }
        List<String> history = create.assigneeHistory();
        for (int i = history.size() - 1; i >= 0; i--) {
            if (has(members, history.get(i), Role.BA)) {
                return history.get(i);
            }
        }
        return null;
    }

    /**
     * The function's BAL: the first reporter with the BAL role, step by step (the BAL reports Fix comment BAL, JM Review and Fix
     * comment JM; sub-tasks pushed before reported Create); else the first assignee with the BAL role in the BAL Review step's
     * history, then in the history of the steps after it; else none.
     */
    public @Nullable String balId(Map<String, Member> members) {
        for (Issue i : cells) {
            if (i != null && has(members, i.reporterId(), Role.BAL)) {
                return i.reporterId();
            }
        }
        for (int n = 1; n < cells.size(); n++) {
            Issue i = cells.get(n);
            String bal = i == null ? null : i.assigneeHistory().stream().filter(id -> has(members, id, Role.BAL)).findFirst().orElse(null);
            if (bal != null) {
                return bal;
            }
        }
        return null;
    }

    /**
     * The day (YYYY-MM-DD) the BA took the Create step over from another BA: the latest assignment to {@link #baId} that comes
     * after another BA held it. null when no other BA held it before.
     */
    public @Nullable String handoverDay(Map<String, Member> members) {
        String ba = baId(members);
        Issue create = cells.get(0);
        if (ba == null) {
            return null;
        }
        List<IssueEvent> moves = create.events().stream().filter(e -> e.field() == EventField.ASSIGNEE)
                .sorted(Comparator.comparing(IssueEvent::at)).toList();
        boolean otherBa = has(members, create.firstAssigneeId(), Role.BA) && !ba.equals(create.firstAssigneeId());
        String day = null;
        for (IssueEvent e : moves) {
            if (ba.equals(e.toValue()) && otherBa) {
                day = e.at().substring(0, Math.min(10, e.at().length()));
            }
            if (has(members, e.toValue(), Role.BA) && !ba.equals(e.toValue())) {
                otherBa = true;
            }
        }
        return day;
    }

    /** 3 when the function has neither a JM Review nor a Fix comment JM sub-task (the 3-step variant), else 5. */
    public int stepCount() {
        return cells.get(3) == null && cells.get(4) == null ? 3 : Steps.COUNT;
    }

    /** The slots of the function's own steps: the first {@link #stepCount} cells. */
    public List<Issue> steps() {
        return cells.subList(0, stepCount());
    }

    /** Index of the first of the function's steps that is missing or not closed; {@link #stepCount} when all are closed. */
    public int current() {
        int n = stepCount();
        for (int i = 0; i < n; i++) {
            Issue c = cells.get(i);
            if (c == null || c.status() != Status.CLOSED) {
                return i;
            }
        }
        return n;
    }

    /** Every sub-task the function has is closed. */
    public boolean done() {
        return current() >= stepCount();
    }

    /**
     * Not carried out: its Create step exists, and every sub-task it has is Closed with nothing logged. A step without a
     * sub-task in Jira does not hold it back. QnA and Bug Tasks have no such status ({@code TrackerContext.cancelled}).
     */
    public boolean closedUnworked() {
        return cells.get(0) != null && issues().stream().allMatch(c -> c.status() == Status.CLOSED && c.loggedH() <= 0);
    }

    public List<Issue> issues() {
        return cells.stream().filter(Objects::nonNull).toList();
    }
}
