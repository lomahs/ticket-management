package tracker.application.service;

import java.util.ArrayList;
import java.util.List;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;

import org.jspecify.annotations.Nullable;

import tracker.application.service.DetailPlanService.DayHours;
import tracker.application.settings.TrackerSettings;
import tracker.application.service.DetailPlanService.MatrixLine;
import tracker.domain.Dates;
import tracker.domain.Numbers;
import tracker.domain.PlanRows;
import tracker.domain.ScheduleVersion.PhaseRow;
import tracker.domain.StepKind;
import tracker.domain.StepWeights;

/** The Master schedule made from the Detail plan: a row per phase with its planned days and Planned effort. */
public final class MasterRows {
    private MasterRows() {
    }

    /**
     * One row per phase of {@code phaseOrder}, in that order (a phase without lines too). A removed step and a cancelled function count for nothing.
     * Start and End are the first and last day with hours of the phase's lines; the effort is each line's Planned effort split
     * between BA and BAL by the step's shares (a ticket is the BA's; JM Review counts for neither).
     *
     * @param members phase → the members picked for it; a phase not in {@code phaseOrder} is not shown
     */
    public static List<PhaseRow> of(List<MatrixLine> lines, List<String> phaseOrder, Map<String, List<String>> members, StepWeights w) {
        List<PhaseRow> out = new ArrayList<>();
        for (String phase : phaseOrder) {
            String start = null;
            String end = null;
            double ba = 0;
            double bal = 0;
            for (MatrixLine l : lines) {
                if (l.removed() || l.cancelled() || !phase.equals(l.phase())) {
                    continue;
                }
                for (DayHours c : l.cells()) {
                    if (c.hours() > 0) {
                        start = earliest(start, c.day());
                        end = latest(end, c.day());
                    }
                }
                double[] split = PlanRows.split(new PlanRows.RowStep(kind(l.step()), l.ref(), l.planH(), null), w);
                ba = Numbers.sum(ba, split[0]);
                bal = Numbers.sum(bal, split[1]);
            }
            out.add(new PhaseRow(phase, start, end, Numbers.hours(ba), Numbers.hours(bal), members.getOrDefault(phase, List.of())));
        }
        return out;
    }

    /** The rows of {@code epic}: its phases with lines, in the order of its Phases & Tasks, with the members picked for them. */
    public static List<PhaseRow> of(TrackerSettings s, String epic, List<MatrixLine> lines) {
        return of(lines, phases(s, epic, lines), s.phaseMembersOf(epic), s.stepWeightsOf(epic));
    }

    /** The phases of {@code epic}'s lines, in the order of its Phases & Tasks. */
    public static List<String> phases(TrackerSettings s, String epic, List<MatrixLine> lines) {
        Set<String> names = new LinkedHashSet<>();
        lines.forEach(l -> names.add(l.phase()));
        return s.structureOf(epic).orderedPhases(names);
    }

    private static @Nullable StepKind kind(@Nullable String step) {
        return step == null ? null : StepKind.of(step);
    }

    private static String earliest(@Nullable String a, String b) {
        return a == null || b.compareTo(a) < 0 ? b : a;
    }

    private static String latest(@Nullable String a, String b) {
        return a == null ? b : Dates.max(a, b);
    }
}
