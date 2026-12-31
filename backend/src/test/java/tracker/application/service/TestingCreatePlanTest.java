package tracker.application.service;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;

import tracker.application.ports.TestingRepository.TestFile;
import tracker.application.service.DetailPlanService.MatrixLine;

class TestingCreatePlanTest {
    static MatrixLine line(String step, double h) {
        return new MatrixLine("1:" + step, 1L, null, "ITA", "Login", step, "s", "an", null, h, 0, h, 0, null, null, List.of(), List.of(),
                false, false, false, false, false, h, h, 0, "", "ba", null, null, null, false, null, List.of());
    }

    static final TestFile FILE = new TestFile(1, "PAY-1100", "Login.xlsx", "ITA", "PAY-9101", "ITA Execute", "Login", 1, "", "");

    @Test
    void onlyTheDetailPlanCreateLinesPlanTheFile() {
        var lines = Map.of(List.of("PAY-9101", "Login"), List.of(line("create", 16), line("review", 2)));
        assertThat(TestingService.createLines(lines, FILE)).extracting(MatrixLine::planEstimateH).containsExactly(16.0);
    }

    @Test
    void aFunctionOnTheDetailPlanWithoutACreateLineHasNoCreateLinesSoItsJiraCreateSubTaskPlansIt() {
        var lines = Map.of(List.of("PAY-9101", "Login"), List.of(line("review", 2)));
        assertThat(TestingService.createLines(lines, FILE)).isEmpty();
    }
}
