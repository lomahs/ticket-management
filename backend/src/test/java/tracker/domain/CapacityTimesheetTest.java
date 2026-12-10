package tracker.domain;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.junit.jupiter.api.Test;

import tracker.domain.Capacity.PlanItem;

class CapacityTimesheetTest {
    static final WorkCalendar CAL = SchedulingTest.CAL;
    static final List<PlanItem> ITEMS = List.of(
            new PlanItem("PAY-1", "an", "2026-10-05", "2026-10-09", 10),   // 5 working days → 2h/day
            new PlanItem("PAY-2", "chi", "2026-10-08", "2026-10-09", 4),   // 09 is Chi's leave → all 4h on 08
            new PlanItem("PAY-3", "chi", "2026-10-09", "2026-10-09", 3));  // only day is off → lands on its start day

    static final Allocations EIGHT_X = new Allocations(List.of(new Allocation("an", "X", "2026-09-01", 8),
            new Allocation("chi", "X", "2026-09-01", 8)));

    @Test
    void capacityUsesAllocation() {
        Allocations alloc = new Allocations(List.of(new Allocation("an", "X", "2026-10-01", 4)));
        List<PlanItem> items = List.of(new PlanItem("PAY-1", "an", "2026-10-19", "2026-10-23", 20));
        Capacity.WeekLoad w = Capacity.weeklyCapacity(items, CAL, List.of("an"), "2026-10-19", alloc, Set.of("X"), 100, 1).get("an").get(0);
        assertThat(w.availableH()).isEqualTo(20); // Mon-Fri at 4h
        assertThat(w.pct()).isEqualTo(100);
        assertThat(w.level()).isEqualTo("near");
        assertThat(Capacity.weeklyCapacity(items, CAL, List.of("an"), "2026-10-19", alloc, Set.of("X"), 90, 1).get("an").get(0).level())
                .isEqualTo("over");
    }

    @Test
    void capacityWithoutAllocationIsNotOver() {
        List<PlanItem> items = List.of(new PlanItem("PAY-1", "an", "2026-10-05", "2026-10-09", 20));
        Capacity.WeekLoad w = Capacity.weeklyCapacity(items, CAL, List.of("an"), "2026-10-05", new Allocations(List.of()), Set.of("X"), 100, 1)
                .get("an").get(0);
        assertThat(w.pct()).isNull();
        assertThat(w.level()).isEqualTo("no_allocation");
        assertThat(w.plannedH()).isEqualTo(20);
    }

    private static Capacity.WeekLoad week(Allocations alloc, Set<String> scope, double estimate) {
        List<PlanItem> items = estimate == 0 ? List.of() : List.of(new PlanItem("PAY-1", "an", "2026-10-19", "2026-10-23", estimate));
        return Capacity.weeklyCapacity(items, CAL, List.of("an"), "2026-10-19", alloc, scope, 100, 1).get("an").get(0);
    }

    @Test
    void zeroHourAllocationWithLoadIsOver() {
        Allocations off = new Allocations(List.of(new Allocation("an", "X", "2026-10-01", 0)));
        Capacity.WeekLoad loaded = week(off, Set.of("X"), 10);
        assertThat(loaded.pct()).isNull();
        assertThat(loaded.level()).isEqualTo("over");
        assertThat(week(off, Set.of("X"), 0).level()).isEqualTo("idle");
    }

    @Test
    void partlyAllocatedWeekCountsOnlyAllocatedDays() {
        Allocations mid = new Allocations(List.of(new Allocation("an", "X", "2026-10-22", 4)));
        Capacity.WeekLoad w = week(mid, Set.of("X"), 8);
        assertThat(w.availableH()).isEqualTo(8); // Thu and Fri only
        assertThat(w.level()).isNotEqualTo("no_allocation");
    }

    @Test
    void severalScopeAnkenAreSummedAndOthersIgnored() {
        Allocations alloc = new Allocations(List.of(new Allocation("an", "X", "2026-10-01", 3), new Allocation("an", "Y", "2026-10-01", 2),
                new Allocation("an", "Z", "2026-10-01", 8)));
        assertThat(week(alloc, Set.of("X", "Y"), 0).availableH()).isEqualTo(25);
        assertThat(week(alloc, Set.of("Q"), 5).level()).isEqualTo("no_allocation");
    }

    @Test
    void dailyPlanSpreadsEstimateOverWorkingDays() {
        Capacity.Plan p = Capacity.dailyPlan(ITEMS, CAL);
        assertThat(p.day("an", "2026-10-07").total).isEqualTo(2);
        assertThat(p.day("chi", "2026-10-08").byKey).isEqualTo(Map.of("PAY-2", 4.0));
        assertThat(p.day("chi", "2026-10-09").byKey).isEqualTo(Map.of("PAY-3", 3.0));
    }

    @Test
    void weeklyCapacityLevels() {
        List<PlanItem> items = new ArrayList<>(ITEMS);
        items.add(new PlanItem("PAY-4", "an", "2026-10-12", "2026-10-16", 38));
        Map<String, List<Capacity.WeekLoad>> weeks = Capacity.weeklyCapacity(items, CAL, List.of("an", "chi"), "2026-10-05", EIGHT_X, Set.of("X"), 100, 5);
        List<Capacity.WeekLoad> an = weeks.get("an");
        assertThat(an.get(0).plannedH()).isEqualTo(10);
        assertThat(an.get(0).availableH()).isEqualTo(48); // Mon–Fri + extra Saturday 10/10
        assertThat(an.get(0).pct()).isEqualTo(21);
        assertThat(an.get(0).level()).isEqualTo("idle");
        assertThat(an.get(1).pct()).isEqualTo(95);
        assertThat(an.get(1).level()).isEqualTo("near");
        assertThat(weeks.get("chi").get(0).availableH()).isEqualTo(40); // leave on Friday
        assertThat(an).hasSize(5);
    }

    @Test
    void itemsBeforeTheWindowAreNotCounted() {
        List<PlanItem> items = List.of(new PlanItem("OLD", "an", "2026-09-30", "2026-10-02", 6));
        Map<String, List<Capacity.WeekLoad>> weeks = Capacity.weeklyCapacity(items, CAL, List.of("an"), "2026-10-05", EIGHT_X, Set.of("X"), 100, 5);
        assertThat(weeks.get("an")).allMatch(w -> w.plannedH() == 0);
    }

    static Map<String, Map<String, Double>> logged(Object... keyDateEpicHours) {
        Map<String, Map<String, Double>> out = new java.util.HashMap<>();
        for (int i = 0; i < keyDateEpicHours.length; i += 4) {
            out.computeIfAbsent(Timesheet.logKey((String) keyDateEpicHours[i], (String) keyDateEpicHours[i + 1]), k -> new java.util.HashMap<>())
                    .merge((String) keyDateEpicHours[i + 2], ((Number) keyDateEpicHours[i + 3]).doubleValue(), Double::sum);
        }
        return out;
    }

    /** Working hours of 8 a day, tolerance 1. */
    static Timesheet.TimesheetCell cellOf(WorkCalendar cal, Map<String, Map<String, Double>> logs, String date, String today) {
        return Timesheet.timesheet(List.of("an"), List.of(date), logs, Capacity.dailyPlan(List.of(), cal), cal, today, 8, 1)
                .get(0).cells().get(0);
    }

    @Test
    void timesheetStatesTotalsAndTolerance() {
        Map<String, Map<String, Double>> logs = logged("an", "2026-10-05", "X", 9.5, "an", "2026-10-06", "X", 9, "an", "2026-10-07", "X", 1);
        List<String> days = List.of("2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08", "2026-10-10", "2026-10-09");
        List<Timesheet.TimesheetRow> rows = Timesheet.timesheet(List.of("an", "chi"), days, logs, Capacity.dailyPlan(ITEMS, CAL), CAL,
                "2026-10-07", 8, 1);
        Map<String, Timesheet.TimesheetCell> an = byDate(rows.get(0));
        assertThat(an.get("2026-10-05").state()).isEqualTo("over");
        assertThat(an.get("2026-10-06").state()).isEqualTo("ok");
        assertThat(an.get("2026-10-07").state()).isEqualTo("ok");
        assertThat(an.get("2026-10-08").state()).isEqualTo("future");
        assertThat(rows.get(0).loggedH()).isEqualTo(19.5);
        assertThat(rows.get(0).targetH()).isEqualTo(16);
        assertThat(rows.get(0).overDays()).isEqualTo(1);
        assertThat(rows.get(0).underDays()).isEqualTo(0);
        Map<String, Timesheet.TimesheetCell> chi = byDate(rows.get(1));
        assertThat(chi.get("2026-10-05").state()).isEqualTo("under");
        assertThat(chi.get("2026-10-09").state()).isEqualTo("off");
        assertThat(chi.get("2026-10-09").offReason()).isEqualTo("Chi · All day");
    }

    @Test
    void theTargetIsTheWorkingHoursOfTheDay() {
        assertThat(cellOf(CAL, Map.of(), "2026-10-06", "2026-10-07").targetH()).isEqualTo(8);
    }

    @Test
    void everyAnkenLoggedCounts() {
        Map<String, Map<String, Double>> logs = logged("an", "2026-10-06", "X", 5, "an", "2026-10-06", "Y", 3);
        var c = cellOf(CAL, logs, "2026-10-06", "2026-10-07");
        assertThat(c.loggedH()).isEqualTo(8);
        assertThat(c.state()).isEqualTo("ok");
    }

    @Test
    void overNeedsMoreThanTheTolerance() {
        assertThat(cellOf(CAL, logged("an", "2026-10-06", "X", 9), "2026-10-06", "2026-10-07").state()).isEqualTo("ok");
        assertThat(cellOf(CAL, logged("an", "2026-10-06", "X", 9.25), "2026-10-06", "2026-10-07").state()).isEqualTo("over");
    }

    @Test
    void underIsAnyHourShortWithoutTolerance() {
        assertThat(cellOf(CAL, logged("an", "2026-10-06", "X", 7.75), "2026-10-06", "2026-10-07").state()).isEqualTo("under");
        assertThat(cellOf(CAL, logged("an", "2026-10-06", "X", 8), "2026-10-06", "2026-10-07").state()).isEqualTo("ok");
    }

    @Test
    void leaveScalesTheTarget() {
        WorkCalendar cal = new WorkCalendar(List.of(1, 2, 3, 4, 5), Map.of(), CalendarTest.HOLIDAYS, SchedulingTest.M,
                List.of(new Leave(1, "an", "2026-10-06", LeaveType.HALF, ""), new Leave(2, "an", "2026-10-08", LeaveType.FULL, "")));
        var half = cellOf(cal, logged("an", "2026-10-06", "X", 4), "2026-10-06", "2026-10-20");
        assertThat(half.targetH()).isEqualTo(4);
        assertThat(half.state()).isEqualTo("ok");
        assertThat(cellOf(cal, Map.of(), "2026-10-08", "2026-10-20").state()).isEqualTo("off");
    }

    @Test
    void underOnlyBeforeToday() {
        Map<String, Map<String, Double>> logs = logged("an", "2026-10-06", "X", 2, "an", "2026-10-07", "X", 2);
        assertThat(cellOf(CAL, logs, "2026-10-07", "2026-10-07").state()).isEqualTo("ok");
        assertThat(cellOf(CAL, logs, "2026-10-06", "2026-10-07").state()).isEqualTo("under");
    }

    private static Map<String, Timesheet.TimesheetCell> byDate(Timesheet.TimesheetRow row) {
        Map<String, Timesheet.TimesheetCell> out = new java.util.HashMap<>();
        row.cells().forEach(c -> out.put(c.date(), c));
        return out;
    }

    @Test
    void dayDetailGroupsByIssueAndAddsPlannedIssues() {
        List<Worklog> logs = List.of(new Worklog("2026-10-07", "an", 1, "spec"), new Worklog("2026-10-07", "an", 0.5, "fix"));
        Timesheet.DayDetail d = Timesheet.dayDetail(Map.of("PAY-1", logs), Capacity.dailyPlan(ITEMS, CAL), "an", "2026-10-07");
        assertThat(d.loggedH()).isEqualTo(1.5);
        assertThat(d.plannedH()).isEqualTo(2);
        assertThat(d.entries()).containsExactly(new Timesheet.DayEntry("PAY-1", 1.5, 2, List.of("spec", "fix")));
    }
}
