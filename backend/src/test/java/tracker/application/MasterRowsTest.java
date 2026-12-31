package tracker.application;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Arrays;
import java.util.List;
import java.util.Map;

import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.Test;

import tracker.application.service.DetailPlanService.DayHours;
import tracker.application.service.DetailPlanService.MatrixLine;
import tracker.application.service.MasterRows;
import tracker.domain.ScheduleVersion.PhaseRow;
import tracker.domain.StepWeights;

/** The Master schedule's phase rows, made from the Detail plan's lines. */
class MasterRowsTest {
    private static final StepWeights W = StepWeights.defaults();

    /** A line of {@code phase}; {@code days} alternate day and hours. */
    private static MatrixLine line(String phase, @Nullable String step, boolean removed, Object... days) {
        List<DayHours> cells = new java.util.ArrayList<>();
        for (int i = 0; i < days.length; i += 2) {
            cells.add(new DayHours((String) days[i], ((Number) days[i + 1]).doubleValue(), true));
        }
        double h = cells.stream().mapToDouble(DayHours::hours).sum();
        return new MatrixLine("1:" + step, 1L, null, phase, "Login", step, "s", "an", null, h, 0, h, 0, null, null, cells, List.of(),
                false, false, false, removed, false, h, h, 0, "", "ba", null, null, null, false, null, List.of());
    }

    private static List<PhaseRow> rows(List<String> order, Map<String, List<String>> members, MatrixLine... lines) {
        return MasterRows.of(Arrays.asList(lines), order, members, W);
    }

    @Test
    void startAndEndAreTheFirstAndLastPlannedDay() {
        PhaseRow r = rows(List.of("ITA"), Map.of(),
                line("ITA", "create", false, "2026-10-05", 4, "2026-10-06", 4),
                line("ITA", "balr", false, "2026-10-08", 2)).getFirst();
        assertThat(r.start()).isEqualTo("2026-10-05");
        assertThat(r.end()).isEqualTo("2026-10-08");
        assertThat(r.baEffortH()).isEqualTo(8.0);
        assertThat(r.balEffortH()).isEqualTo(2.0);
    }

    @Test
    void effortIsSplitByTheStepWeights() {
        // Fix comment BAL is shared 70 / 30 between BA and BAL by default
        PhaseRow r = rows(List.of("ITA"), Map.of(), line("ITA", "fixb", false, "2026-10-05", 10)).getFirst();
        assertThat(r.baEffortH()).isEqualTo(7.0);
        assertThat(r.balEffortH()).isEqualTo(3.0);
    }

    @Test
    void aTicketCountsForTheBa() {
        PhaseRow r = rows(List.of("ITA"), Map.of(), line("ITA", null, false, "2026-10-05", 3)).getFirst();
        assertThat(r.baEffortH()).isEqualTo(3.0);
        assertThat(r.balEffortH()).isEqualTo(0.0);
    }

    @Test
    void jmReviewCountsInNeitherEffortButSetsTheEnd() {
        PhaseRow r = rows(List.of("ITA"), Map.of(),
                line("ITA", "create", false, "2026-10-05", 4),
                line("ITA", "jmr", false, "2026-10-09", 3)).getFirst();
        assertThat(r.baEffortH()).isEqualTo(4.0);
        assertThat(r.balEffortH()).isEqualTo(0.0);
        assertThat(r.end()).isEqualTo("2026-10-09");
    }

    @Test
    void aRemovedStepDoesNotCount() {
        PhaseRow r = rows(List.of("ITA"), Map.of(), line("ITA", "create", true, "2026-10-05", 4)).getFirst();
        assertThat(r.start()).isNull();
        assertThat(r.end()).isNull();
        assertThat(r.baEffortH()).isEqualTo(0.0);
    }

    @Test
    void aDayWithoutHoursIsNotPlanned() {
        PhaseRow r = rows(List.of("ITA"), Map.of(), line("ITA", "create", false, "2026-10-02", 0, "2026-10-05", 4)).getFirst();
        assertThat(r.start()).isEqualTo("2026-10-05");
    }

    @Test
    void aPhaseWithoutPlanHasNoDates() {
        List<PhaseRow> out = rows(List.of("ITA"), Map.of());
        assertThat(out).hasSize(1);
        assertThat(out.getFirst().start()).isNull();
        assertThat(out.getFirst().end()).isNull();
        assertThat(out.getFirst().baEffortH()).isEqualTo(0.0);
        assertThat(out.getFirst().balEffortH()).isEqualTo(0.0);
    }

    @Test
    void phasesFollowTheOrderAndCarryTheirMembers() {
        List<PhaseRow> out = rows(List.of("UT", "ITA"), Map.of("ITA", List.of("an")),
                line("ITA", "create", false, "2026-10-05", 4),
                line("UT", "create", false, "2026-10-12", 4),
                line("OTHER", "create", false, "2026-10-01", 4));
        assertThat(out).extracting(PhaseRow::phase).containsExactly("UT", "ITA");
        assertThat(out.get(1).memberIds()).containsExactly("an");
        assertThat(out.getFirst().memberIds()).isEmpty();
    }
}
