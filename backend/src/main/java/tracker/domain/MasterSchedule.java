package tracker.domain;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Master schedule rules: the hours a member gives an anken on a day, a phase's end, a member's budget in a phase. */
public final class MasterSchedule {
    private MasterSchedule() {
    }

    /** Days in a row without any hours after which a phase is said never to finish. */
    static final int GIVE_UP_DAYS = 366;

    /** Allocation on that day × the share of the day the member works (0 on a day off, half on a half-day leave). */
    public static double hoursOn(String memberId, String epic, String day, Allocations a, WorkCalendar cal) {
        Double h = a.hoursOn(memberId, epic, day);
        return h == null ? 0 : h * cal.capacityFactor(memberId, day);
    }

    /**
     * What a phase asks of its BAs, over the steps the detail plan did not remove.
     *
     * @param effortH       hours of the tickets and the BA's share of each step (Settings › Step weights)
     * @param beforeReviewH hours of the tickets and the Creates: the work done before the last function's reviews can start
     * @param tailDays      working days the longest function still takes after its Create: one per step, JM Review its own span
     */
    public record PhaseWork(double effortH, double beforeReviewH, int tailDays) {
        static final PhaseWork NONE = new PhaseWork(0, 0, 0);

        PhaseWork plus(PhaseWork o) {
            return new PhaseWork(effortH + o.effortH, beforeReviewH + o.beforeReviewH, Math.max(tailDays, o.tailDays));
        }
    }

    /** Phase → its BA work, phases in the order of their first row. */
    public static Map<String, PhaseWork> work(List<EstimationRow> rows, StepWeights w, double jmHoursPerDay) {
        return work(rows, List.of(), w, jmHoursPerDay);
    }

    /** As above, with the steps the detail plan changed or removed. */
    public static Map<String, PhaseWork> work(List<EstimationRow> rows, List<StepEdit> edits, StepWeights w, double jmHoursPerDay) {
        Map<String, PhaseWork> out = new LinkedHashMap<>();
        for (EstimationRow r : rows) {
            out.merge(r.phase(), workOf(PlanRows.steps(r.id(), r.steps(), r.effortH(), edits, w), w, jmHoursPerDay), PhaseWork::plus);
        }
        return out;
    }

    static PhaseWork workOf(List<PlanRows.RowStep> steps, StepWeights w, double jmHoursPerDay) {
        double ba = 0;
        double before = 0;
        int tail = 0;
        for (PlanRows.RowStep st : steps) {
            if (st.removed()) {
                continue;
            }
            ba += PlanRows.split(st, w)[0];
            if (st.kind() == null || st.kind() == StepKind.CREATE) {
                before += st.hours();
            } else if (st.kind() == StepKind.JM_REVIEW) {
                tail += Math.max(1, (int) Math.ceil(st.hours() / jmHoursPerDay - 1e-9)); // as the detail plan spans it
            } else {
                tail++;
            }
        }
        return new PhaseWork(ba, before, tail);
    }

}
