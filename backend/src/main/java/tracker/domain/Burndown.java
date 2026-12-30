package tracker.domain;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;

import org.jspecify.annotations.Nullable;

/**
 * Effort burndown over every day, off days included, from the working day before the scope's start to the latest Planned End;
 * hours planned or logged (up to today) outside that span widen it, so each day keeps its own hours. The first day is the
 * baseline: nothing is planned or logged on it, so the plan still has the whole estimate left. The Baseline plan, when the
 * anken has one, is drawn the same way from its own estimates and days (docs/glossary.md).
 * Plan: the estimate less the hours planned up to the day ({@link PlanDays}). Actual: Jira's remaining estimate, live today;
 * on an earlier day as Jira's changelog had it at the end of that day, moved by the hours logged on another day than the one
 * they were entered on, plus the Original Estimate changes approved after it; else (no changelog) rebuilt from the worklogs:
 * what remains now plus the hours logged after that day.
 */
public final class Burndown {
    private Burndown() {
    }

    /**
     * @param planDays    the hours planned on each day ({@link PlanDays#of})
     * @param remainingH  Jira's remaining estimate now (0 once Closed)
     * @param estimateChanges the Original Estimate changes (approved), by day: the hours added (negative: taken off)
     * @param remainingChanges the Remaining Estimate changes in Jira's changelog, in the order Jira made them
     */
    public record Item(String key, String start, String end, double estimateH, Map<String, Double> planDays, List<Worklog> worklogs,
                       double remainingH, Map<String, Double> estimateChanges, List<RemainingChange> remainingChanges) {
        /** An item whose Remaining Estimate has no changelog. */
        public Item(String key, String start, String end, double estimateH, Map<String, Double> planDays, List<Worklog> worklogs,
                    double remainingH, Map<String, Double> estimateChanges) {
            this(key, start, end, estimateH, planDays, worklogs, remainingH, estimateChanges, List.of());
        }
    }

    /** One Remaining Estimate change of the changelog, in hours; a blank side is null. */
    public record RemainingChange(String date, @Nullable Double from, @Nullable Double to) {
    }

    /**
     * Remaining hours at the end of the day.
     *
     * @param off              not a working day of the calendar (a weekend, unless it is an extra working day)
     * @param plannedH         planned to burn on this day
     * @param loggedH          logged on this day
     * @param actualRemainingH null after today
     * @param baselineRemainingH what the Baseline plan leaves at the end of the day; null without a baseline
     * @param beforeCancelH    what the plan would leave with the cancelled functions still in it; null without any
     */
    public record BurndownDay(String date, boolean off, double plannedH, double loggedH, double planRemainingH, @Nullable Double actualRemainingH,
                              @Nullable Double baselineRemainingH, @Nullable Double beforeCancelH) {
    }

    /**
     * A cancelled function whose hours the burndown leaves out.
     *
     * @param key       its Create sub-task
     * @param task      its Task (sub-phase) by its name without the leading brackets
     * @param date      the day its last sub-task was closed; null when the changelog does not have it
     * @param estimateH the Original Estimates left out
     */
    public record CancelledFunction(String key, String task, String function, @Nullable String date, double estimateH) {
    }

    /**
     * What the cancelled functions take out of a burndown: like an Original Estimate change, from the first day.
     *
     * @param functions by the day they were cancelled
     */
    public record Cancelled(double estimateH, List<CancelledFunction> functions) {
    }

    /** The cancelled functions of a scope and their sub-tasks, which count in no figure of the chart. */
    public record CancelledWork(List<CancelledFunction> functions, List<Item> items) {
        public static final CancelledWork NONE = new CancelledWork(List.of(), List.of());
    }

    /**
     * @param planRemainingH and actualRemainingH: at the end of today (the plan is the estimate when today is before the range)
     * @param baselineH      Σ the Baseline plan's Original Estimates; null without a baseline
     * @param cancelled      what the cancelled functions took out of every other figure; null without any
     */
    public record BurndownChart(double estimateH, @Nullable String start, @Nullable String end, double planRemainingH, double actualRemainingH,
                         List<BurndownDay> days, @Nullable Double baselineH, @Nullable Cancelled cancelled) {
    }

    /** The working day before {@code start}, else the day before it. */
    static String dayBefore(String start, WorkCalendar cal) {
        String d = Dates.addDays(start, -1);
        for (int n = 0; n < 14 && !cal.visible(d); n++) {
            d = Dates.addDays(d, -1);
        }
        return cal.visible(d) ? d : Dates.addDays(start, -1);
    }

    /**
     * @param from the start of the scope (anken, phase or sub-phase), which can be before the items' own starts when they are
     *             filtered by member; null: the earliest Planned Start of the items
     */
    public static BurndownChart compute(List<Item> items, WorkCalendar cal, String today, @Nullable String from) {
        return compute(items, cal, today, from, null, CancelledWork.NONE);
    }

    /** @param baseline the Baseline plan's sub-tasks in the scope; null: the anken has no baseline */
    public static BurndownChart compute(List<Item> items, WorkCalendar cal, String today, @Nullable String from,
                                        @Nullable List<Baseline.Item> baseline) {
        return compute(items, cal, today, from, baseline, CancelledWork.NONE);
    }

    /** @param gone the cancelled functions of the scope, none of whose sub-tasks is in {@code items} */
    public static BurndownChart compute(List<Item> items, WorkCalendar cal, String today, @Nullable String from,
                                        @Nullable List<Baseline.Item> baseline, CancelledWork gone) {
        double est = items.stream().mapToDouble(Item::estimateH).sum();
        Map<String, Double> burn = new HashMap<>();
        Map<String, Double> logged = new HashMap<>();
        for (Item i : items) {
            i.planDays().forEach((d, h) -> burn.merge(d, h, Numbers::sum));
            for (Worklog w : i.worklogs()) {
                if (w.date().compareTo(today) <= 0) {
                    logged.merge(w.date(), w.hours(), Numbers::sum);
                }
            }
        }
        Map<String, Double> base = new HashMap<>();
        double baseEst = 0;
        if (baseline != null) {
            for (Baseline.Item b : baseline) {
                baseEst += b.estimateH();
                b.days().forEach((d, h) -> base.merge(d, h, Numbers::sum));
            }
        }
        Map<String, Double> goneBurn = new HashMap<>();
        gone.items().forEach(i -> i.planDays().forEach((d, h) -> goneBurn.merge(d, h, Numbers::sum)));
        double goneEst = gone.items().stream().mapToDouble(Item::estimateH).sum();
        // the span: the items' dates and hours, and the days of the Baseline plan and of the cancelled functions (they are drawn
        // even when no item is left)
        List<String> dates = Stream.of(items.stream().map(Item::start), items.stream().map(Item::end), burn.keySet().stream(),
                logged.keySet().stream(), base.keySet().stream(), goneBurn.keySet().stream()).flatMap(x -> x).toList();
        if (dates.isEmpty()) {
            return new BurndownChart(0, null, null, 0, 0, List.of(), null, null);
        }
        String early = Stream.concat(dates.stream(), Stream.ofNullable(from)).min(String::compareTo).orElseThrow();
        String lo = dayBefore(early, cal);
        String hi = dates.stream().max(String::compareTo).orElseThrow();
        List<String> days = Dates.daysBetween(lo, hi);
        double now = items.stream().mapToDouble(Item::remainingH).sum();
        List<BurndownDay> out = new ArrayList<>();
        double planned = 0;
        double basePlanned = 0;
        double gonePlanned = 0;
        double planToday = est;
        for (String d : days) {
            planned += burn.getOrDefault(d, 0.0);
            basePlanned += base.getOrDefault(d, 0.0);
            gonePlanned += goneBurn.getOrDefault(d, 0.0);
            Double baseRem = baseline == null ? null : Numbers.round(Math.max(0, baseEst - basePlanned), 2);
            double planRem = Math.max(0, est - planned);
            if (d.compareTo(today) <= 0) {
                planToday = planRem;
            }
            Double actual = d.equals(today) ? Double.valueOf(now) : d.compareTo(today) < 0 ? Double.valueOf(actualOn(items, d, today)) : null;
            out.add(new BurndownDay(d, !cal.visible(d), Numbers.round(burn.getOrDefault(d, 0.0), 2),
                    Numbers.round(logged.getOrDefault(d, 0.0), 2), Numbers.round(planRem, 2), actual == null ? null : Numbers.round(actual, 2),
                    baseRem, gone.items().isEmpty() ? null : Numbers.round(planRem + Math.max(0, goneEst - gonePlanned), 2)));
        }
        return new BurndownChart(Numbers.round(est, 2), days.get(0), days.get(days.size() - 1), Numbers.round(planToday, 2),
                Numbers.round(now, 2), out, baseline == null ? null : Numbers.round(baseEst, 2),
                gone.items().isEmpty() ? null : new Cancelled(Numbers.round(goneEst, 2), gone.functions()));
    }

    /**
     * The remaining hours at the end of {@code day} (before {@code today}): each item's by the changelog, moved by the hours
     * logged late or ahead, plus the Original Estimate changes since (never below 0); else what remains now plus the hours logged
     * after that day up to today.
     */
    private static double actualOn(List<Item> items, String day, String today) {
        double sum = 0;
        for (Item i : items) {
            sum += remainOn(i, day, today).hours();
        }
        return sum;
    }

    /** Where an item's actual remaining of a day comes from. */
    public enum RemainSource {
        /** today: Jira's remaining estimate now */
        JIRA("jira"),
        /**
         * the Remaining Estimate at the end of that day by Jira's changelog, less the hours done by then but entered later, plus
         * those entered by then for a later day, plus the Original Estimate changes approved since
         */
        CHANGELOG("changelog"),
        /** no changelog: what remains now plus the hours logged after that day up to today */
        WORKLOGS("worklogs");

        private final String value;

        RemainSource(String value) {
            this.value = value;
        }

        @Override
        public String toString() {
            return value;
        }
    }

    private record Remain(double hours, RemainSource source) {
    }

    /** The Remaining Estimate at the end of {@code day}: the last change up to it, else what the first change started from. */
    private static double remainingAt(List<RemainingChange> changes, String day) {
        Double at = changes.getFirst().from();
        for (RemainingChange c : changes) {
            if (c.date().compareTo(day) <= 0) {
                at = c.to();
            }
        }
        return at == null ? 0 : at;
    }

    /** The Original Estimate changes approved after {@code day}: they count from the first day (docs/rules.md). */
    private static double changesAfter(Item i, String day) {
        return i.estimateChanges().entrySet().stream().filter(c -> c.getKey().compareTo(day) > 0).mapToDouble(Map.Entry::getValue).sum();
    }

    /**
     * The hours the changelog of {@code day} misses: logged for that day or before but entered after it (a log entered late),
     * less those entered by then for a later day. A log whose entry day is unknown counts on the changelog's day.
     */
    private static double enteredOff(Item i, String day) {
        double sum = 0;
        for (Worklog w : i.worklogs()) {
            if (w.entered() == null) {
                continue;
            }
            boolean done = w.date().compareTo(day) <= 0;
            boolean entered = w.entered().compareTo(day) <= 0;
            if (done && !entered) {
                sum += w.hours();
            } else if (!done && entered) {
                sum -= w.hours();
            }
        }
        return sum;
    }

    /** An item's remaining hours at the end of {@code day}, today or before, as {@link #actualOn} counts them. */
    private static Remain remainOn(Item i, String day, String today) {
        if (day.equals(today)) {
            return new Remain(i.remainingH(), RemainSource.JIRA);
        }
        if (!i.remainingChanges().isEmpty()) {
            return new Remain(Math.max(0, remainingAt(i.remainingChanges(), day) - enteredOff(i, day) + changesAfter(i, day)),
                    RemainSource.CHANGELOG);
        }
        double sum = i.remainingH();
        for (Worklog w : i.worklogs()) {
            if (w.date().compareTo(day) > 0 && w.date().compareTo(today) <= 0) {
                sum += w.hours();
            }
        }
        return new Remain(sum, RemainSource.WORKLOGS);
    }

    /**
     * One item at the end of a day of the chart: the figures its point of that day sums.
     *
     * @param plannedH         planned up to the end of the day
     * @param loggedH          logged up to the end of the day; null after today
     * @param planRemainingH   the estimate less {@code plannedH}
     * @param actualRemainingH null after today
     * @param source           where {@code actualRemainingH} comes from; null after today
     */
    public record ItemOn(String key, double estimateH, double plannedH, @Nullable Double loggedH, double planRemainingH,
                         @Nullable Double actualRemainingH, @Nullable RemainSource source) {
    }

    /** Each item at the end of {@code day}: their sums are the chart's plan and actual of that day (the plan never below 0). */
    public static List<ItemOn> on(List<Item> items, String day, String today) {
        boolean past = day.compareTo(today) <= 0;
        List<ItemOn> out = new ArrayList<>();
        for (Item i : items) {
            double planned = i.planDays().entrySet().stream().filter(e -> e.getKey().compareTo(day) <= 0).mapToDouble(Map.Entry::getValue).sum();
            Double logged = past ? Numbers.round(i.worklogs().stream().filter(w -> w.date().compareTo(day) <= 0).mapToDouble(Worklog::hours).sum(), 2) : null;
            Remain r = past ? remainOn(i, day, today) : null;
            out.add(new ItemOn(i.key(), Numbers.round(i.estimateH(), 2), Numbers.round(planned, 2), logged, Numbers.round(i.estimateH() - planned, 2),
                    r == null ? null : Numbers.round(r.hours(), 2), r == null ? null : r.source()));
        }
        return out;
    }
}
