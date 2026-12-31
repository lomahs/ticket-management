package tracker.application.service;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.TreeSet;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Service;

import tracker.application.AppError.CapabilityDisabled;
import tracker.application.AppError.Invalid;
import tracker.application.AppError.NotFound;
import tracker.application.JiraCalls;
import tracker.application.JiraRequests;
import tracker.application.SyncService;
import tracker.application.TaskCard;
import tracker.application.TrackerContext;
import tracker.application.TrackerContextLoader;
import tracker.application.service.SystemService.Mode;
import tracker.domain.Anken;
import tracker.domain.AnkenScope;
import tracker.domain.Capacity.PlanItem;
import tracker.domain.Capacity.WeekLoad;
import tracker.domain.Capacity;
import tracker.domain.DateReason;
import tracker.domain.Dates;
import tracker.domain.Effort;
import tracker.domain.Holiday;
import tracker.domain.Issue;
import tracker.domain.IssueKind;
import tracker.domain.Leave;
import tracker.domain.LeaveTypeInfo;
import tracker.domain.Scheduling;
import tracker.domain.StepKind;
import tracker.domain.Steps;
import tracker.domain.Text;
import tracker.domain.TicketField;
import tracker.domain.Viewer;

/** Planning: the Gantt by member, previews of pending moves (dates, reassignment, capacity) and pushing them to Jira. */
@Service
public class PlanningService {
    private final TrackerContextLoader context;
    private final JiraCalls calls;
    private final Mode mode;
    private final SyncService sync;
    private final AllocationService allocations;

    public PlanningService(TrackerContextLoader context, JiraCalls calls, Mode mode, SyncService sync, AllocationService allocations) {
        this.allocations = allocations;
        this.context = context;
        this.calls = calls;
        this.mode = mode;
        this.sync = sync;
    }

    /** Pushing a plan writes to Jira without a review per field, so it is kept to the demo site for now. */
    public boolean canPush() {
        return calls.enabled() && mode.demo();
    }

    public static final int CAPACITY_WEEKS = 5;

    public record DayHead(String date, boolean isToday, @Nullable String extraNote) {
    }

    /** @param kind holiday | leave | leave_half | null */
    public record DayCell(String date, @Nullable String kind, @Nullable String label, boolean tentative) {
    }

    /** @param colorStep step kind used for the block colour, or "other" */
    public record PlanBlock(TaskCard card, String colorStep) {
    }

    public record MemberLane(String memberId, List<DayCell> days, List<PlanBlock> items) {
    }

    public record MemberCapacity(String memberId, List<WeekLoad> weeks) {
    }

    public record PlanningView(String start, String end, List<DayHead> days, List<String> projects, List<MemberLane> rows,
                               List<MemberCapacity> capacity) {
    }

    public record PlanChange(String key, String start, String memberId) {
    }

    public record ChangePreview(String key, String fromStart, String fromEnd, @Nullable String fromMember, String toStart, String toEnd,
                                String toMember, List<DateReason> dayOff) {
    }

    public record UnavailableMove(String key, String reason) {}

    public record PlanningPreview(List<ChangePreview> changes, List<MemberCapacity> capacity, List<UnavailableMove> unavailable) {
    }

    private static DayCell dayCell(TrackerContext ctx, String mid, String day) {
        Holiday h = ctx.cal.holidayFor(mid, day);
        if (h != null) {
            return new DayCell(day, "holiday", h.name(), false);
        }
        Leave lv = ctx.cal.leave(mid, day);
        if (lv != null) {
            LeaveTypeInfo info = LeaveTypeInfo.of(lv.type());
            return new DayCell(day, info.full() ? "leave" : "leave_half", info.label(), info.tentative());
        }
        return new DayCell(day, null, null, false);
    }

    /** Sub-tasks with both planned dates. */
    private static List<Issue> planned(TrackerContext ctx) {
        return ctx.issues.stream().filter(i -> i.kind() == IssueKind.SUBTASK && Text.hasText(i.plannedStart())
                && Text.hasText(i.plannedEnd())).toList();
    }

    /**
     * The weekly load of the people of the scope: each sub-task's planned hours shared by its step's shares (Settings › Step
     * weights), as everywhere else. A pending move puts the hours on its new dates, and the share of the person it is taken
     * from on the person it is given to.
     */
    private List<MemberCapacity> capacity(TrackerContext ctx, AnkenScope scope, String start, Map<String, ChangePreview> moved) {
        List<PlanItem> items = new ArrayList<>();
        for (Issue i : ctx.counted(planned(ctx))) {
            ChangePreview c = moved.get(i.key());
            if (c == null) {
                items.addAll(ctx.planItems(i));
                continue;
            }
            for (Effort.PlanShare sh : ctx.planShares(i)) {
                String who = sh.memberId().equals(c.fromMember()) ? c.toMember() : sh.memberId();
                items.add(new PlanItem(i.key(), who, c.toStart(), c.toEnd(), i.estimateH() * sh.fraction()));
            }
        }
        AllocationService.Counted counted = allocations.counted(scope);
        List<String> memberIds = ctx.people;
        Map<String, List<WeekLoad>> loads = Capacity.weeklyCapacity(items, ctx.cal, memberIds, Dates.mondayOf(start),
                counted.allocations(), counted.epics(), ctx.settings.thresholds.capacityPct(), CAPACITY_WEEKS);
        return memberIds.stream().map(m -> new MemberCapacity(m, loads.get(m))).toList();
    }

    /** Lanes and capacity rows are the people of the scope. */
    public PlanningView view(AnkenScope scope, String start, int weeks) {
        if (weeks != 1 && weeks != 2) {
            throw new Invalid("weeks must be 1 or 2", "weeks");
        }
        TrackerContext ctx = context.load(scope);
        String first = Dates.mondayOf(start);
        String last = Dates.addDays(first, weeks * 7L - 1);
        List<String> days = new ArrayList<>();
        for (int n = 0; n < weeks * 7; n++) {
            String x = Dates.addDays(first, n);
            if (ctx.cal.visible(x)) {
                days.add(x);
            }
        }
        List<MemberLane> rows = new ArrayList<>();
        for (String mid : ctx.people) {
            List<Issue> items = new ArrayList<>(planned(ctx).stream().filter(i -> Objects.equals(ctx.worker(i), mid)
                    && i.plannedEnd().compareTo(first) >= 0 && i.plannedStart().compareTo(last) <= 0).toList());
            items.sort(Comparator.comparing(Issue::plannedStart).thenComparing(Issue::plannedEnd).thenComparing(Issue::key));
            List<PlanBlock> blocks = items.stream().map(i -> {
                StepKind k = i.step() != null ? i.step() : Steps.stepHint(i.summary());
                return new PlanBlock(ctx.card(i), k != null ? k.value() : "other");
            }).toList();
            rows.add(new MemberLane(mid, days.stream().map(x -> dayCell(ctx, mid, x)).toList(), blocks));
        }
        List<DayHead> heads = days.stream().map(x -> new DayHead(x, x.equals(ctx.today), ctx.cal.extraDays().get(x))).toList();
        List<String> projects = List.copyOf(new TreeSet<>(ctx.anken.stream().map(Anken::project).toList()));
        return new PlanningView(first, last, heads, projects, rows, capacity(ctx, scope, first, Map.of()));
    }

    /** Every key must be in the scope (else not found); a new worker must be a member of the ticket's anken. */
    private static List<ChangePreview> previews(TrackerContext ctx, List<PlanChange> changes, @Nullable List<UnavailableMove> unavailable) {
        List<ChangePreview> out = new ArrayList<>();
        for (int n = 0; n < changes.size(); n++) {
            PlanChange ch = changes.get(n);
            Issue i = ctx.issue(ch.key()).filter(ticket -> ticket.kind() == IssueKind.SUBTASK).orElse(null);
            try {
                if (i == null) throw new NotFound("Ticket " + ch.key() + " was not found", "key");
                if (!Text.hasText(i.plannedStart()) || !Text.hasText(i.plannedEnd())) {
                    throw new Invalid(ch.key() + " has no plan to move", "key");
                }
                if (!ctx.members.containsKey(ch.memberId())) {
                    throw new Invalid("Unknown member " + ch.memberId(), "member_id");
                }
                if (!Objects.equals(ch.memberId(), ctx.worker(i)) && !ctx.isMember(i.epicKey(), ch.memberId())) {
                    throw new Invalid(ctx.notAMember(i.epicKey(), ch.memberId()), "changes." + n + ".member_id");
                }
            } catch (NotFound | Invalid e) {
                if (unavailable == null) throw e;
                unavailable.add(new UnavailableMove(ch.key(), e.getMessage()));
                continue;
            }
            String[] to = Scheduling.shiftPlan(i.plannedStart(), i.plannedEnd(), ch.start());
            List<DateReason> offs = Scheduling.daysOff(ctx.cal, ch.memberId(), to[0], to[1]);
            out.add(new ChangePreview(i.key(), i.plannedStart(), i.plannedEnd(), ctx.worker(i), to[0], to[1], ch.memberId(), offs));
        }
        return out;
    }

    public PlanningPreview preview(AnkenScope scope, String start, List<PlanChange> changes) {
        return preview(scope, start, changes, false);
    }

    /** The Gantt may recover a stored list with stale keys. Only echo keys the caller supplied, never hidden ticket details. */
    public PlanningPreview preview(AnkenScope scope, String start, List<PlanChange> changes, boolean allowUnavailable) {
        TrackerContext ctx = context.load(scope);
        List<UnavailableMove> unavailable = new ArrayList<>();
        List<ChangePreview> pv = previews(ctx, changes, allowUnavailable ? unavailable : null);
        Map<String, ChangePreview> moved = new HashMap<>();
        pv.forEach(c -> moved.put(c.key(), c));
        return new PlanningPreview(pv, capacity(ctx, scope, start, moved), unavailable);
    }

    /** Writes the moves to Jira (only the fields that move, one logged request per issue) and reads the moved issues back. */
    public List<String> push(Viewer actor, AnkenScope scope, List<PlanChange> changes) {
        if (!canPush()) {
            throw new CapabilityDisabled("Pushing a plan to Jira is not available yet");
        }
        TrackerContext ctx = context.load(scope);
        List<ChangePreview> pv = previews(ctx, changes, null);
        for (ChangePreview c : pv) {
            boolean reassigned = !Objects.equals(c.toMember(), c.fromMember());
            if (reassigned && !Text.hasText(ctx.members.get(c.toMember()).jiraAccountId())) {
                throw new Invalid(ctx.members.get(c.toMember()).name() + " has no Jira account", "member_id");
            }
        }
        List<String> keys = new ArrayList<>();
        try {
            for (ChangePreview c : pv) {
                Map<TicketField, Object> values = new java.util.EnumMap<>(TicketField.class);
                if (!Objects.equals(c.toStart(), c.fromStart())) {
                    values.put(TicketField.PLANNED_START, c.toStart());
                }
                if (!Objects.equals(c.toEnd(), c.fromEnd())) {
                    values.put(TicketField.PLANNED_END, c.toEnd());
                }
                if (!Objects.equals(c.toMember(), c.fromMember())) {
                    values.put(TicketField.ASSIGNEE, ctx.members.get(c.toMember()).jiraAccountId());
                }
                var request = JiraRequests.update(c.key(), new HashMap<>(values), ctx.settings.fieldMapping);
                if (request.isPresent()) {
                    calls.send(actor, JiraCalls.PLANNING, c.key(), request.get());
                    keys.add(c.key());
                }
            }
        } finally {
            if (!keys.isEmpty()) {
                sync.refresh(keys);
            }
        }
        return keys;
    }
}
