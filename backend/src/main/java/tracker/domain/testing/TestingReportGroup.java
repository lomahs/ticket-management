package tracker.domain.testing;

import java.util.HashSet;
import java.util.List;

import tracker.domain.RuleError;

/** A shared selection of tracked epics in the admin's display order. */
public record TestingReportGroup(long id, String name, List<String> epics) {
    public TestingReportGroup {
        name = name.strip();
        epics = List.copyOf(epics);
        if (name.isEmpty()) throw new RuleError("Enter a report group name");
        if (epics.size() < 2 || new HashSet<>(epics).size() != epics.size()) {
            throw new RuleError("Select at least two different anken without duplicates");
        }
    }
}
