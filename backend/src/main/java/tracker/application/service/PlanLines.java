package tracker.application.service;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;

import org.jspecify.annotations.Nullable;

import tracker.application.TrackerContext;
import tracker.application.ports.PlanCellRepository.Cell;
import tracker.application.ports.PlanCellRepository.JiraEdit;
import tracker.application.service.DetailPlanService.DayHours;
import tracker.application.service.DetailPlanService.MatrixLine;
import tracker.domain.DetailMatrix;
import tracker.domain.DetailScheduler;
import tracker.domain.DetailScheduler.Placed;
import tracker.domain.Effort;
import tracker.domain.EstimationRow;
import tracker.domain.FunctionOrder;
import tracker.domain.Issue;
import tracker.domain.Member;
import tracker.domain.Numbers;
import tracker.domain.PhaseGroups;
import tracker.domain.PlanRows;
import tracker.domain.Role;
import tracker.domain.Status;
import tracker.domain.StepKind;
import tracker.domain.StepWeights;
import tracker.domain.Text;
import tracker.domain.Worklog;

/**
 * The lines of the detail plan's matrix: one per step of the unpushed rows, then one per sub-task of the anken in Jira; with
 * who carries each cell's hours ({@code parts}) and the steps of the unpushed rows as placed ({@code placed}).
 */
final class PlanLines {
    private PlanLines() {
    }

    /**
     * @param parts  each cell's hours by its people's shares; none for a removed step or a Closed sub-task
     * @param placed one per share of each unpushed step not removed that has cells: its hours and first and last day
     */
    record Built(List<MatrixLine> lines, List<DetailScheduler.Part> parts, List<Placed> placed) {
    }

    /**
     * A line before Planned, Not yet, Start, End and the step order are worked out from its cells.
     *
     * @param shares     who carries its cells from today on; {@code pastShares} before today (a pending PIC takes over from today)
     */
    private record Draft(MatrixLine base, DetailMatrix.Line line, List<Effort.PlanShare> shares, List<Effort.PlanShare> pastShares,
                         @Nullable StepKind kind) {
    }

    static Built build(TrackerContext ctx, String epic, List<EstimationRow> rows, Map<Long, List<PlanRows.RowStep>> stepsOf,
                       Map<String, String> names, StepWeights w, List<Cell> rowCells, Map<String, List<Cell>> jiraCells,
                       List<JiraEdit> edits, RowLinks links, FunctionOrder order) {
        List<Draft> drafts = new ArrayList<>();
        String pim = pim(ctx, epic, null);
        Map<String, List<Cell>> cellsOf = new HashMap<>();
        rowCells.forEach(c -> cellsOf.computeIfAbsent(c.ref(), k -> new ArrayList<>()).add(c));
        for (EstimationRow r : rows) {
            for (PlanRows.RowStep st : stepsOf.get(r.id())) {
                List<DayHours> cells = sorted(cellsOf.getOrDefault(st.ref(), List.of()).stream()
                        .map(c -> new DayHours(c.day(), c.hours(), c.auto())).toList());
                String step = st.kind() == null ? null : st.kind().value();
                MatrixLine base = new MatrixLine(st.ref(), r.id(), null, r.phase(), r.functionName(), step,
                        names.getOrDefault(st.ref(), r.functionName()), PlanRows.assignee(st, r.baId(), r.balId(), w), reporter(st.kind(), r, w, pim), Numbers.hours(st.hours()), 0, 0, 0, null, null, cells, List.of(),
                        false, false, false, st.removed(), st.edit() != null && st.edit().effortH() != null, Numbers.hours(st.hours()), 0, 0,
                        r.subphase(), picSlot(st.kind(), w), null, null, order.of(r.taskKey(), r.functionName()), false, r.taskKey(), requiredSlots(st.kind(), w));
                // a row with steps in Jira is ordered with them, in its function's chain there
                DetailMatrix.Line line = new DetailMatrix.Line(st.ref(), links.chainOfRow().getOrDefault(r.id(), "row:" + r.id()),
                        st.kind() == null ? 0 : st.kind().ordinal(), false,
                        st.hours(), 0, map(cells));
                List<Effort.PlanShare> shares = st.removed() ? List.of() : PlanRows.shares(st, r.baId(), r.balId(), w);
                drafts.add(new Draft(base, line, shares, shares, st.kind()));
            }
        }
        drafts.addAll(jira(ctx, epic, jiraCells, edits, links, order));

        // removed and Closed lines count for nothing; a Jira line's days before today are locked, so only its days from today on
        Set<String> outOfOrder = DetailMatrix.outOfOrder(drafts.stream().filter(d -> !d.base().removed() && !d.base().closed())
                .map(d -> d.base().issueKey() == null ? d.line() : fromToday(d.line(), ctx.today)).toList());
        List<MatrixLine> lines = new ArrayList<>();
        List<DetailScheduler.Part> parts = new ArrayList<>();
        List<Placed> placed = new ArrayList<>();
        for (Draft d : drafts) {
            MatrixLine b = d.base();
            DetailMatrix.Line l = d.line();
            String start = DetailMatrix.start(l);
            String end = DetailMatrix.end(l);
            // a done sub-task (Resolved or Closed): nothing is left to plan, whatever its plan in Jira says
            lines.add(new MatrixLine(b.ref(), b.rowId(), b.issueKey(), b.phase(), b.function(), b.step(), b.summary(), b.picId(), b.reporterId(),
                    b.totalH(), b.spentH(), b.closed() ? b.totalH() : DetailMatrix.plannedH(l, ctx.today),
                    b.closed() ? 0 : DetailMatrix.notYetH(l, ctx.today), start, end, b.cells(),
                    b.logged(), b.closed(), b.pending(), outOfOrder.contains(b.ref()), b.removed(), b.edited(), b.planEstimateH(),
                    planH(b.cells()), Numbers.hours(b.planEstimateH() - planH(b.cells())), b.subphase(), b.picSlot(), b.linkedRowId(),
                    b.actualRemainingH(), b.functionOrder(), b.cancelled(), b.taskKey(), b.requiredSlots()));
            for (DayHours c : b.cells()) {
                for (Effort.PlanShare sh : c.day().compareTo(ctx.today) < 0 ? d.pastShares() : d.shares()) {
                    parts.add(new DetailScheduler.Part(b.ref(), sh.memberId(), c.day(), c.hours() * sh.fraction()));
                }
            }
            for (Effort.PlanShare sh : d.shares()) {
                if (b.issueKey() == null && start != null && end != null) {
                    double sum = b.cells().stream().mapToDouble(DayHours::hours).sum();
                    placed.add(new Placed(b.ref(), b.phase(), d.kind(), sh.memberId(), sum * sh.fraction(), start, end));
                }
            }
        }
        return new Built(lines, parts, placed);
    }

    /**
     * Every sub-task of the anken in Jira, grouped by phase then function, those of a Task in the order dragged. Its
     * days are Jira's plan (Detail Planning's days as pushed when they all lie within its Planned Start and End in Jira, else {@link TrackerContext#planDays}); a past day typed
     * here replaces Jira's, and from today on the pending cells replace the plan when the sub-task has any (a pending Remaining
     * or PIC alone keeps it).
     */
    private static List<Draft> jira(TrackerContext ctx, String epic, Map<String, List<Cell>> jiraCells, List<JiraEdit> edits, RowLinks links,
                                    FunctionOrder order) {
        Map<String, String> groups = DetailPlanService.groupOfTask(ctx, epic);
        Map<String, JiraEdit> editOf = new HashMap<>();
        edits.forEach(e -> editOf.put(e.issueKey(), e));
        // phase → function → its sub-tasks, in the order they first come
        Map<String, Map<String, List<Issue>>> grouped = new LinkedHashMap<>();
        for (Issue i : ctx.subtasks()) {
            if (i.epicKey().equals(epic)) {
                String phase = groups.get(Text.orElse(i.parentKey(), ""));
                grouped.computeIfAbsent(phase, k -> new LinkedHashMap<>()).computeIfAbsent(chain(i), k -> new ArrayList<>()).add(i);
            }
        }
        List<Draft> out = new ArrayList<>();
        grouped.forEach((phase, functions) -> {
            List<Function> shown = new ArrayList<>();
            functions.forEach((chain, issues) -> {
                List<Issue> ordered = new ArrayList<>(issues);
                ordered.sort(Comparator.comparingInt(PlanLines::order));
                shown.add(new Function(ordered.getFirst().parentKey(), ordered.stream().map(i -> jiraLine(ctx, phase, chain, i,
                        jiraCells.get(i.key()), editOf.get(i.key()), links.rowOfIssue().get(i.key()), order)).toList()));
            });
            order.sort(shown, Function::taskKey, f -> f.steps().getFirst().base().function()).forEach(f -> out.addAll(f.steps()));
        });
        return out;
    }

    /** A function in Jira: the lines of its sub-tasks, in step order. */
    private record Function(@Nullable String taskKey, List<Draft> steps) {
    }

    private static Draft jiraLine(TrackerContext ctx, String phase, String chain, Issue i, @Nullable List<Cell> pendingCells,
                                  @Nullable JiraEdit edit, @Nullable Long linkedRowId, FunctionOrder order) {
        boolean hasCells = pendingCells != null && !pendingCells.isEmpty();
        boolean pending = hasCells || edit != null;
        Map<String, Double> plan = ctx.detailPlanDays(i);
        // a past day typed here (0 too) replaces Jira's; the others stay Jira's. From today on, the pending cells alone
        Set<String> typedPast = new java.util.HashSet<>();
        if (hasCells) {
            pendingCells.stream().filter(c -> c.day().compareTo(ctx.today) < 0).forEach(c -> typedPast.add(c.day()));
        }
        List<DayHours> cells = new ArrayList<>();
        plan.forEach((d, h) -> {
            if (!hasCells || (d.compareTo(ctx.today) < 0 && !typedPast.contains(d))) {
                cells.add(new DayHours(d, h, false));
            }
        });
        if (hasCells) {
            pendingCells.stream().filter(c -> c.hours() > 0).forEach(c -> cells.add(new DayHours(c.day(), c.hours(), c.auto())));
        }
        List<DayHours> days = sorted(cells);
        boolean closed = i.status() == Status.RESOLVED || i.status() == Status.CLOSED; // done: Resolved or Closed
        double spent = i.loggedH();
        double remaining = edit != null && edit.remainingH() != null ? edit.remainingH() : i.remainingH();
        double total = Numbers.hours(closed ? spent : spent + remaining);
        String pic = edit != null && edit.assigneeId() != null ? edit.assigneeId() : i.assigneeId();
        String function = Text.hasText(i.functionName()) ? i.functionName() : i.summary();
        String summary = i.summary();
        String renamed = edit == null || edit.functionName() == null ? null : renamed(i.summary(), i.functionName(), edit.functionName());
        if (renamed != null) {
            function = Objects.requireNonNull(edit.functionName());
            summary = renamed;
        }
        Map<String, Double> logged = new TreeMap<>();
        for (Worklog wl : i.worklogs()) {
            logged.merge(wl.date(), wl.hours(), Numbers::sum);
        }
        MatrixLine base = new MatrixLine(i.key(), null, i.key(), phase, function,
                i.step() == null ? null : i.step().value(), summary, pic, i.reporterId(), total, spent, 0, 0, null, null, days,
                logged.entrySet().stream().map(e -> new DayHours(e.getKey(), Numbers.hours(e.getValue()), false)).toList(), closed, pending,
                false, false, false, Numbers.hours(i.estimateH()), 0, 0,
                ctx.issue(Text.orElse(i.parentKey(), "")).map(t -> PhaseGroups.taskName(t.summary())).orElse(""), null, linkedRowId,
                Numbers.hours(i.remainingH()), order.of(i.parentKey(), function), ctx.cancelled(i), i.parentKey(), List.of());
        DetailMatrix.Line line = new DetailMatrix.Line(i.key(), chain, PlanLines.order(i), true, total, spent, map(days),
                logged.getOrDefault(ctx.today, 0.0));
        List<Effort.PlanShare> past = closed ? List.of() : ctx.planShares(i);
        return new Draft(base, line, closed ? List.of() : shares(past, i.assigneeId(), pic), past, i.step());
    }

    /** {@code summary} with its function's name {@code from} (its last place) changed to {@code to}; null when it does not hold it. */
    static @Nullable String renamed(String summary, @Nullable String from, String to) {
        if (!Text.hasText(from)) {
            return null;
        }
        int at = summary.lastIndexOf(from);
        return at < 0 ? null : summary.substring(0, at) + to + summary.substring(at + from.length());
    }

    /** Dependencies of this line alone for a picked push, including shares and the Jira assignee. */
    static List<String> requiredSlots(@Nullable StepKind kind, StepWeights w) {
        if (kind == null) return List.of("pic_ba");
        List<String> fields = new ArrayList<>();
        if (w.shareOf(kind).ba() > 0 || w.picOf(kind) == Role.BA || w.picRoleOf(kind) == Role.BA) fields.add("pic_ba");
        if (w.shareOf(kind).bal() > 0 || w.picOf(kind) == Role.BAL) fields.add("pic_bal");
        if (kind == StepKind.JM_REVIEW) fields.add("pic_jm");
        return fields;
    }

    /** Whose person a row's step's PIC cell picks ({@link StepWeights#picRoleOf}); a ticket's BA. */
    static String picSlot(@Nullable StepKind kind, StepWeights w) {
        if (kind == null) {
            return "ba";
        }
        return switch (w.picRoleOf(kind)) {
            case JM -> "jm";
            case BAL -> "bal";
            default -> "ba";
        };
    }

    /**
     * Who reports a row's step in Jira, by Settings › Step weights: the PIM ({@code pim}), the row's BA or its BAL; none (Jira's
     * default, the account that pushes) for a ticket or when nobody is in that role.
     */
    static @Nullable String reporter(@Nullable StepKind kind, EstimationRow r, StepWeights w, @Nullable String pim) {
        if (kind == null) {
            return null;
        }
        return switch (w.reporterOf(kind)) {
            case PIM -> pim;
            case BA -> r.baId();
            case BAL -> r.balId();
            default -> null;
        };
    }

    /** The anken's PIM who reports: {@code pusher} when they are one, else the first of them by id; null when it has none. */
    static @Nullable String pim(TrackerContext ctx, String epic, @Nullable String pusher) {
        if (pusher != null && isPim(ctx, epic, pusher)) {
            return pusher;
        }
        return ctx.ankenMembers.getOrDefault(epic, Set.of()).stream().filter(id -> isPim(ctx, epic, id)).sorted().findFirst().orElse(null);
    }

    private static boolean isPim(TrackerContext ctx, String epic, String id) {
        Member m = ctx.members.get(id);
        return m != null && m.role() == Role.PIM && ctx.isMember(epic, id);
    }

    /** Planned effort: the hours of every day, past ones included. */
    private static double planH(List<DayHours> cells) {
        return Numbers.hours(cells.stream().mapToDouble(DayHours::hours).sum());
    }

    /** The shares of a sub-task in Jira, the one of its assignee moved to the PIC not pushed yet. */
    static List<Effort.PlanShare> shares(List<Effort.PlanShare> shares, @Nullable String assignee, @Nullable String pic) {
        if (assignee == null || pic == null || assignee.equals(pic)) {
            return shares;
        }
        Map<String, Double> out = new LinkedHashMap<>();
        shares.forEach(sh -> out.merge(sh.memberId().equals(assignee) ? pic : sh.memberId(), sh.fraction(), Double::sum));
        return out.entrySet().stream().map(e -> new Effort.PlanShare(e.getKey(), e.getValue())).toList();
    }

    /** {@code l} with its cells from {@code today} on only. */
    private static DetailMatrix.Line fromToday(DetailMatrix.Line l, String today) {
        Map<String, Double> cells = new TreeMap<>(l.cells());
        cells.keySet().removeIf(d -> d.compareTo(today) < 0);
        return new DetailMatrix.Line(l.ref(), l.chain(), l.order(), l.jira(), l.totalH(), l.spentH(), cells, l.loggedTodayH());
    }

    /**
     * The function a sub-task is a step of, else the sub-task alone. A function is its name under its Task, as the Function
     * Matrix has it ({@link tracker.domain.Flags#buildFunctions}): the same name under another Task is another function.
     */
    static String chain(Issue i) {
        return Text.hasText(i.functionId()) ? "fn:" + Text.orElse(i.parentKey(), "") + ":" + i.functionId() : i.key();
    }

    private static int order(Issue i) {
        return i.step() == null ? 0 : i.step().ordinal();
    }

    private static List<DayHours> sorted(List<DayHours> cells) {
        List<DayHours> out = new ArrayList<>(cells);
        out.sort(Comparator.comparing(DayHours::day));
        return List.copyOf(out);
    }

    private static Map<String, Double> map(List<DayHours> cells) {
        Map<String, Double> out = new TreeMap<>();
        cells.forEach(c -> out.merge(c.day(), c.hours(), Numbers::sum));
        return out;
    }
}
