package tracker.domain.testing;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.function.Predicate;

import org.jspecify.annotations.Nullable;

import tracker.domain.Numbers;

/**
 * The plan line of the test burndown (R14, R15): a linked function's cases spread over its Create step's planned days at
 * cases per hour = cases ÷ the Create step's Plan Estimation.
 */
public final class TestPlan {
    private TestPlan() {
    }

    /**
     * @param planPerDay    the cases planned per day ({@link #casesPerDay}); empty when the Create step has no plan
     * @param workedByDate  worked cases (R11) per Test Date; a worked case without a Test Date is not in it
     */
    public record FunctionTests(String task, String function, long fileId, int total, Map<String, Double> planPerDay,
                                Map<String, Integer> workedByDate) {
    }

    /** @param actualRemaining null after today */
    public record Point(String date, boolean off, double planRemaining, @Nullable Double actualRemaining) {
    }

    /**
     * @param withoutPlan the linked files left out of Plan and Actual because their Create step has no plan: the burndown lists
     *                    them as missing a Create plan link (2026-12-20)
     */
    public record Burndown(int total, List<Point> days, List<Long> withoutPlan) {
    }

    /** Cases to test per day: total cases ÷ Plan Estimation × that day's Create hours, unrounded so the days add up; nothing when the estimate is not above 0. */
    public static Map<String, Double> casesPerDay(int totalCases, double createPlanEstimateH, Map<String, Double> createHoursByDay) {
        Map<String, Double> out = new TreeMap<>();
        if (createPlanEstimateH <= 0) {
            return out;
        }
        double rate = totalCases / createPlanEstimateH;
        createHoursByDay.forEach((day, h) -> {
            if (h > 0) out.put(day, rate * h);
        });
        return out;
    }

    /**
     * Sums the functions with a plan. The axis runs from the day before the first planned or dated day to the later of the
     * last planned day and today, every calendar day. Plan remaining at the end of a day = total − cases planned up to it
     * (never below 0); actual remaining = total − worked dated up to it; none after today. A worked case without a Test Date
     * or dated after today is still to test (2026-12-20: "Test date trống, tương lai --> coi như chưa test").
     */
    public static Burndown burndown(List<FunctionTests> fns, String today, Predicate<String> workingDay) {
        List<FunctionTests> planned = fns.stream().filter(f -> !f.planPerDay().isEmpty()).toList();
        List<Long> without = fns.stream().filter(f -> f.planPerDay().isEmpty()).map(FunctionTests::fileId).toList();
        int total = planned.stream().mapToInt(FunctionTests::total).sum();
        TreeMap<String, Double> plan = new TreeMap<>();
        TreeMap<String, Integer> worked = new TreeMap<>();
        for (FunctionTests f : planned) {
            f.planPerDay().forEach((d, n) -> plan.merge(d, n, Double::sum));
            f.workedByDate().forEach((d, n) -> {
                if (d.compareTo(today) <= 0) worked.merge(d, n, Integer::sum);
            });
        }
        TreeSet<String> dates = new TreeSet<>(plan.keySet());
        dates.addAll(worked.keySet());
        if (dates.isEmpty()) {
            return new Burndown(total, List.of(), without);
        }
        LocalDate day = LocalDate.parse(dates.first()).minusDays(1);
        String lastPlanned = plan.lastKey();
        LocalDate end = LocalDate.parse(lastPlanned.compareTo(today) >= 0 ? lastPlanned : today);
        List<Point> points = new ArrayList<>();
        double plannedSoFar = 0;
        int workedSoFar = 0;
        for (; !day.isAfter(end); day = day.plusDays(1)) {
            String d = day.toString();
            plannedSoFar += plan.getOrDefault(d, 0.0);
            workedSoFar += worked.getOrDefault(d, 0);
            Double actual = null;
            if (d.compareTo(today) <= 0) {
                actual = (double) (total - workedSoFar);
            }
            points.add(new Point(d, !workingDay.test(d), Math.max(0, Numbers.round(total - plannedSoFar, 2)), actual));
        }
        return new Burndown(total, points, without);
    }
}
