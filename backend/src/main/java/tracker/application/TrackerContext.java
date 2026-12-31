package tracker.application;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import org.jspecify.annotations.Nullable;

import tracker.application.settings.TrackerSettings;
import tracker.domain.Anken;
import tracker.domain.Burndown;
import tracker.domain.Capacity;
import tracker.domain.Effort;
import tracker.domain.EventField;
import tracker.domain.Flags;
import tracker.domain.Function;
import tracker.domain.Issue;
import tracker.domain.IssueEvent;
import tracker.domain.IssueFlags;
import tracker.domain.IssueKind;
import tracker.domain.IssueSchedule;
import tracker.domain.Leave;
import tracker.domain.Member;
import tracker.domain.Numbers;
import tracker.domain.PhaseGroups;
import tracker.domain.PlanDays;
import tracker.domain.ScheduleRules;
import tracker.domain.Status;
import tracker.domain.Steps;
import tracker.domain.StepKind;
import tracker.domain.StepWeights;
import tracker.domain.TaskTemplate;
import tracker.domain.Text;
import tracker.domain.WorkCalendar;

/** The loaded team context: members, calendar, the issues of the anken in scope and the flags derived from them. */
public final class TrackerContext {
    /** The types of a Task whose functions have no Cancel status. */
    private static final Set<String> NEVER_CANCELLED = Set.of(TaskTemplate.QNA, TaskTemplate.BUG);

    public final String today;
    public final TrackerSettings settings;
    public final Map<String, Member> members;
    public final List<Anken> anken;
    public final List<Issue> issues;
    public final List<Leave> leaves;
    public final WorkCalendar cal;
    /** The members of the scope's anken (from {@code anken_members}), distinct and sorted by id; {@link #members} holds everyone. */
    public final List<String> people;
    /** Epic to the member ids of its anken, for the epics in scope. */
    public final Map<String, Set<String>> ankenMembers;
    public final List<Function> functions = new ArrayList<>();
    public final Map<String, IssueFlags> flags = new LinkedHashMap<>();
    /** Start, finish and effort labels of every issue; {@link #flags} derive late and tone from them. */
    public final Map<String, IssueSchedule> schedule = new LinkedHashMap<>();
    /** The legacy worker identity (the Create step's assignee) by key: Planning and Capacity only (spec §4). */
    public final Map<String, String> owner = new LinkedHashMap<>();
    private final Map<String, String> planOwner = new LinkedHashMap<>();
    private final Map<String, List<Effort.PlanShare>> planShares = new LinkedHashMap<>();
    private final Map<String, Function> functionOf = new LinkedHashMap<>();
    /** The sub-tasks of the cancelled functions, by key. */
    private final Set<String> cancelled = new HashSet<>();
    /** Detail Planning's hours per day of the pushed sub-tasks, by key. */
    private final Map<String, Map<String, Double>> savedPlanDays;
    /** The sub-tasks whose {@link #savedPlanDays} were typed on the Detail plan once Done. */
    private final Set<String> ownPlanDays;

    TrackerContext(String today, TrackerSettings settings, Map<String, Member> members, List<Anken> anken, List<Issue> issues,
                   List<Leave> leaves, WorkCalendar cal, List<String> people, Map<String, Set<String>> ankenMembers,
                   Map<String, Map<String, Double>> savedPlanDays, Set<String> ownPlanDays) {
        this.today = today;
        this.settings = settings;
        this.members = members;
        this.anken = anken;
        this.issues = issues;
        this.leaves = leaves;
        this.cal = cal;
        this.people = people;
        this.ankenMembers = ankenMembers;
        this.savedPlanDays = savedPlanDays;
        this.ownPlanDays = ownPlanDays;
    }

    /** Whether the member is in the anken of {@code epic}; false for an epic outside the scope. */
    public boolean isMember(String epic, String memberId) {
        return ankenMembers.getOrDefault(epic, Set.of()).contains(memberId);
    }

    /** "Name is not a member of Anken title", the error of a write that names someone outside the ticket's anken. */
    public String notAMember(String epic, String memberId) {
        Member m = members.get(memberId);
        return (m != null ? m.name() : memberId) + " is not a member of " + anken(epic).map(Anken::title).orElse(epic);
    }

    public List<Issue> subtasks() {
        return issues.stream().filter(i -> i.kind() == IssueKind.SUBTASK).toList();
    }

    public List<Issue> parents() {
        return issues.stream().filter(i -> i.kind() == IssueKind.PARENT).toList();
    }

    public Optional<Issue> issue(String key) {
        return issues.stream().filter(i -> i.key().equals(key)).findFirst();
    }

    public Optional<Anken> anken(String key) {
        return anken.stream().filter(a -> a.key().equals(key)).findFirst();
    }

    /** The legacy worker: Planning and Capacity only (spec §4). Every other number reads {@link #planOwner}. */
    public String worker(Issue i) {
        return Flags.workerOf(i, owner.get(i.key()));
    }

    /** The one person who stands for the plan of {@code i} ({@link Effort#planOwner}); null on JM Review. */
    public @Nullable String planOwner(Issue i) {
        return planOwner.get(i.key());
    }

    /** Who carries the planned hours of {@code i} and their parts ({@link Effort#planShares}); none on JM Review. */
    public List<Effort.PlanShare> planShares(Issue i) {
        return planShares.getOrDefault(i.key(), List.of());
    }

    /** The function {@code i} is a step of; null for any other issue. */
    public @Nullable Function function(Issue i) {
        return functionOf.get(i.key());
    }

    /**
     * Whether {@code fn} is cancelled: closed without being carried out ({@link Function#closedUnworked}), under a Task that is
     * neither QnA nor Bug. It counts in no total, progress, effort or burndown (docs/rules.md).
     */
    public boolean cancelled(Function fn) {
        return fn.issues().stream().anyMatch(this::cancelled);
    }

    /** Whether {@code i} is a step of a cancelled function. */
    public boolean cancelled(Issue i) {
        return cancelled.contains(i.key());
    }

    /** {@code subtasks} without those of the cancelled functions: the ones totals, progress and effort are made of. */
    public List<Issue> counted(List<Issue> subtasks) {
        return cancelled.isEmpty() ? subtasks : subtasks.stream().filter(i -> !cancelled(i)).toList();
    }

    /** Whether a burndown is drawn from {@code i}: planned dates and an estimate, JM Review aside. */
    public static boolean inBurndown(Issue i) {
        return Text.hasText(i.plannedStart()) && Text.hasText(i.plannedEnd()) && i.estimateH() > 0 && !Steps.isJmReview(i);
    }

    /** The cancelled functions among {@code subtasks} (all of them {@link #inBurndown}), by the day they were cancelled. */
    public Burndown.CancelledWork cancelledWork(List<Issue> subtasks) {
        List<Issue> gone = subtasks.stream().filter(this::cancelled).toList();
        if (gone.isEmpty()) {
            return Burndown.CancelledWork.NONE;
        }
        Map<String, List<Issue>> byFunction = new LinkedHashMap<>();
        gone.forEach(i -> byFunction.computeIfAbsent(functionOf.get(i.key()).issues().getFirst().key(), k -> new ArrayList<>()).add(i));
        List<Burndown.CancelledFunction> fns = new ArrayList<>();
        byFunction.forEach((create, issues) -> {
            Function fn = functionOf.get(create);
            String task = issue(fn.parentKey()).map(t -> PhaseGroups.taskName(t.summary())).orElse(fn.parentKey());
            fns.add(new Burndown.CancelledFunction(create, task, fn.name(), Flags.closedOn(fn),
                    Numbers.round(issues.stream().mapToDouble(Issue::estimateH).sum(), 2)));
        });
        fns.sort(Comparator.comparing((Burndown.CancelledFunction f) -> Text.orElse(f.date(), "")).thenComparing(Burndown.CancelledFunction::function));
        return new Burndown.CancelledWork(List.copyOf(fns), gone.stream().map(this::burndownItem).toList());
    }

    /** The planned load of {@code i}, one item per share; after a BA handover the BA's part is the remaining estimate. */
    public List<Capacity.PlanItem> planItems(Issue i) {
        Function fn = function(i);
        String ba = fn == null ? null : fn.baId(members);
        List<Capacity.PlanItem> out = new ArrayList<>();
        for (Effort.PlanShare s : planShares(i)) {
            Capacity.PlanItem it = Effort.planItem(i, s.memberId(), s.memberId().equals(ba) ? fn.handoverDay(members) : null, s.fraction());
            if (it != null) {
                out.add(it);
            }
        }
        return out;
    }

    /** The hours planned on each day of {@code i}, which its plan remain counts down by ({@link PlanDays#of}). */
    public Map<String, Double> planDays(Issue i) {
        return PlanDays.of(i, worker(i, planOwner(i)), savedPlanDays.get(i.key()), ownPlan(i), cal);
    }

    /** Whether the days of {@code i} were typed on the Detail plan while Done, and it still is: they stand whatever its dates in Jira. */
    private boolean ownPlan(Issue i) {
        return (i.status() == Status.RESOLVED || i.status() == Status.CLOSED) && ownPlanDays.contains(i.key());
    }

    /** Detail Planning's raw hours per day of {@code i}, whether or not they add up to its estimate; null when none. */
    public @Nullable Map<String, Double> savedPlanDays(Issue i) {
        Map<String, Double> days = savedPlanDays.get(i.key());
        return days == null || days.isEmpty() ? null : days;
    }

    /**
     * The hours per day Detail Planning shows for {@code i}, all its people together: its saved days when they are all within its
     * Planned Start and End in Jira, else {@link #planDays}. A Done sub-task's days typed there show as they are, none left too.
     */
    public Map<String, Double> detailPlanDays(Issue i) {
        if (ownPlan(i)) {
            return savedPlanDays.getOrDefault(i.key(), Map.of());
        }
        Map<String, Double> saved = savedPlanDays(i);
        String from = i.plannedStart();
        String to = i.plannedEnd();
        boolean within = saved != null && Text.hasText(from) && Text.hasText(to)
                && saved.keySet().stream().allMatch(d -> d.compareTo(from) >= 0 && d.compareTo(to) <= 0);
        return within ? saved : planDays(i);
    }

    /** The planned load of {@code i} on Detail Planning's days ({@link #detailPlanDays}), one item per share and day. */
    public List<Capacity.PlanItem> detailPlanItems(Issue i) {
        List<Capacity.PlanItem> out = new ArrayList<>();
        Map<String, Double> days = detailPlanDays(i);
        for (Effort.PlanShare s : planShares(i)) {
            days.forEach((d, h) -> out.add(new Capacity.PlanItem(i.key(), s.memberId(), d, d, h * s.fraction())));
        }
        return out;
    }

    /** {@code i} for a burndown. */
    public Burndown.Item burndownItem(Issue i) {
        return new Burndown.Item(i.key(), i.plannedStart(), i.plannedEnd(), i.estimateH(), planDays(i), i.worklogs(),
                i.status() == Status.CLOSED ? 0 : i.remainingH(), estimateChanges(i), remainingChanges(i));
    }

    /** The Remaining Estimate changes of {@code i}, in changelog order. */
    static List<Burndown.RemainingChange> remainingChanges(Issue i) {
        return i.events().stream().filter(e -> e.field() == EventField.REMAINING)
                .map(e -> new Burndown.RemainingChange(e.at(), e.fromValue() == null ? null : hours(e.fromValue()),
                        e.toValue() == null ? null : hours(e.toValue()))).toList();
    }

    /** The Original Estimate changes of {@code i} by day, in hours added; a blank side counts as 0. */
    static Map<String, Double> estimateChanges(Issue i) {
        Map<String, Double> out = new HashMap<>();
        for (IssueEvent e : i.events()) {
            if (e.field() == EventField.ESTIMATE) {
                out.merge(e.at(), hours(e.toValue()) - hours(e.fromValue()), Numbers::sum);
            }
        }
        return out;
    }

    private static double hours(@Nullable String v) {
        return v == null ? 0 : Double.parseDouble(v);
    }

    private static String worker(Issue i, @Nullable String planOwner) {
        return Text.hasText(planOwner) ? planOwner : Text.orElse(i.assigneeId(), "");
    }

    public TaskCard card(Issue i) {
        IssueFlags f = flags.get(i.key());
        String[] span = Flags.actualSpan(i);
        boolean closed = i.status() == Status.CLOSED;
        return new TaskCard(
                i.key(), i.summary(), i.project(), i.epicKey(), i.kind() == IssueKind.SUBTASK ? i.parentKey() : null, i.phase(), i.functionId(), i.functionName(),
                i.step() != null ? i.step().value() : null, i.status().value(), i.jiraStatus(), i.assigneeId(), worker(i), planOwner(i),
                i.plannedStart(), i.plannedEnd(), Numbers.round(i.estimateH(), 2), Numbers.round(i.loggedH(), 2),
                closed ? 0 : Numbers.round(i.remainingH(), 2),
                span != null ? span[0] : null, span != null ? span[1] : null,
                f.isCurrent(), f.late(), f.lateDays(), f.soon(), f.over(), f.tone(), f.heldDays(), f.rounds(),
                schedule.get(i.key()));
    }

    /** Derives functions (the sub-tasks of one feature, by step), then the schedule labels and flags of every issue. */
    void deriveFlags() {
        functions.addAll(Flags.buildFunctions(subtasks()));
        Map<String, String> typeOf = new HashMap<>();
        parents().forEach(p -> typeOf.put(p.key(), settings.structureOf(p.epicKey()).typeOfTask(p.summary())));
        functions.stream().filter(Function::closedUnworked).filter(f -> !NEVER_CANCELLED.contains(typeOf.getOrDefault(f.parentKey(), "")))
                .forEach(f -> f.issues().forEach(i -> cancelled.add(i.key())));
        for (Function fn : functions) {
            for (int idx = 0; idx < fn.cells().size(); idx++) {
                Issue c = fn.cells().get(idx);
                if (c != null) {
                    owner.put(c.key(), fn.ownerId());
                    StepWeights w = settings.stepWeightsOf(c.epicKey());
                    planOwner.put(c.key(), Effort.planOwner(fn, c, members, w));
                    planShares.put(c.key(), Effort.planShares(fn, c, members, w));
                    functionOf.put(c.key(), fn);
                    flags.put(c.key(), Flags.issueFlags(c, idx == fn.current(), members, today, settings.thresholds, schedule(c)));
                }
            }
        }
        for (Issue i : issues) {
            if (!flags.containsKey(i.key())) {
                owner.put(i.key(), null);
                planOwner.put(i.key(), Effort.planOwner(null, i, members));
                planShares.put(i.key(), Effort.planShares(null, i, members, settings.stepWeightsOf(i.epicKey())));
                flags.put(i.key(), Flags.issueFlags(i, i.status() != Status.CLOSED, members, today, settings.thresholds, schedule(i)));
            }
        }
    }

    /** Computes and keeps the schedule labels of {@code i}; its plan owner must be known already. */
    private IssueSchedule schedule(Issue i) {
        IssueSchedule s = ScheduleRules.of(i, planOwner(i), today, cal, savedPlanDays.get(i.key()), ownPlan(i));
        schedule.put(i.key(), s);
        return s;
    }
}
