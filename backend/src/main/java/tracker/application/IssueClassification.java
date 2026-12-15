package tracker.application;

import java.util.HashMap;
import java.util.Map;

import org.jspecify.annotations.Nullable;

import tracker.application.settings.TrackerSettings;
import tracker.domain.Issue;
import tracker.domain.IssueKind;
import tracker.domain.Naming;
import tracker.domain.StepKind;

/** Derives the same fields from a Jira import or a stored issue, including currently hidden Tasks. */
public final class IssueClassification {
    private final TrackerSettings s;
    private final Map<String, Naming.CompiledRule> rules = new HashMap<>();

    public IssueClassification(TrackerSettings settings) {
        s = settings;
    }

    /** The rule of one epic, compiled on first use; the default when the epic is unknown. */
    private Naming.CompiledRule ruleOf(@Nullable String epic) {
        String key = epic == null ? "" : epic;
        return rules.computeIfAbsent(key, k -> {
            TrackerSettings.NameRules nr = s.nameRulesOf(epic);
            return Naming.compileRule(nr.rule, nr.aliases);
        });
    }

    public Issue derive(Issue issue, @Nullable Issue parent) {
        boolean isParent = issue.kind() == IssueKind.PARENT;
        String epic = isParent ? issue.parentKey() : parent != null ? parent.epicKey() : "";
        String phase = isParent ? s.structureOf(epic).phaseOfTask(issue.summary()) : parent != null ? parent.phase() : "";
        String functionId = null;
        String functionName = null;
        StepKind step = null;
        // A function step has a step under a workflow Task; a single ticket (no function id, a name) matches the rule
        // without one, or sits under a Task whose template turns the workflow off. A Summary matching nothing is neither.
        if (!isParent) {
            boolean workflow = parent == null || s.structureOf(epic).hasWorkflow(parent.summary());
            Naming.Parsed p = Naming.parseSummary(ruleOf(epic), issue.summary());
            String key = p != null ? Naming.functionKey(p) : null;
            if (workflow && key != null && p.step() != null) {
                functionId = key;
                functionName = p.values().get("function");
                step = p.step();
            } else if (p != null || !workflow) {
                functionName = p != null ? Naming.itemName(p, issue.summary()) : issue.summary().strip();
            }
        }
        return new Issue(issue.key(), issue.project(), epic, issue.parentKey(), issue.kind(), issue.summary(), phase,
                issue.status(), issue.assigneeId(), issue.plannedStart(), issue.plannedEnd(), issue.estimateH(), issue.remainingH(),
                issue.created(), issue.jiraStatus(), functionId, functionName, step, issue.worklogs(), issue.events(),
                issue.reporterId(), issue.labels());
    }
}
