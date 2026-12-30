package tracker.application.ports;

import java.util.Collection;
import java.util.Map;
import java.util.Set;

/** The hours Detail Planning put on each day of a pushed sub-task. */
public interface PlanDayRepository {
    /** Key → date → hours, for the keys that have any. */
    Map<String, Map<String, Double>> find(Collection<String> issueKeys);

    /** The keys among {@code issueKeys} that have hours per day, or had them typed once Done ({@link #saveOwn}). */
    Set<String> linked(Collection<String> issueKeys);

    /** Replaces the hours per day of the sub-task by those of its dates in Jira (a push). */
    void save(String issueKey, Map<String, Double> hoursByDay);

    /** The keys among {@code issueKeys} whose hours per day were last saved by {@link #saveOwn}. */
    Set<String> own(Collection<String> issueKeys);

    /**
     * Replaces the hours per day of a Done sub-task by those typed on the Detail plan, which stand whatever its dates in Jira;
     * empty: it has no planned day left.
     */
    void saveOwn(String issueKey, Map<String, Double> hoursByDay);
}
