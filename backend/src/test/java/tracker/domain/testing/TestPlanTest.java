package tracker.domain.testing;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;

import tracker.domain.testing.TestPlan.Burndown;
import tracker.domain.testing.TestPlan.FunctionTests;
import tracker.domain.testing.TestPlan.Point;

class TestPlanTest {
    static final Map<String, Double> THREE_DAYS = Map.of("2026-10-05", 8.0, "2026-10-06", 8.0, "2026-10-07", 8.0);

    @Test
    void specExample() {
        var perDay = TestPlan.casesPerDay(120, 24, THREE_DAYS);
        assertThat(perDay).containsExactlyInAnyOrderEntriesOf(Map.of("2026-10-05", 40.0, "2026-10-06", 40.0, "2026-10-07", 40.0));
        Burndown b = TestPlan.burndown(List.of(new FunctionTests("ITA Execute", "Login", 1, 120, perDay, Map.of("2026-10-05", 30), 0)),
                "2026-10-05", d -> true);
        assertThat(b.total()).isEqualTo(120);
        assertThat(b.days()).extracting(Point::date).containsExactly("2026-10-04", "2026-10-05", "2026-10-06", "2026-10-07");
        assertThat(b.days()).extracting(Point::planRemaining).containsExactly(120.0, 80.0, 40.0, 0.0);
        assertThat(b.days().get(0).actualRemaining()).isEqualTo(120.0);
        assertThat(b.days().get(1).actualRemaining()).isEqualTo(90.0);
        assertThat(b.days().get(2).actualRemaining()).isNull();
        assertThat(b.withoutPlan()).isEmpty();
    }

    @Test
    void rateUsesPlanEstimationEvenWhenDaysDoNotAddUp() {
        var perDay = TestPlan.casesPerDay(120, 24, Map.of("2026-10-05", 8.0, "2026-10-06", 8.0));
        Burndown b = TestPlan.burndown(List.of(new FunctionTests("ITA Execute", "Login", 1, 120, perDay, Map.of(), 0)),
                "2026-10-01", d -> true);
        assertThat(b.days()).extracting(Point::planRemaining).containsExactly(120.0, 80.0, 40.0);
        assertThat(b.days()).extracting(Point::actualRemaining).containsOnlyNulls();
    }

    @Test
    void planReachesZeroWhenDaysSplitUnevenly() {
        var perDay = TestPlan.casesPerDay(100, 30, Map.of("2026-10-05", 10.0, "2026-10-06", 10.0, "2026-10-07", 10.0));
        Burndown b = TestPlan.burndown(List.of(new FunctionTests("ITA Execute", "Login", 1, 100, perDay, Map.of(), 0)),
                "2026-10-01", d -> true);
        assertThat(b.days()).extracting(Point::planRemaining).containsExactly(100.0, 66.67, 33.33, 0.0);
    }

    @Test
    void aFunctionWithoutCreateHoursHasNoPlan() {
        assertThat(TestPlan.casesPerDay(120, 0, THREE_DAYS)).isEmpty();
        Burndown b = TestPlan.burndown(List.of(new FunctionTests("ITA Execute", "Login", 1, 120, Map.of(), Map.of("2026-10-05", 3), 0)),
                "2026-10-05", d -> true);
        assertThat(b.withoutPlan()).containsExactly("ITA Execute › Login");
        assertThat(b.total()).isZero();
        assertThat(b.days()).isEmpty();
    }

    @Test
    void functionsAddUpAndWorkAfterTodayAndUndatedCountOnToday() {
        var login = new FunctionTests("ITA Execute", "Login", 1, 10, Map.of("2026-10-05", 5.0, "2026-10-06", 5.0),
                Map.of("2026-10-05", 2, "2026-10-09", 1), 1);
        var pay = new FunctionTests("ITA Execute", "Pay", 2, 6, Map.of("2026-10-06", 6.0), Map.of(), 0);
        Burndown b = TestPlan.burndown(List.of(login, pay), "2026-10-05", d -> !d.equals("2026-10-06"));
        assertThat(b.total()).isEqualTo(16);
        assertThat(b.days()).extracting(Point::planRemaining).containsExactly(16.0, 11.0, 0.0);
        assertThat(b.days()).extracting(Point::actualRemaining).containsExactly(15.0, 12.0, null);
        assertThat(b.days()).extracting(Point::off).containsExactly(false, false, true);
    }

    @Test
    void planRemainingNeverGoesBelowZero() {
        var perDay = TestPlan.casesPerDay(10, 8, Map.of("2026-10-05", 8.0, "2026-10-06", 8.0));
        Burndown b = TestPlan.burndown(List.of(new FunctionTests("T", "F", 1, 10, perDay, Map.of(), 0)), "2026-10-01", d -> true);
        assertThat(b.days()).extracting(Point::planRemaining).containsExactly(10.0, 0.0, 0.0);
    }
}
