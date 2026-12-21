package tracker.application;

import static org.assertj.core.api.Assertions.assertThat;
import static tracker.application.TestingServiceTest.EPIC;
import static tracker.application.TestingServiceTest.PIM;
import static tracker.application.TestingServiceTest.SCOPE;

import java.util.List;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.annotation.DirtiesContext;

import tracker.application.ports.EstimationRepository;
import tracker.application.ports.IssueRepository;
import tracker.application.service.AnkenService;
import tracker.application.service.DetailPlanService;
import tracker.application.service.TestingService;
import tracker.domain.Flags;
import tracker.domain.Status;

@SpringBootTest(properties = "spring.datasource.url=jdbc:sqlite:target/test-db/${random.uuid}.db?foreign_keys=on")
@ActiveProfiles("demo")
@DirtiesContext
class DemoTestingTest {
    @Autowired JdbcClient jdbc;
    @Autowired AnkenService ankens;
    @Autowired TestingService testing;
    @Autowired ApplicationRunner demoTestCases;
    @Autowired EstimationRepository estimation;
    @Autowired DetailPlanService details;
    @Autowired IssueRepository issues;

    @Test
    void demoItaIsCompleteAndOnTime() {
        var phase = ankens.overview(SCOPE).getFirst().phases().stream().filter(p -> p.name().equals("ITA")).findFirst().orElseThrow();
        assertThat(phase.pct()).isEqualTo(100);
        assertThat(phase.spentH()).isEqualTo(72);
        assertThat(phase.remainingH()).isZero();
        assertThat(phase.schedule().lateStart()).isZero();
        assertThat(phase.schedule().lateFinish()).isZero();
        assertThat(phase.schedule().overdue()).isZero();
        var task = testing.tasks(SCOPE, EPIC).stream().filter(t -> t.name().equals("ITA Execute")).findFirst().orElseThrow();
        assertThat(issues.findByEpics(List.of(EPIC))).filteredOn(i -> task.key().equals(i.parentKey()))
                .hasSize(3).allSatisfy(i -> {
                    assertThat(i.status()).isEqualTo(Status.CLOSED);
                    assertThat(i.loggedH()).isEqualTo(24);
                    assertThat(i.remainingH()).isZero();
                    assertThat(i.worklogs()).hasSize(6).allMatch(log -> log.hours() == 4 && i.assigneeId().equals(log.memberId()));
                    assertThat(Flags.actualSpan(i)).containsExactly("2026-09-03", "2026-09-10");
                });
    }

    @DirtiesContext(methodMode = DirtiesContext.MethodMode.AFTER_METHOD)
    @Test
    void repairsAnEarlierDemoSeedWithoutRepeatingWorklogs() throws Exception {
        var task = testing.tasks(SCOPE, EPIC).stream().filter(t -> t.name().equals("ITA Execute")).findFirst().orElseThrow();
        // Simulate the old local snapshot, which recorded the Execute seed without any time.
        jdbc.sql("DELETE FROM seeds WHERE name='demo_testing_execute_worklogs'").update();
        jdbc.sql("DELETE FROM worklogs WHERE issue_key IN (SELECT key FROM issues WHERE parent_key=?)").param(task.key()).update();
        jdbc.sql("UPDATE issues SET remaining_h=24 WHERE parent_key=?").param(task.key()).update();
        demoTestCases.run(null);
        demoTestCases.run(null);
        assertThat(issues.findByEpics(List.of(EPIC))).filteredOn(i -> task.key().equals(i.parentKey()))
                .hasSize(3).allSatisfy(i -> {
                    assertThat(i.loggedH()).isEqualTo(24);
                    assertThat(i.remainingH()).isZero();
                    assertThat(i.worklogs()).hasSize(6);
                });
    }

    @Test
    void sampleFilesCanAutoLinkWithoutDuplicatingSubtasksOnRestart() throws Exception {
        var source = testing.load(SCOPE, EPIC);
        var uploaded = testing.upload(SCOPE, EPIC, List.of(), PIM);
        var task = testing.tasks(SCOPE, EPIC).stream().filter(t -> t.name().equals("ITA Execute")).findFirst().orElseThrow();
        assertThat(task.functions()).hasSize(3);
        var ids = uploaded.files().stream().filter(f -> f.id() != null).map(TestingService.FileRow::id).toList();
        testing.setPhase(SCOPE, EPIC, ids, "ITA");
        testing.setTask(SCOPE, EPIC, ids, task.key());
        assertThat(testing.autoLink(SCOPE, EPIC, List.of()).results()).hasSize(3).allMatch(r -> r.outcome().equals("linked"));
        assertThat(testing.burndown(SCOPE, EPIC, null, "ITA").chart().total()).isPositive();
        assertThat(testing.functions(SCOPE, EPIC)).extracting(TestingService.FunctionOption::createPlanEstimateH)
                .containsExactly(24.0, 24.0, 24.0);
        assertThat(details.view(SCOPE, EPIC).lines()).filteredOn(l -> l.subphase().equals(task.name()) && "create".equals(l.step()))
                .hasSize(3).allSatisfy(l -> {
                    assertThat(l.planH()).isEqualTo(24.0);
                    assertThat(l.cells()).hasSize(6).allMatch(cell -> cell.hours() == 4.0);
                });
        assertThat(estimation.findByEpic(EPIC)).filteredOn(r -> task.key().equals(r.taskKey()))
                .hasSize(3).allMatch(r -> r.pushed());
        assertThat(issues.findByEpics(List.of(EPIC))).filteredOn(i -> task.key().equals(i.parentKey()))
                .hasSize(3).allMatch(i -> i.status() == Status.CLOSED || i.plannedEnd().compareTo("2026-10-07") >= 0);
        var count = issues.findByEpics(List.of(EPIC)).size();
        demoTestCases.run(null);
        assertThat(issues.findByEpics(List.of(EPIC))).hasSize(count);
        assertThat(testing.functions(SCOPE, EPIC)).hasSize(3);
    }
}
