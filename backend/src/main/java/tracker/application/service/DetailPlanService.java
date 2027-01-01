package tracker.application.service;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumMap;
import java.util.HashMap;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.function.Consumer;
import java.util.stream.Stream;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import tracker.application.AppError.Conflict;
import tracker.application.AppError.Invalid;
import tracker.application.AppError.NotFound;
import tracker.application.TrackerContext;
import tracker.application.JiraValues;
import tracker.application.TrackerContextLoader;
import tracker.application.dto.IssueSnapshot;
import tracker.application.dto.JiraRequest;
import tracker.application.ports.EstimationRepository;
import tracker.application.ports.JiraReader;
import tracker.application.ports.MasterScheduleRepository;
import tracker.application.ports.OnboardingRepository;
import tracker.application.ports.PlanCellRepository;
import tracker.application.ports.PlanCellRepository.Cell;
import tracker.application.ports.PlanCellRepository.JiraEdit;
import tracker.application.ports.PlanDayRepository;
import tracker.application.ports.PlanVersionRepository;
import tracker.application.settings.TrackerSettings.FieldMapping;
import tracker.domain.Allocations;
import tracker.domain.Anken;
import tracker.domain.AnkenScope;
import tracker.domain.AutoAllocSettings;
import tracker.domain.Baseline;
import tracker.domain.AutoPicks;
import tracker.domain.Capacity;
import tracker.domain.Dates;
import tracker.domain.Scheduling;
import tracker.domain.DetailMatrix;
import tracker.domain.DetailScheduler;
import tracker.domain.DraftAnken;
import tracker.domain.Effort;
import tracker.domain.DetailScheduler.DayOverrun;
import tracker.domain.DetailScheduler.Placed;
import tracker.domain.EstimationRow;
import tracker.domain.FunctionOrder;
import tracker.domain.Issue;
import tracker.domain.MasterSchedule;
import tracker.domain.Numbers;
import tracker.domain.PlanRows;
import tracker.domain.RuleError;
import tracker.domain.StepEdit;
import tracker.domain.Onboarding;
import tracker.domain.PhaseGroups;
import tracker.domain.Role;
import tracker.domain.ScheduleVersion;
import tracker.domain.ScheduleVersion.PhaseRow;
import tracker.domain.Status;
import tracker.domain.StepKind;
import tracker.domain.StepWeights;
import tracker.domain.Text;
import tracker.domain.Viewer;
import tracker.domain.WorkCalendar;
import tracker.application.service.AnkenService.ParentOption;
import tracker.application.service.TicketService.BatchPreview;
import tracker.application.service.TicketService.BatchResult;
import tracker.application.service.TicketService.ExpectedChange;
import tracker.application.service.TicketService.ExpectedUpdate;
import tracker.application.service.TicketService.NewTicket;
import tracker.application.service.TicketService.TicketChanges;
import tracker.application.service.TicketService.TicketUpdate;

/** The detail plan: who does each row and the dates that follow; then the push to Jira. The Master schedule is made from it. */
@Service
public class DetailPlanService {
    private final TrackerContextLoader context;
    private final EstimationRepository estimation;
    private final MasterScheduleRepository versions;
    private final AllocationService allocations;
    private final TicketService tickets;
    private final OnboardingRepository onboarding;
    private final EstimationService estimations;
    private final PlanDayRepository planDays;
    private final PlanCellRepository cells;
    private final PlanVersionRepository planVersions;
    private final JiraReader reader;
    private final Clock clock;
    private final TransactionTemplate tx;

    public DetailPlanService(TrackerContextLoader context, EstimationRepository estimation, MasterScheduleRepository versions,
                             AllocationService allocations, TicketService tickets, OnboardingRepository onboarding,
                             EstimationService estimations, PlanDayRepository planDays, PlanCellRepository cells,
                             PlanVersionRepository planVersions, JiraReader reader, Clock clock, TransactionTemplate tx) {
        this.context = context;
        this.estimation = estimation;
        this.versions = versions;
        this.allocations = allocations;
        this.tickets = tickets;
        this.onboarding = onboarding;
        this.estimations = estimations;
        this.planDays = planDays;
        this.cells = cells;
        this.planVersions = planVersions;
        this.reader = reader;
        this.clock = clock;
        this.tx = tx;
    }

    /** @param baId the BA of a function, or the one member of a row without steps */
    public record RowAssign(long rowId, @Nullable String baId, @Nullable String balId, @Nullable String jmId) {
    }

    /** @param order the unpushed rows' ids in their new order */
    public record DraftIn(List<Long> order, List<RowAssign> assigns) {
    }

    /** @param auto filled by Auto allocate, not typed */
    public record DayHours(String day, double hours, boolean auto) {
    }

    /**
     * One step of a function, a ticket, or a sub-task in Jira.
     *
     * @param ref       the step's ref ("12:create", or "12" for a ticket) of a row, the issue key of a sub-task in Jira
     * @param rowId     the estimation row; null for a sub-task in Jira
     * @param issueKey  the sub-task in Jira; null for a row not pushed yet
     * @param phase     the row's phase; the phase group of a sub-task's Task
     * @param step      the step's value ("create", "balr", …); null for a ticket
     * @param summary   the sub-task's Summary (by Settings › Name rules for a row)
     * @param picId     who it is (or will be) assigned to: a pending PIC first (a row's step shows its PIC, the person its effort
     *                  counts for, by {@code picSlot})
     * @param reporterId a row's step: who will report it by Settings › Step weights (the anken's first PIM for a PIM); a
     *                  sub-task's reporter in Jira
     * @param totalH    a row's step effort; Spent + Remaining for a sub-task in Jira (Spent alone once Closed)
     * @param spentH    logged hours (Jira only; 0 otherwise)
     * @param plannedH  a row's hours in its cells; a sub-task's Spent + its cells from today on
     * @param notYetH   Total − Planned
     * @param start     the first day with hours; {@code end} the last; null without cells
     * @param cells     the hours planned per day, by day
     * @param logged    logged hours by day (Jira only)
     * @param pending   a Jira row with changes not pushed yet
     * @param closed    a sub-task in Jira that is done (Resolved or Closed): shown as Done, it counts for nothing and only its hours
     *                  per day can change, saved here at once and never sent to Jira
     * @param outOfOrder starts before the previous step of its function ends
     * @param edited    its effort was set by hand instead of Create × its weight
     * @param planEstimateH Plan Estimation: a row's step effort; a sub-task's Original Estimate (planning only, no actuals)
     * @param planH         Planned effort: the hours of every day in {@code cells}
     * @param planNotYetH   Not yet plan effort: Plan Estimation − Planned effort
     * @param subphase      the Task the line's function goes under, by its name (a row's subphase; a sub-task's parent); empty if none
     * @param picSlot       a row's step only: whose person the step's PIC cell picks — "jm" on JM Review (the JM carries it in
     *                      the plan, its effort counts for nobody), "bal" on a step the BAL has a share of by Settings › Step
     *                      weights, else "ba"; "ba" on a ticket
     * @param linkedRowId   a sub-task in Jira only: the unpushed row it is a step of (same Task and function), which shows its
     *                      other steps; null when none
     * @param actualRemainingH a sub-task in Jira only: its Remaining Estimate in Jira now (Forecast estimation), shown for
     *                      reference; nothing is computed from it. Null for a row's step
     * @param functionOrder its function's place among those of its Task, as dragged here ({@link #reorder}); null when never ordered:
     *                      it comes after those that are
     * @param cancelled     a step of a cancelled function: Closed, and its hours count in no sum
     */
    // issue_key named outright: the OpenAPI resolver leaves "issueKey" (a name starting "is") unconverted
    public record MatrixLine(String ref, @Nullable Long rowId, @JsonProperty("issue_key") @Nullable String issueKey, String phase, String function,
                             @Nullable String step, String summary, @Nullable String picId, @Nullable String reporterId,
                             double totalH, double spentH, double plannedH, double notYetH, @Nullable String start, @Nullable String end,
                             List<DayHours> cells, List<DayHours> logged, boolean closed, boolean pending, boolean outOfOrder,
                             boolean removed, boolean edited, double planEstimateH, double planH, double planNotYetH,
                             String subphase, @Nullable String picSlot, @Nullable Long linkedRowId,
                             @Nullable Double actualRemainingH, @Nullable Integer functionOrder, boolean cancelled, @Nullable String taskKey, List<String> requiredSlots) {
    }

    /**
     * What a member has on a day.
     *
     * @param key   the Jira key of a sub-task already in Jira, the anken's epic key for work on another anken in the viewer's
     *              scope; null for a sub-task of this plan and for another anken outside the scope
     * @param title    the sub-task's Summary, or the other anken's title
     * @param subphase the sub-task's sub-phase (its Task); null for another anken
     * @param function the sub-task's function; null for another anken
     * @param step     the sub-task's step ("create", "balr", …); null for a ticket and another anken
     * @param other    work on another anken (its open sub-tasks there, shared by the step weights)
     */
    public record DayItem(@Nullable String key, String title, @Nullable String subphase, @Nullable String function, @Nullable String step,
                          double hours, boolean other) {
    }

    /**
     * A member's day in the plan's window.
     *
     * @param plannedH   hours planned on this anken: this plan and the open sub-tasks already in Jira
     * @param workingH   the hours the member works that day: Settings › Standard working hours × the share of the day they work (as
     *                   Effort › Timesheet), 0 on a day off; {@code plannedH} above it is an overrun
     * @param off        why the member does not work that day (weekend, holiday, leave); null on a working day
     * @param otherH     hours planned on the other anken the member works on
     * @param items      what makes up {@code plannedH} and {@code otherH}
     * @param underEffort a group of the member's tasks that day is at its Auto allocate cap, and {@code plannedH} is at least the
     *                    under-effort margin below the hours the member may be given that day (Auto allocate settings)
     */
    public record DayLoad(String memberId, String date, double plannedH, double workingH, @Nullable String off, double otherH,
                          List<DayItem> items, boolean underEffort) {
    }

    /**
     * @param window       the day columns: working days from the earliest of today and the first cell to the latest of the
     *                     {@value #DAYS_AHEAD}th working day after today and the last cell
     * @param lines        a line per step of the unpushed rows (removed ones included) in row order, then a line per sub-task of
     *                     the anken in Jira, by phase and function
     * @param days         the members with hours in the plan, day by day over {@code window}; over {@code windowAhead}, only their
     *                     days off and the days with hours
     * @param problems     what keeps the plan from being computed by Auto allocate, and from being pushed
     * @param pushBlockers why Push is refused, besides {@code problems}: a line whose days do not add up to its Plan Estimation
     *                     (Not yet plan), or out of step order
     * @param byHand       the slots of the unpushed rows picked by hand (not by Auto allocate), for the rows with any
     * @param lastVersionAt when the last version of the plan was saved; null when none was
     * @param windowDone   {@code window} over the cells of the Done lines too: the day columns while those lines show
     * @param windowAhead  the days after {@code window} a cell can be typed on, to {@value #MAX_DAYS_AHEAD} days after today: the
     *                     day columns that show when asked for
     * @param issues       {@code problems}, and the Not yet plan and step order of every line, each on the row or line it is about
     *                     (those of a line the push does not send, a sub-task in Jira not changed here, do not refuse it)
     */
    public record DetailPlanView(List<EstimationRow> rows, List<EstimationService.TaskOption> tasks, List<String> window,
                                 List<MatrixLine> lines, List<DayOverrun> overDay, List<DayLoad> days,
                                 List<String> problems, List<String> pushBlockers, List<HandPicks> byHand, @Nullable String lastVersionAt,
                                 List<PlanIssue> issues, List<String> windowDone, List<String> windowAhead) {
    }

    /**
     * A problem of the plan where it shows: on a row ({@code rowId}) or a line ({@code ref}), or on the plan as a whole (both null).
     *
     * @param field   what is wrong: task, pic_ba, pic_bal, pic_jm (the person of that slot), not_yet (Not yet plan left or planned
     *                over the Plan Estimation), order (out of step order), epic (no epic yet)
     * @param message what is wrong, naming the row or the line it is on
     * @param detail  what is wrong, without naming them: for a place that already shows which row or line it is
     */
    public record PlanIssue(@Nullable Long rowId, @Nullable String ref, String field, String message, String detail) {
        /** A problem of {@code subject} (a row or a line, as it is named): "{subject}: {detail}". */
        static PlanIssue of(@Nullable Long rowId, @Nullable String ref, String field, String subject, String detail) {
            return new PlanIssue(rowId, ref, field, subject + ": " + detail, detail);
        }
    }

    /** Which slots of a row hold someone picked by hand. */
    public record HandPicks(long rowId, boolean ba, boolean bal, boolean jm) {
    }

    /**
     * A change to one sub-task of the plan; the fields replace what the step had.
     *
     * @param step    the step's value; null or blank for a ticket
     * @param effortH null: Create × the step's weight (for Create and a ticket: the row's effort, which it then sets)
     */
    public record StepIn(long rowId, @Nullable String step, @Nullable Double effortH, boolean removed) {
    }

    /** Hours typed in one cell: {@code ref} is a step's ref of an unpushed row or the key of a sub-task in Jira; 0 clears it. */
    public record CellIn(String ref, String day, double hours) {
    }

    /**
     * What to push: {@code refs} the lines picked (all when null), {@code force} past Not yet plan and steps out of order.
     */
    public record PushIn(@Nullable List<String> refs, boolean force) {
        public static final PushIn ALL = new PushIn(null, false);
    }

    /** The lines (refs) of the functions to shift, and by how many working days: negative is earlier. */
    public record ShiftIn(List<String> refs, int days) {
    }

    /**
     * A change to a sub-task in Jira, kept until the push.
     *
     * @param totalH Spent + Remaining wanted; null keeps it
     * @param picId  null keeps it
     */
    public record JiraLineIn(@Nullable Double totalH, @Nullable String picId) {
    }

    /** A function (3 or 5 steps) or a ticket ({@code steps} null) added to the estimation from the plan. */
    public record NewRowIn(String taskKey, String functionName, @Nullable Integer steps, double effortH) {
    }

    /** The computed plan of an anken's unpushed rows, with what it needs to be pushed. */
    record Computed(TrackerContext ctx, List<EstimationRow> rows, Map<Long, List<PlanRows.RowStep>> stepsOf,
                    Map<String, String> names, List<Placed> placed, List<DetailScheduler.Part> parts, StepWeights weights, Elsewhere elsewhere,
                    DetailPlanView view) {
    }

    /** The plan as it shows. */
    public DetailPlanView view(AnkenScope scope, String epic) {
        return compute(scope, epic).view();
    }

    /**
     * Saves the plan as it shows (rows, and per line its PIC, Total and cells) as a version; returns the plan that follows.
     *
     * @param baseline from Planning → Detail plan: refused until every line is in Jira, nothing waits to be pushed and Jira
     *                 still has what the app has; the version then keeps each sub-task's Original Estimate, Task, plan owner
     *                 and hours per day, and the first such version is the anken's Baseline plan. Onboarding saves without.
     * @param reason   why it is saved; kept with the Master schedule version saved with it ({@link MasterRows})
     * @throws Invalid when the reason is blank, before anything is written
     */
    public DetailPlanView saveVersion(Viewer actor, AnkenScope scope, String epic, boolean baseline, String reason) {
        if (reason == null || reason.isBlank()) {
            throw new Invalid("Say why the plan is saved", "reason");
        }
        DetailPlanView v = view(scope, epic);
        List<Map<String, Object>> rows = new ArrayList<>();
        for (EstimationRow r : v.rows()) {
            Map<String, Object> o = new LinkedHashMap<>();
            o.put("id", r.id());
            o.put("ba_id", r.baId());
            o.put("bal_id", r.balId());
            o.put("jm_id", r.jmId());
            rows.add(o);
        }
        List<Map<String, Object>> lines = new ArrayList<>();
        for (MatrixLine l : v.lines()) {
            Map<String, Object> o = new LinkedHashMap<>();
            o.put("ref", l.ref());
            o.put("summary", l.summary());
            o.put("pic_id", l.picId());
            o.put("total_h", l.totalH());
            Map<String, Double> cellMap = new LinkedHashMap<>();
            l.cells().forEach(c -> cellMap.put(c.day(), c.hours()));
            o.put("cells", cellMap);
            lines.add(o);
        }
        Map<String, Object> plan = Map.of("rows", rows, "lines", lines);
        TrackerContext ctx = context.load(scope);
        String body = baseline ? Baselines.body(plan, baselineItems(ctx, epic, v)) : Baselines.write(plan);
        String at = Instant.now(clock).toString();
        List<PhaseRow> master = MasterRows.of(ctx.settings, epic, v.lines());
        tx.executeWithoutResult(status -> {
            planVersions.add(epic, at, actor.name(), body, baseline);
            versions.add(new ScheduleVersion(0, epic, at, actor.email(), reason.strip(), master));
        });
        return view(scope, epic);
    }

    /** What a version keeps for the Baseline plan, once the plan is in Jira and up to date with it. */
    private List<Baseline.Item> baselineItems(TrackerContext ctx, String epic, DetailPlanView v) {
        List<String> refused = new ArrayList<>();
        if (DraftAnken.isKey(epic)) {
            refused.add(LINK_EPIC);
        }
        long open = v.rows().stream().filter(r -> !r.pushed()).count();
        if (open > 0) {
            refused.add(open + (open == 1 ? " row is" : " rows are") + " not in Jira yet: push first");
        }
        long pending = v.lines().stream().filter(l -> l.issueKey() != null && l.pending() && !l.closed()).count(); // a Done one is not sent
        if (pending > 0) {
            refused.add(pending + (pending == 1 ? " sub-task has" : " sub-tasks have") + " changes not pushed: push or clear them first");
        }
        if (!refused.isEmpty()) {
            throw new Invalid("A version is saved once the plan is in Jira. " + String.join("; ", refused), "plan");
        }
        List<Issue> subs = ctx.subtasks().stream().filter(i -> i.epicKey().equals(epic)).toList();
        List<String> differ = differFromJira(ctx, epic, subs);
        if (!differ.isEmpty()) {
            throw new Invalid("Jira has changed since the last sync: " + String.join("; ", differ) + ". Sync, then save the version again", "plan");
        }
        Map<String, MatrixLine> byKey = new HashMap<>();
        v.lines().stream().filter(l -> l.issueKey() != null).forEach(l -> byKey.put(l.issueKey(), l));
        List<Baseline.Item> out = new ArrayList<>();
        for (Issue i : ctx.counted(subs)) {
            // the sub-tasks the burndown draws: dated, with an estimate, JM Review and cancelled functions aside
            if (!TrackerContext.inBurndown(i)) {
                continue;
            }
            MatrixLine l = byKey.get(i.key());
            Map<String, Double> days = new TreeMap<>();
            if (l != null && !(l.closed() && l.pending())) { // a Done one's changes here never reach Jira: Jira's plan is its plan
                l.cells().forEach(c -> days.merge(c.day(), c.hours(), Numbers::sum));
            } else {
                days.putAll(ctx.planDays(i));
            }
            out.add(new Baseline.Item(i.key(), i.estimateH(), i.parentKey(), Objects.requireNonNullElse(ctx.planOwner(i), ""), days));
        }
        return out;
    }

    /**
     * The sub-tasks whose Original Estimate or planned dates in Jira differ from the app's, and the tickets in Jira the app has
     * not synced yet: "KEY: what differs".
     */
    private List<String> differFromJira(TrackerContext ctx, String epic, List<Issue> subs) {
        FieldMapping fm = ctx.settings.fieldMapping;
        Map<String, IssueSnapshot> live = new HashMap<>();
        List<IssueSnapshot> snapshots = reader.search(List.of(epic), null);
        var structure = ctx.settings.structureOf(epic);
        Set<String> tracked = new HashSet<>();
        for (IssueSnapshot ticket : snapshots) {
            if (epic.equals(ticket.parentKey()) && structure.trackedPhase(ticket.summary()) != null) tracked.add(ticket.key());
        }
        for (IssueSnapshot ticket : snapshots) {
            if (tracked.contains(ticket.key()) || tracked.contains(ticket.parentKey())) live.put(ticket.key(), ticket);
        }
        List<String> out = new ArrayList<>();
        Set<String> known = new HashSet<>();
        ctx.parents().forEach(i -> known.add(i.key()));
        ctx.subtasks().forEach(i -> known.add(i.key()));
        live.keySet().stream().filter(k -> !known.contains(k)).sorted().forEach(k -> out.add(k + ": not synced yet"));
        for (Issue i : subs) {
            IssueSnapshot s = live.get(i.key());
            if (s == null) {
                out.add(i.key() + ": not found in Jira");
                continue;
            }
            double est = Objects.requireNonNullElse(JiraValues.hours(s.fields().get(fm.effort), fm.effort), 0.0);
            if (Math.abs(est - i.estimateH()) > 0.01) {
                out.add(i.key() + ": Original Estimate " + Numbers.format(est) + "h in Jira, " + Numbers.format(i.estimateH()) + "h here");
            }
            String start = JiraValues.date(s.fields().get(fm.plannedStart));
            if (!Objects.equals(Text.orElse(start, ""), Text.orElse(i.plannedStart(), ""))) {
                out.add(i.key() + ": Planned Start " + Text.orElse(start, "none") + " in Jira, " + Text.orElse(i.plannedStart(), "none") + " here");
            }
            String end = JiraValues.date(s.fields().get(fm.plannedEnd));
            if (!Objects.equals(Text.orElse(end, ""), Text.orElse(i.plannedEnd(), ""))) {
                out.add(i.key() + ": Planned End " + Text.orElse(end, "none") + " in Jira, " + Text.orElse(i.plannedEnd(), "none") + " here");
            }
        }
        return out;
    }

    /** Change only the chosen slot, reading the others inside the same transaction. */
    @Transactional
    public DetailPlanView pick(AnkenScope scope, String epic, long rowId, String slot, @Nullable String member) {
        EstimationService.load(context, scope, epic);
        EstimationRow row = estimation.findByEpic(epic).stream().filter(r -> r.id() == rowId && !r.pushed()).findFirst()
                .orElseThrow(() -> new NotFound("Estimation row " + rowId + " is not in the plan", "row_id"));
        RowAssign assign = switch (slot) {
            case "ba" -> new RowAssign(rowId, member, row.balId(), row.jmId());
            case "bal" -> new RowAssign(rowId, row.baId(), member, row.jmId());
            case "jm" -> new RowAssign(rowId, row.baId(), row.balId(), member);
            default -> throw new Invalid("Unknown PIC slot", "slot");
        };
        return saveDraft(scope, epic, new DraftIn(List.of(), List.of(assign)));
    }

    /** Saves the order of the unpushed rows and their people, picked by hand; returns the plan that follows. */
    public DetailPlanView saveDraft(AnkenScope scope, String epic, DraftIn draft) {
        saveDraft(scope, epic, draft, true);
        return view(scope, epic);
    }

    /**
     * @param byHand the people come from the PIM: a slot that changes is no longer Auto allocate's pick; else from Auto
     *               allocate, which remembers who it put in each slot it filled
     */
    private void saveDraft(AnkenScope scope, String epic, DraftIn draft, boolean byHand) {
        EstimationService.load(context, scope, epic);
        List<EstimationRow> all = estimation.findByEpic(epic);
        List<EstimationRow> open = all.stream().filter(r -> !r.pushed()).toList();
        Map<Long, RowAssign> assign = new HashMap<>();
        draft.assigns().forEach(a -> assign.put(a.rowId(), a));
        Map<Long, AutoPicks> auto = autoPicks(epic);
        List<EstimationRow> ordered = new ArrayList<>();
        draft.order().forEach(id -> open.stream().filter(r -> r.id() == id).findFirst().ifPresent(ordered::add));
        open.stream().filter(r -> !ordered.contains(r)).forEach(ordered::add);
        int position = all.size() - open.size();
        List<EstimationRow> next = new ArrayList<>();
        List<AutoPicks> picks = new ArrayList<>();
        for (EstimationRow r : ordered) {
            RowAssign a = assign.get(r.id());
            String ba = a != null ? blank(a.baId()) : r.baId();
            String bal = a != null ? blank(a.balId()) : r.balId();
            String jm = a != null ? blank(a.jmId()) : r.jmId();
            next.add(new EstimationRow(r.id(), epic, position++, r.phase(), r.subphase(), r.functionName(), r.steps(), r.effortH(), ba, bal, jm,
                    r.taskKey(), null));
            AutoPicks was = auto.getOrDefault(r.id(), AutoPicks.none(r.id()));
            AutoPicks now = new AutoPicks(r.id(), pick(was.baId(), r.baId(), ba, byHand), pick(was.balId(), r.balId(), bal, byHand),
                    pick(was.jmId(), r.jmId(), jm, byHand));
            if (!now.equals(was)) {
                picks.add(now);
            }
        }
        estimation.save(epic, next);
        picks.forEach(estimation::saveAutoPicks);
    }

    /** Auto allocate's pick of a slot after it changed from {@code before} to {@code after}: kept while the slot stays. */
    private static @Nullable String pick(@Nullable String auto, @Nullable String before, @Nullable String after, boolean byHand) {
        if (Objects.equals(before, after)) {
            return auto;
        }
        return byHand ? null : after;
    }

    private Map<Long, AutoPicks> autoPicks(String epic) {
        Map<Long, AutoPicks> out = new HashMap<>();
        estimation.autoPicks(epic).forEach(p -> out.put(p.rowId(), p));
        return out;
    }

    /**
     * Empties the slots of the unpushed rows and the cells. {@code keepInput}: only the slots still holding Auto allocate's pick
     * and the cells it filled (of the unpushed rows and the sub-tasks in Jira); the people picked by hand, the cells typed, the
     * efforts set by hand, the removed steps and the pending Jira changes stay. Else every slot, every cell of the unpushed rows
     * and every step edit goes, and every pending Jira change is dropped: the plan is the estimation's and Jira's again.
     */
    @Transactional
    public DetailPlanView clear(AnkenScope scope, String epic, boolean keepInput) {
        EstimationService.load(context, scope, epic);
        List<EstimationRow> open = estimation.findByEpic(epic).stream().filter(r -> !r.pushed()).toList();
        Map<Long, AutoPicks> auto = autoPicks(epic);
        List<EstimationRow> next = new ArrayList<>();
        for (EstimationRow r : open) {
            AutoPicks p = auto.getOrDefault(r.id(), AutoPicks.none(r.id()));
            next.add(new EstimationRow(r.id(), epic, r.position(), r.phase(), r.subphase(), r.functionName(), r.steps(), r.effortH(),
                    keep(r.baId(), p.baId(), keepInput), keep(r.balId(), p.balId(), keepInput), keep(r.jmId(), p.jmId(), keepInput),
                    r.taskKey(), null));
            estimation.saveAutoPicks(AutoPicks.none(r.id()));
        }
        estimation.save(epic, next);
        if (!keepInput) {
            estimation.deleteUnpushedStepEdits(epic);
        }
        cells.deleteRowCells(epic, keepInput);
        cells.deleteJiraAll(epic, keepInput);
        return view(scope, epic);
    }

    private static @Nullable String keep(@Nullable String picked, @Nullable String auto, boolean keepInput) {
        return keepInput && AutoPicks.byHand(picked, auto) ? picked : null;
    }

    /**
     * Fills what the lines of {@code phase} have not planned yet ({@link #fill}), from {@code start} (today when it is past): the
     * cells already there stay. Nobody is picked: a row of the phase without its people is refused with that problem.
     *
     * @throws Invalid when the plan has no line in {@code phase}, the start is not yyyy-MM-dd, or a row of the phase lacks a person
     */
    public DetailPlanView autoAllocate(AnkenScope scope, String epic, String phase, String start) {
        EstimationService.load(context, scope, epic);
        try {
            java.time.LocalDate.parse(start);
        } catch (java.time.format.DateTimeParseException e) {
            throw new Invalid("The start is not a date", "start");
        }
        Basis basis = basis(scope, epic);
        Computed c = compute(scope, epic, basis);
        if (c.view().lines().stream().noneMatch(l -> l.phase().equals(phase))) {
            throw new Invalid(phase + " has nothing to plan", "phase");
        }
        Set<Long> ofPhase = new HashSet<>();
        basis.rows().stream().filter(r -> r.phase().equals(phase)).forEach(r -> ofPhase.add(r.id()));
        for (PlanIssue p : basis.problems()) {
            if (p.rowId() == null || ofPhase.contains(p.rowId())) {
                throw new Invalid(p.message(), "plan");
            }
        }
        fill(scope, epic, basis, allocations.counted(scope).allocations(), phase, start);
        return compute(scope, epic, basis).view();
    }

    /**
     * Trims the sub-tasks in Jira planned over their total ({@link MatrixFill#trims}), then fills the Not yet of every line
     * ({@link MatrixFill}) as Auto allocate's cells, all in one transaction. Hours added on a day that already has a cell join it,
     * which keeps whether it was typed; a sub-task in Jira without pending cells first keeps Jira's plan from today on. Refused
     * (nothing written) when the people of an unpushed row cannot take it; a sub-task in Jira they cannot take keeps its Not yet.
     */
    private void fill(AnkenScope scope, String epic, Basis basis, Allocations a, String phase, String start) {
        tx.executeWithoutResult(status -> {
            Computed c = compute(scope, epic, basis);
            fill(epic, trim(epic, c, phase) ? compute(scope, epic, basis) : c, basis.links(), a, phase, start); // what was trimmed is free again
        });
    }

    /** Writes Auto allocate's trims of the sub-tasks in Jira planned over their total; whether there were any. */
    private boolean trim(String epic, Computed c, String phase) {
        Map<String, List<Cell>> pending = cells.jiraCells(epic);
        Map<String, Map<String, Double>> cut = MatrixFill.trims(c.view().lines().stream().filter(l -> l.phase().equals(phase)).toList(),
                pending.keySet(), c.ctx().today);
        cut.forEach((key, days) -> {
            MatrixLine l = line(c, key);
            Map<String, Boolean> auto = new HashMap<>();
            l.cells().forEach(d -> auto.put(d.day(), d.auto()));
            seed(epic, l, pending, c.ctx().today);
            cells.saveJiraCells(epic, days.entrySet().stream().map(e -> new Cell(key, e.getKey(), e.getValue(), auto.getOrDefault(e.getKey(), false)))
                    .toList());
        });
        return !cut.isEmpty();
    }

    private void fill(String epic, Computed c, RowLinks links, Allocations a, String phase, String start) {
        TrackerContext ctx = c.ctx();
        List<MatrixLine> lines = c.view().lines();
        Map<String, MatrixLine> lineOf = new HashMap<>();
        lines.forEach(l -> lineOf.put(l.ref(), l));
        Map<String, List<Effort.PlanShare>> jiraShares = new HashMap<>();
        Map<String, String> jiraChains = new HashMap<>();
        for (Issue i : ctx.subtasks()) {
            MatrixLine l = lineOf.get(i.key());
            if (l != null) {
                jiraShares.put(i.key(), PlanLines.shares(ctx.planShares(i), i.assigneeId(), l.picId()));
                jiraChains.put(i.key(), PlanLines.chain(i));
            }
        }
        // the days of sub-tasks in Jira typed by hand, 0 too: Auto allocate leaves them as they are
        Map<String, Set<String>> typed = new HashMap<>();
        cells.jiraCells(epic).forEach((key, cs) -> cs.stream().filter(x -> !x.auto()).forEach(x -> typed.computeIfAbsent(key, k -> new HashSet<>()).add(x.day())));
        Map<String, Map<String, Double>> added;
        try {
            AutoAllocSettings auto = ctx.settings.autoAllocationOf(epic);
            added = MatrixFill.fill(epic, lines, c.rows(), links.chainOfRow(), phase, start, jiraShares, jiraChains, typed, c.parts(),
                    mayGive(ctx, epic, a, auto, c.elsewhere()), auto.limits(),
                    ctx.cal, ctx.today, ctx.settings.workingHours.hoursPerDay(), c.weights());
        } catch (RuleError e) {
            throw new Invalid(e.getMessage(), "plan");
        }
        save(epic, ctx.today, lineOf, added);
    }

    /** Member → role, for the members that have one. */
    private static Map<String, Role> roles(TrackerContext ctx) {
        Map<String, Role> roles = new HashMap<>();
        ctx.members.values().stream().filter(m -> m.role() != null).forEach(m -> roles.put(m.id(), m.role()));
        return roles;
    }

    /** Writes what Auto allocate adds: on a day with a cell, the sum, which keeps whether it was typed; else a filled cell. */
    private void save(String epic, String today, Map<String, MatrixLine> lineOf, Map<String, Map<String, Double>> added) {
        List<Cell> rowCells = new ArrayList<>();
        Map<String, List<Cell>> pending = cells.jiraCells(epic);
        added.forEach((ref, days) -> {
            MatrixLine l = lineOf.get(ref);
            Map<String, DayHours> had = new HashMap<>();
            l.cells().forEach(d -> had.put(d.day(), d));
            List<Cell> out = new ArrayList<>();
            days.forEach((day, h) -> {
                DayHours was = had.get(day);
                out.add(was == null || was.hours() <= 0 ? new Cell(ref, day, h, true) : new Cell(ref, day, Numbers.sum(was.hours(), h), was.auto()));
            });
            if (l.issueKey() == null) {
                rowCells.addAll(out);
            } else {
                seed(epic, l, pending, today);
                cells.saveJiraCells(epic, out);
            }
        });
        cells.saveRowCells(rowCells);
    }

    private static @Nullable String blank(@Nullable String s) {
        return s == null || s.isBlank() ? null : s;
    }

    /** What the plan of an anken's unpushed rows is made from: its rows, their steps and what is missing. */
    /** @param links the rows' steps already in Jira: {@code stepsOf} leaves them out */
    private record Basis(TrackerContext ctx, List<EstimationRow> all, List<EstimationRow> rows, List<StepEdit> edits, StepWeights w,
                         Map<Long, List<PlanRows.RowStep>> stepsOf, List<EstimationService.TaskOption> tasks, List<PlanIssue> problems, RowLinks links,
                         FunctionOrder order) {
    }

    private Basis basis(AnkenScope scope, String epic) {
        TrackerContext ctx = EstimationService.load(context, scope, epic);
        List<StepEdit> edits = estimation.stepEdits(epic);
        StepWeights w = ctx.settings.stepWeightsOf(epic);
        RowLinks links = link(ctx, epic, edits, w);
        List<EstimationRow> all = estimation.findByEpic(epic);
        FunctionOrder order = cells.functionOrder(epic);
        List<EstimationRow> rows = order.sort(all.stream().filter(r -> !r.pushed()).toList(), EstimationRow::taskKey, EstimationRow::functionName);
        Map<Long, List<PlanRows.RowStep>> stepsOf = new LinkedHashMap<>();
        rows.forEach(r -> stepsOf.put(r.id(), links.open(PlanRows.steps(r.id(), r.steps(), r.effortH(), edits, w))));
        List<EstimationService.TaskOption> tasks = EstimationService.tasks(ctx, epic);
        return new Basis(ctx, all, rows, edits, w, stepsOf, tasks, problems(ctx, epic, rows, stepsOf, w, tasks), links, order);
    }

    /**
     * Links the unpushed rows to their function in Jira ({@link RowLinks}): a row whose steps are all there is marked pushed, as
     * a push would have (Jira's plan stands), whoever made the sub-tasks (a push cut short, the CSV export, the client).
     */
    private RowLinks link(TrackerContext ctx, String epic, List<StepEdit> edits, StepWeights w) {
        List<EstimationRow> open = estimation.findByEpic(epic).stream().filter(r -> !r.pushed()).toList();
        Map<Long, List<PlanRows.RowStep>> stepsOf = new HashMap<>();
        open.forEach(r -> stepsOf.put(r.id(), PlanRows.steps(r.id(), r.steps(), r.effortH(), edits, w)));
        Map<String, String> renamed = new HashMap<>();
        cells.jiraEdits(epic).stream().filter(e -> e.functionName() != null).forEach(e -> renamed.put(e.issueKey(), e.functionName()));
        RowLinks links = RowLinks.of(ctx, epic, open, stepsOf, renamed);
        if (!links.whole().isEmpty()) {
            estimation.markPushed(List.copyOf(links.whole()), Instant.now(clock).toString());
        }
        return links;
    }

    /** The matrix lines with their cells and the day columns, without what follows from them (allocations, overruns, checks). */
    private record Drawn(Basis basis, Map<String, String> names, PlanLines.Built built, List<String> window, List<String> windowDone) {
    }

    record PlanRead(List<MatrixLine> lines, WorkCalendar calendar) {}

    /** Testing needs the same Create lines and calendar, without matrix windows, capacity or push checks. */
    PlanRead readLines(AnkenScope scope, String epic) {
        Basis b = basis(scope, epic);
        return new PlanRead(buildLines(b, epic, lineNames(b, epic)).lines(), b.ctx().cal);
    }

    private Map<String, String> lineNames(Basis b, String epic) {
        return summaries(b.ctx(), epic, JiraSettingsService.ankenPrefixOf(b.ctx().settings, onboarding, epic), b.rows(), b.stepsOf());
    }

    private PlanLines.Built buildLines(Basis b, String epic, Map<String, String> names) {
        return PlanLines.build(b.ctx(), epic, b.rows(), b.stepsOf(), names, b.w(), cells.rowCells(epic), cells.jiraCells(epic),
                cells.jiraEdits(epic), b.links(), b.order());
    }

    /** The lines on a basis loaded once per request: the cells are read again, the rest is {@code b}'s. */
    private Drawn drawn(Basis b, String epic) {
        TrackerContext ctx = b.ctx();
        Map<String, String> names = lineNames(b, epic);
        PlanLines.Built built = buildLines(b, epic, names);
        return new Drawn(b, names, built, window(ctx, built.lines(), false), window(ctx, built.lines(), true));
    }

    /**
     * The plan as it shows: the matrix lines (the unpushed rows' steps, then the anken's sub-tasks in Jira) with their cells; effort
     * per day and its overruns follow from the cells.
     */
    Computed compute(AnkenScope scope, String epic) {
        return compute(scope, epic, basis(scope, epic));
    }

    /** As {@link #compute(AnkenScope, String)} on a basis already loaded, after only cells changed: the context is not loaded again. */
    private Computed compute(AnkenScope scope, String epic, Basis basis) {
        Drawn dr = drawn(basis, epic);
        Basis b = dr.basis();
        TrackerContext ctx = b.ctx();
        List<EstimationRow> rows = b.rows();
        StepWeights w = b.w();
        Map<Long, List<PlanRows.RowStep>> stepsOf = b.stepsOf();
        Allocations a = allocations.counted(scope).allocations();
        Map<String, String> names = dr.names();
        PlanLines.Built built = dr.built();
        List<MatrixLine> lines = built.lines();
        List<Placed> placed = built.placed();
        List<DetailScheduler.Part> parts = built.parts();
        Map<String, Map<String, Double>> ledger = ledger(parts);
        Elsewhere elsewhere = elsewhere(ctx, epic);
        List<DayOverrun> overDay = overDay(ledger, elsewhere, parts, workingHours(ctx), ctx.today);
        List<String> window = dr.window();
        List<String> ahead = DetailMatrix.window(Dates.addDays(window.isEmpty() ? ctx.today : window.getLast(), 1),
                Dates.addDays(ctx.today, MAX_DAYS_AHEAD), ctx.cal::visible);
        List<DayLoad> days = days(ctx, epic, a, ledger, elsewhere, parts, lines, window, ahead);
        Map<Long, AutoPicks> auto = autoPicks(epic);
        List<HandPicks> byHand = new ArrayList<>();
        for (EstimationRow r : rows) {
            AutoPicks p = auto.getOrDefault(r.id(), AutoPicks.none(r.id()));
            HandPicks h = new HandPicks(r.id(), AutoPicks.byHand(r.baId(), p.baId()), AutoPicks.byHand(r.balId(), p.balId()),
                    AutoPicks.byHand(r.jmId(), p.jmId()));
            if (h.ba() || h.bal() || h.jm()) {
                byHand.add(h);
            }
        }
        // every line's issues show where they are; only those of the lines a push sends refuse it
        List<PlanIssue> all = pushBlockers(epic, lines);
        Set<String> sent = new HashSet<>(sendable(lines).stream().map(MatrixLine::ref).toList());
        List<PlanIssue> issues = new ArrayList<>(b.problems());
        issues.addAll(all);
        DetailPlanView view = new DetailPlanView(b.all(), b.tasks(), window, lines, overDay, days,
                messages(b.problems()), messages(all.stream().filter(i -> i.ref() == null || sent.contains(i.ref())).toList()), byHand,
                planVersions.lastSavedAt(epic), issues, dr.windowDone(), ahead);
        return new Computed(ctx, rows, stepsOf, names, placed, parts, w, elsewhere, view);
    }

    /** Working days shown ahead of today, whatever the plan holds: a late anken still has days to plan on. */
    static final int DAYS_AHEAD = 20;

    /**
     * Working days from the earliest of today and the first cell of a line to the latest of the {@value #DAYS_AHEAD}th working
     * day after today and the last cell (removed lines aside, and the Done ones unless {@code done}).
     */
    private static List<String> window(TrackerContext ctx, List<MatrixLine> lines, boolean done) {
        String from = ctx.today;
        String to = ctx.today;
        java.time.LocalDate d = java.time.LocalDate.parse(ctx.today);
        for (int ahead = 0; ahead < DAYS_AHEAD; ) {
            d = d.plusDays(1);
            if (ctx.cal.visible(d.toString())) {
                ahead++;
                to = d.toString();
            }
        }
        for (MatrixLine l : lines.stream().filter(l -> !l.removed() && (done || !l.closed())).toList()) {
            for (DayHours c : l.cells()) {
                from = min(from, c.day());
                to = max(to, c.day());
            }
        }
        return DetailMatrix.window(from, to, ctx.cal::visible);
    }

    private static @Nullable String min(@Nullable String a, String b) {
        return a == null || b.compareTo(a) < 0 ? b : a;
    }

    private static @Nullable String max(@Nullable String a, String b) {
        return a == null || b.compareTo(a) > 0 ? b : a;
    }

    /** The lines a push sends: not removed, not done, and not in Jira yet or changed here. */
    private static List<MatrixLine> sendable(List<MatrixLine> lines) {
        return lines.stream().filter(l -> !l.removed() && !l.closed() && (l.issueKey() == null || l.pending())).toList();
    }

    /** Why a draft anken cannot be pushed. */
    static final String LINK_EPIC = "Link the anken's epic in Jira first: its Tasks and sub-tasks are created under it";

    /**
     * Why Push is refused: a draft anken has no epic to push under; then line by line (removed and Closed lines aside), the hours of
     * its days against its Plan Estimation (Not yet plan), step order.
     */
    private static List<PlanIssue> pushBlockers(String epic, List<MatrixLine> lines) {
        List<PlanIssue> out = new ArrayList<>();
        if (DraftAnken.isKey(epic)) {
            out.add(new PlanIssue(null, null, "epic", LINK_EPIC, LINK_EPIC));
        }
        for (MatrixLine l : lines) {
            if (l.removed() || l.closed()) {
                continue;
            }
            boolean work = l.planH() > 0.01 || (l.actualRemainingH() != null && l.actualRemainingH() > 0.01);
            if (l.issueKey() != null && l.planEstimateH() <= 0.01 && work) {
                out.add(PlanIssue.of(null, l.ref(), "not_yet", l.summary(), "no Original Estimate in Jira to plan against: set it there"));
            } else if (l.planNotYetH() > 0.01) {
                out.add(PlanIssue.of(null, l.ref(), "not_yet", l.summary(), Numbers.format(l.planNotYetH()) + "h not planned yet"));
            } else if (l.planNotYetH() < -0.01) {
                out.add(PlanIssue.of(null, l.ref(), "not_yet", l.summary(), Numbers.format(-l.planNotYetH()) + "h planned over the Plan Estimation"));
            }
            if (l.outOfOrder()) {
                out.add(PlanIssue.of(null, l.ref(), "order", l.summary(), "starts before the step before it ends"));
            }
        }
        return out;
    }

    /** The messages of {@code issues}, each once, in order. */
    private static List<String> messages(List<PlanIssue> issues) {
        return issues.stream().map(PlanIssue::message).distinct().toList();
    }

    /** Hours per member and day of the plan's parts. */
    private static Map<String, Map<String, Double>> ledger(List<DetailScheduler.Part> parts) {
        Map<String, Map<String, Double>> out = new HashMap<>();
        parts.forEach(p -> out.computeIfAbsent(p.memberId(), k -> new TreeMap<>()).merge(p.date(), p.hours(), Numbers::sum));
        return out;
    }

    /**
     * The hours a member works on a day, whatever their allocation: the hours per working day × the share of the day they work, as
     * Effort › Timesheet has it. What the plan of a day is checked against.
     */
    private static DetailScheduler.Hours workingHours(TrackerContext ctx) {
        double day = ctx.settings.workingHours.hoursPerDay();
        return (m, d) -> day * ctx.cal.capacityFactor(m, d);
    }

    /**
     * The hours Auto allocate may give a member on a day: their max effort (else the allocation), and never more than what their
     * hours on the other anken leave of their working hours.
     */
    private static DetailScheduler.Hours mayGive(TrackerContext ctx, String epic, Allocations a, AutoAllocSettings auto, Elsewhere elsewhere) {
        DetailScheduler.Hours max = auto.hours(DetailScheduler.hours(epic, a, ctx.cal), roles(ctx), ctx.cal);
        DetailScheduler.Hours works = workingHours(ctx);
        return (m, d) -> Math.min(max.on(m, d), Math.max(0, works.on(m, d) - elsewhere.hours(m, d)));
    }

    /**
     * The open sub-tasks of the other tracked anken, as hours per member and day.
     *
     * @param all every tracked anken, whatever the viewer's scope (only their titles and hours are shown)
     */
    private record Elsewhere(TrackerContext all, Map<String, String> epicOf, Capacity.Plan plan) {
        /** The member's hours of a day by anken. */
        Map<String, Double> byEpic(String memberId, String date) {
            Map<String, Double> out = new TreeMap<>();
            Capacity.DayPlan day = plan.day(memberId, date);
            if (day != null) {
                day.byKey.forEach((key, h) -> out.merge(epicOf.get(key), h, Numbers::sum));
            }
            return out;
        }

        double hours(String memberId, String date) {
            return Numbers.round(byEpic(memberId, date).values().stream().mapToDouble(Double::doubleValue).sum(), 2);
        }
    }

    private Elsewhere elsewhere(TrackerContext ctx, String epic) {
        TrackerContext all = context.load(new AnkenScope(Set.copyOf(ctx.settings.jira.epics)));
        Map<String, String> epicOf = new HashMap<>();
        List<Capacity.PlanItem> items = new ArrayList<>();
        for (Issue i : all.subtasks()) {
            if (!i.epicKey().equals(epic) && i.status() != Status.CLOSED) {
                epicOf.put(i.key(), i.epicKey());
                items.addAll(all.planItems(i));
            }
        }
        return new Elsewhere(all, epicOf, Capacity.dailyPlan(items, all.cal));
    }

    /**
     * The days from {@code today} on that the plan gives a member hours on where those and the member's hours on the other anken
     * are more than the member's working hours (the days before are locked).
     */
    private static List<DayOverrun> overDay(Map<String, Map<String, Double>> ledger, Elsewhere elsewhere, List<DetailScheduler.Part> parts,
                                            DetailScheduler.Hours hours, String today) {
        Map<String, Set<String>> touched = new TreeMap<>();
        parts.stream().filter(p -> p.date().compareTo(today) >= 0)
                .forEach(p -> touched.computeIfAbsent(p.memberId(), k -> new TreeSet<>()).add(p.date()));
        List<DayOverrun> out = new ArrayList<>();
        touched.forEach((m, days) -> days.forEach(d -> {
            double h = Numbers.round(Numbers.round(ledger.get(m).get(d), 2) + elsewhere.hours(m, d), 2);
            double cap = hours.on(m, d);
            if (h > cap + 1e-9) {
                out.add(new DayOverrun(m, d, h, cap));
            }
        }));
        return out;
    }

    /**
     * The members of the anken with hours in the plan's window, each day of it, with what makes up their hours: the matrix lines'
     * cells (the unpushed rows' and the anken's sub-tasks in Jira) and their open sub-tasks on the other tracked anken (by anken).
     * Of the days {@code ahead} of the window, only those with something to show: a day off, or hours.
     */
    private List<DayLoad> days(TrackerContext ctx, String epic, Allocations a, Map<String, Map<String, Double>> ledger,
                               Elsewhere elsewhere, List<DetailScheduler.Part> parts, List<MatrixLine> lines, List<String> window,
                               List<String> ahead) {
        if (window.isEmpty()) {
            return List.of();
        }
        Map<String, MatrixLine> lineOf = new HashMap<>();
        lines.forEach(l -> lineOf.put(l.ref(), l));
        Map<String, Map<String, List<DayItem>>> mine = new HashMap<>();
        for (DetailScheduler.Part p : parts) {
            MatrixLine l = lineOf.get(p.ref());
            mine.computeIfAbsent(p.memberId(), k -> new HashMap<>()).computeIfAbsent(p.date(), k -> new ArrayList<>())
                    .add(new DayItem(l.issueKey(), l.summary(), l.subphase(), l.function(), l.step(), Numbers.round(p.hours(), 2), false));
        }
        AutoAllocSettings auto = ctx.settings.autoAllocationOf(epic);
        DetailScheduler.Limits limits = auto.limits();
        DetailScheduler.Hours may = mayGive(ctx, epic, a, auto, elsewhere);
        DetailScheduler.Hours works = workingHours(ctx);
        List<DayLoad> out = new ArrayList<>();
        for (String m : new TreeSet<>(ledger.keySet())) {
            Map<String, Double> day = ledger.get(m);
            if (!ctx.isMember(epic, m) || window.stream().noneMatch(d -> day.getOrDefault(d, 0.0) > 1e-9)) {
                continue;
            }
            for (String d : Stream.concat(window.stream(), ahead.stream()).toList()) {
                List<DayItem> items = new ArrayList<>(mine.getOrDefault(m, Map.of()).getOrDefault(d, List.of()));
                // an anken outside the viewer's scope shows by its title only
                elsewhere.byEpic(m, d).forEach((e, h) -> items.add(new DayItem(ctx.anken(e).isPresent() ? e : null, elsewhere.all().anken(e).map(Anken::title).orElse(e),
                        null, null, null, Numbers.round(h, 2), true)));
                String off = ctx.cal.off(d, m);
                double planned = Numbers.round(day.getOrDefault(d, 0.0), 2);
                if (d.compareTo(window.getLast()) > 0 && !Text.hasText(off) && planned <= 0 && items.isEmpty()) {
                    continue;
                }
                out.add(new DayLoad(m, d, planned, Numbers.round(works.on(m, d), 2),
                        Text.hasText(off) ? off : null, elsewhere.hours(m, d), items,
                        underEffort(items, limits, planned, may.on(m, d), auto.underEffortH())));
            }
        }
        return out;
    }

    /** A day left short by a task cap: some group of its tasks is at its cap, and the plan is the margin or more below what it may hold. */
    public static boolean underEffort(List<DayItem> items, DetailScheduler.Limits limits, double plannedH, double mayH, double marginH) {
        if (limits.maxTasks().isEmpty() || mayH <= 0 || plannedH > mayH - marginH + 1e-9) {
            return false;
        }
        Map<DetailScheduler.Group, Set<String>> tasks = new EnumMap<>(DetailScheduler.Group.class);
        for (DayItem i : items) {
            if (!i.other() && i.hours() > 0) {
                tasks.computeIfAbsent(DetailScheduler.Group.of(i.step() == null ? null : StepKind.of(i.step())), k -> new HashSet<>())
                        .add(i.key() != null ? i.key() : i.title());
            }
        }
        return limits.maxTasks().entrySet().stream().anyMatch(e -> tasks.getOrDefault(e.getKey(), Set.of()).size() >= e.getValue());
    }

    /** Ref → the sub-task's Summary by Settings › Name rules, under the row's Task. */
    private static Map<String, String> summaries(TrackerContext ctx, String epic, @Nullable String onboardedPrefix, List<EstimationRow> rows,
                                                 Map<Long, List<PlanRows.RowStep>> stepsOf) {
        Map<String, ParentOption> parents = new HashMap<>();
        AnkenService.parentOptions(ctx, epic).forEach(p -> parents.put(p.key(), p));
        Map<String, String> out = new HashMap<>();
        for (EstimationRow r : rows) {
            ParentOption p = r.taskKey() == null ? null : parents.get(r.taskKey());
            if (p == null) {
                continue;
            }
            // the sub-phase prefix of the names: the Task's, else its phase, else its phase group, else the row's phase
            String phase = Text.hasText(p.phase()) ? p.phase() : Text.hasText(p.group()) ? p.group() : r.phase();
            String prefix = Text.hasText(p.prefix()) ? p.prefix() : phase;
            String ankenPrefix = AnkenService.ankenPrefix(ctx, epic, onboardedPrefix, p.summary());
            for (PlanRows.RowStep st : stepsOf.get(r.id())) {
                out.put(st.ref(), AnkenService.subtaskSummary(ctx, epic, ankenPrefix, prefix, r.functionName(), st.kind()));
            }
        }
        return out;
    }

    private static String title(TrackerContext ctx, String epic) {
        return ctx.anken(epic).map(Anken::title).orElse("");
    }

    static long rowOf(String ref) {
        int i = ref.indexOf(':');
        return Long.parseLong(i < 0 ? ref : ref.substring(0, i));
    }

    /**
     * What makes a sub-task of a row impossible to create: its Task, its people. The master schedule is not one of them.
     */
    private static List<PlanIssue> problems(TrackerContext ctx, String epic, List<EstimationRow> rows, Map<Long, List<PlanRows.RowStep>> stepsOf,
                                            StepWeights w, List<EstimationService.TaskOption> tasks) {
        List<PlanIssue> out = new ArrayList<>();
        for (int n = 0; n < rows.size(); n++) {
            EstimationRow r = rows.get(n);
            String row = "Row " + (n + 1) + " (" + r.functionName() + ")";
            if (!Text.hasText(r.taskKey())) {
                out.add(PlanIssue.of(r.id(), null, "task", row, "choose a Task"));
            } else if (tasks.stream().noneMatch(t -> t.key().equals(r.taskKey()))) {
                out.add(PlanIssue.of(r.id(), null, "task", row, r.taskKey() + " is not a Task of " + epic));
            }
            if (r.steps() == null) {
                person(ctx, epic, out, row, r.id(), r.baId(), "a member", "pic_ba");
                continue;
            }
            person(ctx, epic, out, row, r.id(), r.baId(), "a BA", "pic_ba");
            if (PlanRows.needs(stepsOf.get(r.id()), Role.BAL, w)) {
                person(ctx, epic, out, row, r.id(), r.balId(), "a BAL", "pic_bal");
            }
            if (PlanRows.needs(stepsOf.get(r.id()), Role.JM, w)) {
                person(ctx, epic, out, row, r.id(), r.jmId(), "a JM", "pic_jm");
            }
        }
        return out;
    }

    private static void person(TrackerContext ctx, String epic, List<PlanIssue> out, String row, long rowId, @Nullable String id, String what,
                               String field) {
        if (!Text.hasText(id)) {
            out.add(PlanIssue.of(rowId, null, field, row, "pick " + what));
        } else if (!ctx.isMember(epic, id)) {
            out.add(PlanIssue.of(rowId, null, field, row, ctx.notAMember(epic, id)));
        }
    }

    /** Task key → phase group of the epic's Tasks. */
    static Map<String, String> groupOfTask(TrackerContext ctx, String epic) {
        return PhaseGroups.of(ctx.parents().stream().filter(p -> p.epicKey().equals(epic)).toList(), ctx.settings.structureOf(epic));
    }

    /** The anken's sub-tasks in Jira that are not Closed, other than {@code except}. */
    static List<Issue> openSubtasks(TrackerContext ctx, String epic, Set<String> except) {
        return ctx.subtasks().stream().filter(i -> i.epicKey().equals(epic) && i.status() != Status.CLOSED && !except.contains(i.key())).toList();
    }

    /** {@link #loads}, sub-task by sub-task. */
    static Capacity.Plan loadPlan(TrackerContext ctx, String epic, Set<String> except) {
        List<Capacity.PlanItem> items = new ArrayList<>();
        for (Issue i : openSubtasks(ctx, epic, except)) {
            for (Effort.PlanShare sh : ctx.planShares(i)) {
                if (Text.hasText(i.plannedStart()) && Text.hasText(i.plannedEnd())) {
                    items.add(new Capacity.PlanItem(i.key(), sh.memberId(), i.plannedStart(), i.plannedEnd(), i.estimateH() * sh.fraction()));
                }
            }
        }
        return Capacity.dailyPlan(items, ctx.cal);
    }

    /** The review of the push: every change to a sub-task in Jira, and every sub-task to create with the request that creates it. */
    public PlanReview pushPreview(AnkenScope scope, String epic) {
        return pushPreview(scope, epic, PushIn.ALL);
    }

    public PlanReview pushPreview(AnkenScope scope, String epic, PushIn in) {
        return pushPreview(scope, epic, in, null);
    }

    /** @param pusher the member who asks for the review: the reporter PIM when they are one of the anken's */
    public PlanReview pushPreview(AnkenScope scope, String epic, PushIn in, @Nullable String pusher) {
        return prepare(scope, epic, in, pusher).review();
    }

    public record PlanCreate(String ref, boolean subtask, String parent, String summary, JiraRequest request,
                             String assigneeId, @Nullable Double estimateH, @Nullable String plannedStart, @Nullable String plannedEnd) {}

    public record PlanReview(List<TicketService.TicketChangePreview> updates, List<PlanCreate> creates, String revision) {}

    private record Prepared(Pushable selection, List<NewTicket> creates, List<TicketUpdate> wanted, PlanReview review) {}

    private Prepared prepare(AnkenScope scope, String epic, PushIn in, @Nullable String pusher) {
        Pushable selection = pushable(scope, epic, in);
        Computed c = selection.c();
        List<NewTicket> creates = newTickets(c, epic, labels(epic), selection.refs(), pusher);
        List<TicketUpdate> wanted = jiraUpdates(c, epic, selection.refs());
        BatchPreview batch = tickets.previewBatch(scope, epic, wanted, creates);
        Map<String, NewTicket> byRef = new HashMap<>();
        creates.forEach(ticket -> byRef.put(ticket.ref(), ticket));
        List<PlanCreate> reviewed = batch.creates().stream().map(item -> {
            NewTicket ticket = byRef.get(item.ref());
            return new PlanCreate(item.ref(), item.subtask(), item.parent(), item.summary(), item.request(),
                    ticket.assigneeId(), ticket.estimateH(), ticket.plannedStart(), ticket.plannedEnd());
        }).toList();
        return new Prepared(selection, creates, wanted, new PlanReview(batch.updates(), reviewed, revision(batch.updates(), reviewed, selection)));
    }

    private static final ObjectMapper JSON = new ObjectMapper();

    /** Include the selected keys and local hours too: redistributing hours may leave Jira's dates unchanged. */
    private static String revision(List<TicketService.TicketChangePreview> changes, List<PlanCreate> reviewed, Pushable selection) {
        var updates = changes.stream().sorted(Comparator.comparing(TicketService.TicketChangePreview::key)).toList();
        var creates = reviewed.stream().sorted(Comparator.comparing(PlanCreate::ref)).toList();
        Map<String, Map<String, Double>> days = new TreeMap<>();
        for (MatrixLine line : selection.c().view().lines()) {
            if (selection.refs().contains(line.ref())) days.put(line.ref(), daysOf(line));
        }
        try {
            byte[] bytes = JSON.writeValueAsBytes(List.of(updates, creates, days));
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (JsonProcessingException | NoSuchAlgorithmException e) {
            throw new IllegalStateException("Could not identify the plan review", e);
        }
    }

    /**
     * Sends what the plan holds: the changes of the sub-tasks in Jira, then the sub-tasks of the unpushed rows under their Tasks.
     * A row is marked pushed once all its sub-tasks exist, also when Jira refuses a request half-way. A sub-task in Jira whose
     * changes were all sent keeps the plan's hours per day (Jira's past days and the line's cells from today on) and loses its
     * pending changes; the others keep them. A pending line that differs from Jira only in its hours per day sends nothing, and
     * is kept the same way.
     */
    public BatchResult push(Viewer actor, AnkenScope scope, String epic) {
        return push(actor, scope, epic, PushIn.ALL);
    }

    /** As {@link #push(Viewer, AnkenScope, String)}, for the picked lines only, or forced past what does not stop a create. */
    public BatchResult push(Viewer actor, AnkenScope scope, String epic, PushIn in) {
        return apply(actor, scope, epic, in, prepare(scope, epic, in, actor.memberId()));
    }

    public BatchResult push(Viewer actor, AnkenScope scope, String epic, PushIn in, String revision) {
        Prepared batch;
        try {
            batch = prepare(scope, epic, in, actor.memberId());
        } catch (Invalid | NotFound changed) {
            throw new Conflict("The plan changed. Review again.", "revision");
        }
        if (!batch.review().revision().equals(revision)) {
            throw new Conflict("The plan changed. Review again.", "revision");
        }
        return apply(actor, scope, epic, in, batch);
    }

    private BatchResult apply(Viewer actor, AnkenScope scope, String epic, PushIn in, Prepared batch) {
        Pushable sel = batch.selection();
        Computed c = sel.c();
        List<NewTicket> creates = batch.creates();
        List<TicketUpdate> wanted = batch.wanted();
        PlanReview review = batch.review();
        List<ExpectedUpdate> updates = review.updates().stream().map(p -> new ExpectedUpdate(p.key(),
                p.changes().stream().map(f -> new ExpectedChange(f.field(), f.before(), f.after())).toList())).toList();
        Set<String> sendsNothing = new HashSet<>(wanted.stream().map(TicketUpdate::key).toList());
        updates.forEach(u -> sendsNothing.remove(u.key()));
        Consumer<List<String>> kept = keys -> keys.forEach(key -> keepPlan(c, key));
        if (updates.isEmpty() && creates.isEmpty()) {
            kept.accept(List.copyOf(sendsNothing));
            return new BatchResult(List.of(), Map.of());
        }
        BatchResult r = tickets.applyBatch(actor, scope, epic, updates, creates, created -> {
            List<Long> done = new ArrayList<>();
            for (EstimationRow row : c.rows()) { // a row whose steps were all removed has nothing to create and is done too
                List<String> refs = c.stepsOf().get(row.id()).stream().filter(st -> !st.removed()).map(PlanRows.RowStep::ref).toList();
                boolean sent = in.refs() == null || refs.stream().anyMatch(sel.refs()::contains);
                if (sent && created.keySet().containsAll(refs)) {
                    done.add(row.id());
                }
            }
            // marked first: a row left unmarked would create its sub-tasks again on the next push
            if (!done.isEmpty()) {
                estimation.markPushed(done, Instant.now(clock).toString());
            }
            created.forEach((ref, key) -> planDays.save(key, daysOf(line(c, ref))));
        }, kept);
        kept.accept(List.copyOf(sendsNothing));
        return r;
    }

    /** The plan's days of a sub-task in Jira (its past days and the line's cells from today) become its plan; its pending changes go. */
    private void keepPlan(Computed c, String key) {
        tx.executeWithoutResult(status -> {
            planDays.save(key, daysOf(line(c, key)));
            cells.deleteJira(key);
        });
    }

    /**
     * One update per pending sub-task in Jira that is not Closed: its PIC if it differs, its edited Remaining, its Summary with its
     * function renamed, and Planned Start /
     * End only when its hours per day changed (a PIC or Total edit alone keeps Jira's dates).
     */
    private List<TicketUpdate> jiraUpdates(Computed c, String epic, Set<String> refs) {
        Map<String, JiraEdit> edits = new HashMap<>();
        cells.jiraEdits(epic).forEach(e -> edits.put(e.issueKey(), e));
        Set<String> withCells = cells.jiraCells(epic).keySet();
        List<TicketUpdate> out = new ArrayList<>();
        for (MatrixLine l : c.view().lines()) {
            if (l.issueKey() == null || !l.pending() || l.closed() || !refs.contains(l.ref())) {
                continue;
            }
            JiraEdit e = edits.get(l.issueKey());
            boolean days = withCells.contains(l.issueKey());
            out.add(new TicketUpdate(l.issueKey(), new TicketChanges(null, e == null ? null : e.assigneeId(), null, days ? l.start() : null,
                    days ? l.end() : null, null, e == null || e.functionName() == null ? null : l.summary(), e == null ? null : e.remainingH())));
        }
        return out;
    }

    /** The matrix line of {@code ref}. */
    private static MatrixLine line(Computed c, String ref) {
        return c.view().lines().stream().filter(l -> l.ref().equals(ref)).findFirst().orElseThrow();
    }

    /** The hours per day of a line's cells. */
    private static Map<String, Double> daysOf(MatrixLine l) {
        Map<String, Double> out = new TreeMap<>();
        l.cells().forEach(x -> out.merge(x.day(), x.hours(), Numbers::sum));
        return out;
    }

    /** The hours per day of the step {@code ref}, all its people together. */
    static Map<String, Double> hoursByDay(List<DetailScheduler.Part> parts, String ref) {
        Map<String, Double> out = new TreeMap<>();
        parts.stream().filter(p -> p.ref().equals(ref)).forEach(p -> out.merge(p.date(), p.hours(), Numbers::sum));
        return out;
    }

    /** The labels entered at the onboarding's Setting Phase; none for an anken that was not onboarded. */
    private List<String> labels(String epic) {
        return onboarding.find(epic).map(Onboarding::labels).orElse(List.of());
    }

    /** The plan to push and the lines it sends (all when nothing is picked). */
    private record Pushable(Computed c, Set<String> refs) {
    }

    /**
     * The plan, refused while the lines to send have problems: the picked ones only. Forced, only what makes a sub-task
     * impossible to create stops it (no Task, no PIC, no epic); Not yet plan and steps out of order do not.
     */
    private Pushable pushable(AnkenScope scope, String epic, PushIn in) {
        Computed c = compute(scope, epic);
        List<MatrixLine> sendable = sendable(c.view().lines());
        Set<String> refs = new LinkedHashSet<>();
        sendable.stream().map(MatrixLine::ref).filter(r -> in.refs() == null || in.refs().contains(r)).forEach(refs::add);
        if (in.refs() == null ? c.rows().isEmpty() && refs.isEmpty() : refs.isEmpty()) {
            throw new Invalid(in.refs() == null ? "There is nothing to push" : "Nothing picked can be pushed", "plan");
        }
        Map<Long, Set<String>> slots = new HashMap<>();
        for (MatrixLine l : sendable) {
            if (refs.contains(l.ref()) && l.rowId() != null) {
                slots.computeIfAbsent(l.rowId(), k -> new HashSet<>()).addAll(l.requiredSlots());
            }
        }
        List<String> problems = new ArrayList<>(messages(c.view().issues().stream()
                .filter(i -> i.rowId() != null && i.ref() == null && (in.refs() == null || (slots.containsKey(i.rowId())
                        && (i.field().equals("task") || slots.get(i.rowId()).contains(i.field()))))).toList()));
        if (DraftAnken.isKey(epic)) {
            problems.addFirst(LINK_EPIC);
        }
        if (!problems.isEmpty()) {
            throw new Invalid(problems.getFirst(), "plan");
        }
        List<String> blockers = in.force() ? List.of() : messages(pushBlockers(epic, sendable.stream().filter(l -> refs.contains(l.ref())).toList()));
        if (!blockers.isEmpty()) {
            throw new Invalid(blockers.getFirst(), "plan");
        }
        return new Pushable(c, refs);
    }

    /**
     * Each step's sub-task under its row's Task, assigned and reported by Settings › Step weights (the reporter PIM is
     * {@code pusher} when they are one of the anken's, else its first). Each gets {@code labels} and the dates the plan shows,
     * none when it has none yet.
     */
    private static List<NewTicket> newTickets(Computed c, String epic, List<String> labels, Set<String> refs, @Nullable String pusher) {
        String pim = PlanLines.pim(c.ctx(), epic, pusher);
        List<NewTicket> out = new ArrayList<>();
        for (EstimationRow r : c.rows()) {
            for (PlanRows.RowStep st : c.stepsOf().get(r.id())) {
                if (st.removed() || !refs.contains(st.ref())) {
                    continue;
                }
                String parentKey = Objects.requireNonNull(r.taskKey());
                MatrixLine shown = line(c, st.ref());
                String start = shown.start();
                String end = shown.end();
                String assignee = Objects.requireNonNull(PlanRows.assignee(st, r.baId(), r.balId(), c.weights()));
                out.add(new NewTicket(st.ref(), true, parentKey, null, c.names().getOrDefault(st.ref(), r.functionName()), assignee, PlanLines.reporter(st.kind(), r, c.weights(), pim),
                        start, end, shown.totalH(), labels));
            }
        }
        return out;
    }

    /** Changes one sub-task of the plan: its effort or whether it is in the plan. */
    public DetailPlanView editStep(AnkenScope scope, String epic, StepIn in) {
        EstimationService.load(context, scope, epic);
        List<EstimationRow> open = estimation.findByEpic(epic).stream().filter(r -> !r.pushed()).toList();
        EstimationRow row = open.stream().filter(r -> r.id() == in.rowId()).findFirst()
                .orElseThrow(() -> new NotFound("Estimation row " + in.rowId() + " is not in the plan", "row_id"));
        StepKind k;
        try {
            k = Text.hasText(in.step()) ? StepKind.of(in.step()) : null;
        } catch (IllegalArgumentException e) {
            throw new Invalid("Unknown step " + in.step(), "step");
        }
        if (row.steps() == null ? k != null : k == null || !StepWeights.stepsOf(row.steps()).contains(k)) {
            throw new Invalid((k == null ? "A ticket" : k.value()) + " is not a step of " + row.functionName(), "step");
        }
        Double effort = in.effortH();
        if (effort != null && !(effort >= 0)) {
            throw new Invalid("Effort must be 0 hours or more", "effort_h");
        }
        if (effort != null && (k == null || k == StepKind.CREATE)) { // the row's own effort: the other steps follow it
            double h = effort;
            List<EstimationRow> next = open.stream().map(r -> r.id() != row.id() ? r : new EstimationRow(r.id(), epic, r.position(), r.phase(),
                    r.subphase(), r.functionName(), r.steps(), h, r.baId(), r.balId(), r.jmId(), r.taskKey(), null)).toList();
            estimations.save(scope, epic, next);
            effort = null;
        }
        estimation.saveStepEdit(new StepEdit(row.id(), k, effort, null, null, in.removed()));
        return view(scope, epic);
    }

    /**
     * Deletes a removed step for good: its hours per day go and it is no longer a step of the row (clearing the plan keeps it
     * out). A row left without a step is deleted from the estimation.
     *
     * @param step the step's value; null or blank for a ticket
     */
    @Transactional
    public DetailPlanView deleteStep(AnkenScope scope, String epic, long rowId, @Nullable String step) {
        Computed c = compute(scope, epic);
        EstimationRow row = c.rows().stream().filter(r -> r.id() == rowId).findFirst()
                .orElseThrow(() -> new NotFound("Estimation row " + rowId + " is not in the plan", "row_id"));
        PlanRows.RowStep st = c.stepsOf().get(rowId).stream()
                .filter(x -> Objects.equals(x.kind() == null ? null : x.kind().value(), Text.hasText(step) ? step : null)).findFirst()
                .orElseThrow(() -> new NotFound((Text.hasText(step) ? step : "The ticket") + " is not a step of " + row.functionName(), "step"));
        if (!st.removed()) {
            throw new Invalid("Remove the step first, then delete it", "step");
        }
        cells.saveRowCells(line(c, st.ref()).cells().stream().map(d -> new Cell(st.ref(), d.day(), 0, false)).toList());
        estimation.saveStepEdit(new StepEdit(rowId, st.kind(), null, null, null, true, true));
        List<StepEdit> edits = estimation.stepEdits(epic);
        if (PlanRows.steps(rowId, row.steps(), row.effortH(), edits, c.weights()).isEmpty()) {
            estimation.save(epic, estimation.findByEpic(epic).stream().filter(r -> r.id() != rowId).toList());
        }
        return view(scope, epic);
    }

    /** How far from today a cell can be typed outside the plan's window. */
    static final int MAX_DAYS_AHEAD = 366;

    /**
     * Types hours into cells (a day's hours replace the cell's; 0 clears it, at most 24): a day of the windows, or from today to
     * {@value #MAX_DAYS_AHEAD} days on. A cell of a sub-task in Jira, a past day's too, is kept until the push; the first one of a
     * sub-task keeps Jira's plan from today on besides (its past days stay Jira's until one is typed). Those of a Done sub-task are
     * its plan at once: no push sends them, and its Planned Start and End in Jira stay as they are.
     */
    @Transactional
    public DetailPlanView saveCells(AnkenScope scope, String epic, List<CellIn> in) {
        // the cells are checked against the lines only: the whole plan is computed once, after they are saved, on the same basis
        Basis b = basis(scope, epic);
        Drawn dr = drawn(b, epic);
        String today = dr.basis().ctx().today;
        String lastDay = Dates.addDays(today, MAX_DAYS_AHEAD);
        Set<String> window = new HashSet<>(dr.windowDone()); // holds the window without the Done lines
        Map<String, MatrixLine> lineOf = new HashMap<>();
        dr.built().lines().forEach(l -> lineOf.put(l.ref(), l));
        List<Cell> rowCells = new ArrayList<>();
        Map<String, List<Cell>> jira = new LinkedHashMap<>();
        Map<String, Map<String, Double>> done = new LinkedHashMap<>();
        for (CellIn c : in) {
            MatrixLine l = lineOf.get(c.ref());
            if (l == null || l.removed()) {
                throw new Invalid(c.ref() + " is not in the plan", "ref");
            }
            if (!window.contains(c.day()) && !(isDay(c.day()) && c.day().compareTo(today) >= 0 && c.day().compareTo(lastDay) <= 0)) {
                throw new Invalid(c.day() + " is outside the plan", "day");
            }
            if (c.hours() > 24) {
                throw new Invalid("At most 24 hours a day", "hours");
            }
            if (!(c.hours() >= 0)) {
                throw new Invalid("Hours must be 0 or more", "hours");
            }
            Cell cell = new Cell(c.ref(), c.day(), c.hours(), false);
            if (l.issueKey() == null) {
                rowCells.add(cell);
            } else if (l.closed()) {
                done.computeIfAbsent(c.ref(), k -> daysOf(l)).put(c.day(), c.hours());
            } else {
                jira.computeIfAbsent(c.ref(), k -> new ArrayList<>()).add(cell);
            }
        }
        Map<String, List<Cell>> pending = cells.jiraCells(epic);
        jira.forEach((key, typed) -> {
            seed(epic, lineOf.get(key), pending, today);
            cells.saveJiraCells(epic, typed);
        });
        cells.saveRowCells(rowCells);
        if (done.isEmpty()) {
            return compute(scope, epic, b).view();
        }
        done.forEach((key, days) -> saveDone(epic, key, days));
        return view(scope, epic); // the basis holds the days as they were
    }

    /**
     * The hours per day of a Done sub-task become its plan. The cells typed before it was Done are part of them and go; its other
     * changes not pushed (PIC, name) stay as they were.
     */
    private void saveDone(String epic, String key, Map<String, Double> days) {
        days.values().removeIf(h -> h <= 0);
        planDays.saveOwn(key, days);
        JiraEdit edit = cells.jiraEdits(epic).stream().filter(e -> e.issueKey().equals(key)).findFirst().orElse(null);
        cells.deleteJira(key);
        if (edit != null) {
            cells.saveJiraEdit(epic, edit);
        }
    }

    /**
     * Moves the hours of lines from today on {@code days} working days of each line's PIC (earlier when negative), as typed cells;
     * the days before today stay. Refused as a whole when a day would land before today or past today + {@value #MAX_DAYS_AHEAD}.
     */
    @Transactional
    public DetailPlanView shift(AnkenScope scope, String epic, ShiftIn in) {
        if (in.days() == 0) {
            throw new Invalid("Shift by 1 day or more", "days");
        }
        // the lines only, before; the whole plan once, after the cells moved
        Basis basis = basis(scope, epic);
        TrackerContext ctx = basis.ctx();
        String today = ctx.today;
        String lastDay = Dates.addDays(today, MAX_DAYS_AHEAD);
        Map<String, MatrixLine> lineOf = new HashMap<>();
        drawn(basis, epic).built().lines().forEach(l -> lineOf.put(l.ref(), l));
        List<Cell> rowCells = new ArrayList<>();
        Map<String, List<Cell>> jira = new LinkedHashMap<>();
        for (String ref : new LinkedHashSet<>(in.refs())) {
            MatrixLine l = lineOf.get(ref);
            if (l == null || l.removed() || l.closed()) {
                throw new Invalid(ref + " is not in the plan", "ref");
            }
            String pic = picOf(l, basis.all());
            Map<String, Double> moved = new TreeMap<>();
            for (DayHours c : l.cells()) {
                if (c.day().compareTo(today) < 0 || c.hours() <= 0) {
                    continue;
                }
                String to = Scheduling.shiftWorkDays(ctx.cal, pic, c.day(), in.days());
                if (to.compareTo(today) < 0) {
                    throw new Invalid(l.function() + " would move before today", "days");
                }
                if (to.compareTo(lastDay) > 0) {
                    throw new Invalid(l.function() + " would move beyond " + lastDay, "days");
                }
                moved.putIfAbsent(c.day(), 0.0);
                moved.merge(to, c.hours(), (a, b) -> a + b);
            }
            if (moved.values().stream().anyMatch(h -> h > 24)) {
                throw new Invalid("At most 24 hours a day", "days");
            }
            List<Cell> out = moved.entrySet().stream().map(e -> new Cell(ref, e.getKey(), e.getValue(), false)).toList();
            if (l.issueKey() == null) {
                rowCells.addAll(out);
            } else {
                jira.put(ref, out);
            }
        }
        Map<String, List<Cell>> pending = cells.jiraCells(epic);
        jira.forEach((key, out) -> {
            seed(epic, lineOf.get(key), pending, today);
            cells.saveJiraCells(epic, out);
        });
        cells.saveRowCells(rowCells);
        return compute(scope, epic, basis).view();
    }

    /** The PIC whose calendar a line follows: for a row's step, the person in its slot (JM Review: the JM), as the matrix shows it. */
    private static @Nullable String picOf(MatrixLine l, List<EstimationRow> rows) {
        EstimationRow r = l.issueKey() != null || l.rowId() == null ? null
                : rows.stream().filter(x -> x.id() == l.rowId()).findFirst().orElse(null);
        if (r == null || l.picSlot() == null) {
            return l.picId();
        }
        return switch (l.picSlot()) {
            case "jm" -> r.jmId();
            case "bal" -> r.balId();
            default -> r.baId();
        };
    }

    /** Whether {@code s} is a day as YYYY-MM-DD. */
    private static boolean isDay(String s) {
        try {
            return java.time.LocalDate.parse(s).toString().equals(s);
        } catch (java.time.format.DateTimeParseException e) {
            return false;
        }
    }

    /**
     * Before the first pending cell of a sub-task in Jira: keeps its plan from today on as pending cells (typed), else writing
     * one day would wipe the rest of Jira's plan.
     */
    private void seed(String epic, MatrixLine l, Map<String, List<Cell>> pending, String today) {
        String key = l.ref();
        if (pending.getOrDefault(key, List.of()).isEmpty()) {
            cells.saveJiraCells(epic, l.cells().stream().filter(d -> d.day().compareTo(today) >= 0)
                    .map(d -> new Cell(key, d.day(), d.hours(), false)).toList());
        }
    }

    /** Changes the Total (Spent + Remaining) and the PIC of a sub-task in Jira; kept until the push. */
    @Transactional
    public DetailPlanView editJiraLine(AnkenScope scope, String epic, String key, JiraLineIn in) {
        TrackerContext ctx = EstimationService.load(context, scope, epic);
        MatrixLine l = view(scope, epic).lines().stream().filter(x -> key.equals(x.issueKey())).findFirst()
                .orElseThrow(() -> new Invalid(key + " is not in the plan", "key"));
        if (l.closed()) {
            throw new Invalid(key + " is not in the plan", "key");
        }
        Double total = in.totalH();
        if (total != null && total < l.spentH() - 1e-9) {
            throw new Invalid("Total is below the hours already logged", "total_h");
        }
        String pic = blank(in.picId());
        if (pic != null && !ctx.isMember(epic, pic)) {
            throw new Invalid(ctx.notAMember(epic, pic), "pic_id");
        }
        JiraEdit was = cells.jiraEdits(epic).stream().filter(e -> e.issueKey().equals(key)).findFirst().orElse(null);
        Issue issue = ctx.subtasks().stream().filter(i -> i.key().equals(key)).findFirst().orElseThrow();
        Double remaining = was == null ? null : was.remainingH();
        if (total != null) {
            double wanted = Numbers.hours(total - l.spentH());
            remaining = Math.abs(wanted - issue.remainingH()) < 0.01 ? null : wanted;
        }
        String assignee = pic != null ? (pic.equals(issue.assigneeId()) ? null : pic) : was == null ? null : was.assigneeId();
        cells.saveJiraEdit(epic, new JiraEdit(key, remaining, assignee, was == null ? null : was.functionName()));
        return view(scope, epic);
    }

    /**
     * Renames a function: a row not in Jira yet with the steps of it already in Jira, or the sub-tasks of a function in Jira
     * (Done ones aside). A sub-task takes the new name in its Summary, in place of the old one, with the push; until then it is
     * pending. The name cannot be another function's under the same Task.
     */
    @Transactional
    public DetailPlanView renameFunction(AnkenScope scope, String epic, RenameIn in) {
        TrackerContext ctx = EstimationService.load(context, scope, epic);
        String name = in.name() == null ? "" : in.name().strip();
        if (name.isEmpty()) {
            throw new Invalid("Function is required", "name");
        }
        List<MatrixLine> lines = view(scope, epic).lines();
        List<EstimationRow> open = estimation.findByEpic(epic).stream().filter(r -> !r.pushed()).toList();
        EstimationRow row = in.rowId() == null ? null : open.stream().filter(r -> r.id() == in.rowId()).findFirst()
                .orElseThrow(() -> new NotFound("Estimation row " + in.rowId() + " is not in the plan", "row_id"));
        Set<String> keys = new LinkedHashSet<>(in.issueKeys() == null ? List.of() : in.issueKeys());
        if (row != null) {
            lines.stream().filter(l -> l.issueKey() != null && Objects.equals(l.linkedRowId(), row.id())).forEach(l -> keys.add(l.issueKey()));
        }
        Map<String, JiraEdit> edits = new HashMap<>();
        cells.jiraEdits(epic).forEach(e -> edits.put(e.issueKey(), e));
        Map<String, String> renamed = new HashMap<>();
        edits.values().stream().filter(e -> e.functionName() != null).forEach(e -> renamed.put(e.issueKey(), e.functionName()));
        List<Issue> issues = new ArrayList<>();
        for (String key : keys) {
            MatrixLine l = lines.stream().filter(x -> key.equals(x.issueKey())).findFirst()
                    .orElseThrow(() -> new Invalid(key + " is not in the plan", "issue_keys"));
            if (l.closed()) {
                continue;
            }
            Issue i = ctx.issue(key).orElseThrow();
            if (PlanLines.renamed(i.summary(), i.functionName(), name) == null) {
                throw new Invalid(key + ": its Summary does not hold its function's name, rename it on the Tickets screen", "name");
            }
            issues.add(i);
        }
        if (row == null && issues.isEmpty()) {
            throw new Invalid("Nothing to rename", "name");
        }
        // the Tasks the function is under: no other function there may have the name
        Set<String> tasks = new HashSet<>();
        if (row != null && row.taskKey() != null) {
            tasks.add(row.taskKey());
        }
        issues.forEach(i -> tasks.add(Text.orElse(i.parentKey(), "")));
        Set<String> mine = new HashSet<>(keys);
        boolean taken = open.stream().anyMatch(r -> (row == null || r.id() != row.id()) && r.taskKey() != null && tasks.contains(r.taskKey())
                && name.equalsIgnoreCase(r.functionName().strip()))
                || ctx.subtasks().stream().anyMatch(i -> i.epicKey().equals(epic) && !mine.contains(i.key()) && tasks.contains(Text.orElse(i.parentKey(), ""))
                && name.equalsIgnoreCase(RowLinks.functionOf(i, renamed)));
        if (taken) {
            throw new Invalid(name + " is already a function of its Task", "name");
        }
        // the function keeps its place in its sub-phase: under its new name too, the old one comes back when the change is dropped
        FunctionOrder order = cells.functionOrder(epic);
        List<FunctionOrder.Place> places = new ArrayList<>();
        if (row != null) {
            place(order, row.taskKey(), row.functionName(), name, places);
            estimation.rename(row.id(), name);
        }
        for (MatrixLine l : lines) {
            if (l.issueKey() != null && keys.contains(l.issueKey())) {
                place(order, ctx.issue(l.issueKey()).orElseThrow().parentKey(), l.function(), name, places);
            }
        }
        cells.saveFunctionOrder(epic, places);
        for (Issue i : issues) {
            JiraEdit was = edits.get(i.key());
            String to = name.equals(i.functionName()) ? null : name; // back to Jira's name: nothing to send
            cells.saveJiraEdit(epic, new JiraEdit(i.key(), was == null ? null : was.remainingH(), was == null ? null : was.assigneeId(), to));
        }
        return view(scope, epic);
    }

    private static void place(FunctionOrder order, @Nullable String taskKey, String from, String to, List<FunctionOrder.Place> out) {
        Integer at = order.of(taskKey, from);
        if (at != null) {
            out.add(new FunctionOrder.Place(Text.orElse(taskKey, ""), to, at));
        }
    }

    /**
     * Puts the functions of a sub-phase in the order of {@code refs}, each by one of its lines, in Jira or not. The rows not in Jira
     * yet are then planned by Auto allocate and created in that order.
     */
    @Transactional
    public DetailPlanView reorder(AnkenScope scope, String epic, List<String> refs) {
        Basis b = basis(scope, epic);
        Map<String, MatrixLine> lineOf = new HashMap<>();
        drawn(b, epic).built().lines().forEach(l -> lineOf.put(l.ref(), l));
        Set<List<String>> subphases = new HashSet<>();
        List<FunctionOrder.Place> places = new ArrayList<>();
        for (String ref : new LinkedHashSet<>(refs)) {
            MatrixLine l = lineOf.get(ref);
            if (l == null) {
                throw new Invalid(ref + " is not in the plan", "refs");
            }
            // a sub-task in Jira of a row shows in the row's function
            Long rowId = l.rowId() != null ? l.rowId() : l.linkedRowId();
            EstimationRow r = rowId == null ? null : b.rows().stream().filter(x -> x.id() == rowId).findFirst().orElse(null);
            String task = r != null ? r.taskKey() : l.taskKey();
            subphases.add(List.of(r == null ? l.phase() : r.phase(), Text.orElse(task, l.subphase())));
            places.add(new FunctionOrder.Place(Text.orElse(task, ""), r != null ? r.functionName() : l.function(), places.size()));
        }
        if (subphases.size() > 1) {
            throw new Invalid("A function moves only within its sub-phase", "refs");
        }
        cells.saveFunctionOrder(epic, places);
        return view(scope, epic);
    }

    /**
     * @param rowId     a row not in Jira yet; null for a function in Jira
     * @param issueKeys the sub-tasks in Jira of the function
     */
    public record RenameIn(@Nullable Long rowId, @Nullable List<String> issueKeys, @Nullable String name) {
    }

    /** Adds a function or a ticket to the estimation, after the other rows; its phase is its Task's. */
    public DetailPlanView addRow(AnkenScope scope, String epic, NewRowIn in) {
        return addRows(scope, epic, List.of(in));
    }

    /** Adds several functions or tickets at once, in order after the other rows: all of them are saved, or none. */
    public DetailPlanView addRows(AnkenScope scope, String epic, List<NewRowIn> in) {
        if (in.isEmpty()) {
            throw new Invalid("Add at least one function", "functions");
        }
        List<EstimationRow> next = new ArrayList<>(estimation.findByEpic(epic).stream().filter(r -> !r.pushed()).toList());
        for (NewRowIn r : in) {
            next.add(new EstimationRow(0, epic, next.size(), "", "", Objects.requireNonNullElse(r.functionName(), ""), r.steps(), r.effortH(),
                    null, null, null, r.taskKey(), null));
        }
        estimations.save(scope, epic, next);
        return view(scope, epic);
    }
}
