package tracker.domain;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;

import org.jspecify.annotations.Nullable;

/** Timesheet: hours logged per member and day, compared with planned hours and the member's allocation. */
public final class Timesheet {
    private Timesheet() {
    }

    /**
     * @param targetH the working hours of the day (Settings › Standard working hours), scaled by the member's capacity
     * @param state   weekend | off | future | empty | ok | over | under
     */
    public record TimesheetCell(String date, double loggedH, double plannedH, double targetH, String state, @Nullable String offReason) {
    }

    /** @param targetH working hours of past days (today and future excluded) */
    public record TimesheetRow(String memberId, List<TimesheetCell> cells, double loggedH, double targetH, int overDays,
                               int underDays) {
    }

    /**
     * Over: logged above the working hours of the day by more than the tolerance. Under: any hour short of them, on a day
     * before today. Every anken logged in the view counts.
     */
    private static TimesheetCell cell(String m, String d, Map<String, Double> loggedByEpic, double planned, WorkCalendar cal,
                                      String today, double hoursPerDay, double toleranceH) {
        String reason = cal.off(d, m);
        double logged = loggedByEpic.values().stream().mapToDouble(Double::doubleValue).sum();
        String offReason = reason == null || reason.equals(WorkCalendar.WEEKEND) ? null : reason;
        if (Text.hasText(reason)) {
            return cellOf(d, logged, planned, 0, reason.equals(WorkCalendar.WEEKEND) ? "weekend" : "off", offReason);
        }
        if (d.compareTo(today) > 0) {
            return cellOf(d, logged, planned, 0, "future", offReason);
        }
        double target = hoursPerDay * cal.capacityFactor(m, d);
        String state;
        if (target == 0 && logged == 0) {
            state = "empty";
        } else if (logged > target + toleranceH) {
            state = "over";
        } else if (logged < target && d.compareTo(today) < 0) {
            state = "under";
        } else {
            state = "ok";
        }
        return cellOf(d, logged, planned, target, state, offReason);
    }

    private static TimesheetCell cellOf(String d, double logged, double planned, double target, String state, @Nullable String offReason) {
        return new TimesheetCell(d, Numbers.round(logged, 2), Numbers.round(planned, 2), Numbers.round(target, 2), state, offReason);
    }

    /**
     * @param loggedByKeyAndEpic hours by {@link #logKey}, then by epic
     * @param hoursPerDay        the standard working hours of a day
     */
    public static List<TimesheetRow> timesheet(List<String> memberIds, List<String> days,
                                               Map<String, Map<String, Double>> loggedByKeyAndEpic, Capacity.Plan plan,
                                               WorkCalendar cal, String today, double hoursPerDay, double toleranceH) {
        List<TimesheetRow> rows = new ArrayList<>();
        for (String mid : memberIds) {
            List<TimesheetCell> cells = new ArrayList<>();
            for (String d : days) {
                Capacity.DayPlan planned = plan.day(mid, d);
                cells.add(cell(mid, d, loggedByKeyAndEpic.getOrDefault(logKey(mid, d), Map.of()), planned != null ? planned.total : 0,
                        cal, today, hoursPerDay, toleranceH));
            }
            double target = cells.stream().filter(c -> c.date().compareTo(today) < 0).mapToDouble(TimesheetCell::targetH).sum();
            rows.add(new TimesheetRow(mid, cells, Numbers.round(cells.stream().mapToDouble(TimesheetCell::loggedH).sum(), 2),
                    Numbers.round(target, 2), (int) cells.stream().filter(c -> c.state().equals("over")).count(),
                    (int) cells.stream().filter(c -> c.state().equals("under")).count()));
        }
        return rows;
    }

    public static String logKey(String memberId, String date) {
        return memberId + "\u0000" + date;
    }

    public record DayEntry(String key, double loggedH, double plannedH, List<String> notes) {
    }

    public record DayDetail(String memberId, String date, double loggedH, double plannedH, List<DayEntry> entries) {
    }

    /** Worklogs of one member on one day grouped by issue, plus issues planned that day but not logged. */
    public static DayDetail dayDetail(Map<String, List<Worklog>> logsByKey, Capacity.Plan plan, String memberId, String date) {
        Capacity.DayPlan dp = plan.day(memberId, date);
        Map<String, Double> planned = dp != null ? dp.byKey : Map.of();
        List<DayEntry> entries = new ArrayList<>();
        logsByKey.forEach((key, logs) -> {
            List<String> notes = new ArrayList<>(new LinkedHashSet<>(logs.stream().map(Worklog::note).filter(Text::hasText).toList()));
            entries.add(new DayEntry(key, Numbers.round(logs.stream().mapToDouble(Worklog::hours).sum(), 2),
                    Numbers.round(planned.getOrDefault(key, 0.0), 2), notes));
        });
        planned.forEach((k, h) -> {
            if (!logsByKey.containsKey(k)) {
                entries.add(new DayEntry(k, 0, Numbers.round(h, 2), List.of()));
            }
        });
        return new DayDetail(memberId, date, Numbers.round(entries.stream().mapToDouble(DayEntry::loggedH).sum(), 2),
                Numbers.round(dp != null ? dp.total : 0, 2), entries);
    }
}
