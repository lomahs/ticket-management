package tracker.domain;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;

import org.jspecify.annotations.Nullable;

/** Plan suggestions: dates for a new function's steps, and shifting a planned item. */
public final class Scheduling {
    private Scheduling() {
    }

    public static final int HOURS_PER_PLANNED_DAY = 6; // a step needs one planned day per 6 estimated hours

    /**
     * @param note    auto | skips (suggestion skipped days off) | edited | dayoff (an edited date lands on a day off)
     * @param reasons (date, reason); reason "weekend" for weekends
     */
    public record PlannedStep(StepKind step, String assigneeId, double estimateH, String start, String end, String note,
                              List<DateReason> reasons) {
    }

    /** Create × weight, rounded half-up to hundredths ({@link Numbers#hours}): 3h × 0.25 → 0.75, 7h × 0.3 → 2.1. */
    public static double stepEstimate(double createHours, double weight) {
        return Numbers.hours(createHours * weight);
    }

    /** The days off among {@code days} (deduplicated, in order) for the member. */
    public static List<DateReason> daysOff(WorkCalendar cal, String memberId, String... days) {
        List<DateReason> offs = new ArrayList<>();
        for (String d : new LinkedHashSet<>(List.of(days))) {
            String r = cal.off(d, memberId);
            if (Text.hasText(r)) {
                offs.add(new DateReason(d, r.equals(WorkCalendar.WEEKEND) ? "weekend" : r));
            }
        }
        return offs;
    }

    /**
     * The first {@code assignees.size()} steps (3 or 5), each starting on the working day after the previous one ends;
     * {@code overrides} may fix a step's start/end.
     */
    public static List<PlannedStep> suggestFunctionPlan(String firstDay, double createHours, List<String> assignees, StepWeights weights,
                                                        WorkCalendar cal, List<Map<String, String>> overrides) {
        List<PlannedStep> out = new ArrayList<>();
        String cur = firstDay;
        for (int i = 0; i < assignees.size(); i++) {
            StepDef st = Steps.STEPS.get(i);
            String who = assignees.get(i);
            double est = weights.stepHours(createHours, st.kind());
            int dur = Math.max(1, (int) Math.ceil(est / HOURS_PER_PLANNED_DAY));
            List<DateReason> skipped = new ArrayList<>();
            String[] suggested = cal.span(cur, dur, who, skipped);
            Map<String, String> o = overrides.get(i) != null ? overrides.get(i) : Map.of();
            String oStart = o.get("start");
            String oEnd = o.get("end");
            String start = Text.orElse(oStart, suggested[0]);
            String end = Text.hasText(oEnd) ? oEnd : Text.hasText(oStart) ? cal.span(oStart, dur, who)[1] : suggested[1];
            end = Dates.max(end, start);
            cur = Dates.addDays(end, 1);
            if (Text.hasText(oStart) || Text.hasText(oEnd)) {
                List<DateReason> offs = daysOff(cal, who, start, end);
                out.add(new PlannedStep(st.kind(), who, est, start, end, offs.isEmpty() ? "edited" : "dayoff", offs));
            } else {
                out.add(new PlannedStep(st.kind(), who, est, start, end, skipped.isEmpty() ? "auto" : "skips", skipped));
            }
        }
        return out;
    }

    /** Moves a planned item to {@code newStart}, keeping its length in calendar days. */
    public static String[] shiftPlan(String start, String end, String newStart) {
        return new String[]{newStart, Dates.addDays(newStart, Dates.dayDiff(start, end))};
    }

    /** {@code day} moved {@code n} working days of the member (earlier when negative); a day off counts from the next working day. */
    public static String shiftWorkDays(WorkCalendar cal, @Nullable String memberId, String day, int n) {
        String who = Text.orElse(memberId, ""); // no one: the team's working days
        String d = cal.nextWork(day, who);
        for (int left = Math.abs(n); left > 0; left--) {
            do {
                d = Dates.addDays(d, n > 0 ? 1 : -1);
            } while (Text.hasText(cal.off(d, who)));
        }
        return d;
    }
}
