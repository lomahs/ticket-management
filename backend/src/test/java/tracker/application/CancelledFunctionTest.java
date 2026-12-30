package tracker.application;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.annotation.DirtiesContext;

import tracker.DemoTest;
import tracker.adapters.fake.Dataset;
import tracker.application.ports.DailySnapshotRepository;
import tracker.application.service.AnkenService;
import tracker.application.service.DailyService;
import tracker.application.service.DetailPlanService;
import tracker.application.service.EffortService;
import tracker.application.service.JiraSettingsService;
import tracker.application.service.MasterScheduleService;
import tracker.domain.AnkenScope;
import tracker.domain.Burndown;
import tracker.domain.Issue;
import tracker.domain.Steps;
import tracker.domain.TaskTemplate;
import tracker.domain.WorkStructure;

/** A function closed with nothing logged is cancelled: every figure is what it would be without it, and the burndown says so. */
@DemoTest
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_EACH_TEST_METHOD)
class CancelledFunctionTest {
    static final AnkenScope ALL = new AnkenScope(Set.copyOf(Dataset.TRACKED_EPICS));
    static final String EPIC = "PAY-1100";
    static final String NAME = "Partial refund";

    @Autowired
    JdbcClient jdbc;
    @Autowired
    TrackerContextLoader contexts;
    @Autowired
    AnkenService anken;
    @Autowired
    DailyService daily;
    @Autowired
    EffortService effort;
    @Autowired
    DetailPlanService detail;
    @Autowired
    MasterScheduleService master;
    @Autowired
    JiraSettingsService jiraSettings;
    @Autowired
    DailySnapshotRepository snapshots;

    /** The function's five sub-tasks as the demo has them. */
    List<Issue> steps;
    /** Their hours in a burndown: JM Review aside. */
    double estimate;

    @BeforeEach
    void steps() {
        steps = contexts.load(ALL).functions.stream().filter(f -> f.epicKey().equals(EPIC) && f.name().equals(NAME)).findFirst().orElseThrow().issues();
        estimate = steps.stream().filter(i -> !Steps.isJmReview(i)).mapToDouble(Issue::estimateH).sum();
    }

    /** Closes {@code keys} on 06/10 with nothing logged, as a sync would leave them. */
    private void close(List<Issue> issues) {
        for (Issue i : issues) {
            jdbc.sql("DELETE FROM worklogs WHERE issue_key = ?").param(i.key()).update();
            jdbc.sql("UPDATE issues SET status = 'C', remaining_h = 0 WHERE \"key\" = ?").param(i.key()).update();
            jdbc.sql("INSERT INTO issue_events (issue_key, at, field, from_value, to_value) VALUES (?, '2026-10-06', 'status', 'N', 'C')")
                    .param(i.key()).update();
        }
    }

    private AnkenService.FunctionRow row() {
        return anken.matrix(ALL, EPIC, null, null, null).functions().stream().filter(r -> r.name().equals(NAME)).findFirst().orElseThrow();
    }

    @Test
    void theMatrixShowsItAsCancelAndLeavesItOutOfItsFigures() {
        AnkenService.MatrixStats before = anken.matrix(ALL, EPIC, null, null, null).stats();
        assertThat(before.functionsCancelled()).isZero();
        close(steps);
        AnkenService.MatrixStats after = anken.matrix(ALL, EPIC, null, null, null).stats();
        assertThat(List.of(row().state(), row().group())).containsExactly("cancel", "C");
        assertThat(List.of(after.functionsCancelled(), after.functionsTotal(), after.functionsDone()))
                .containsExactly(1, before.functionsTotal() - 1, before.functionsDone());
        assertThat(after.estimateH()).isEqualTo(before.estimateH() - estimate);
    }

    @Test
    void itIsCancelledOnlyOnceEveryStepIsClosed() {
        close(steps.subList(0, 4));
        assertThat(row().state()).isNotEqualTo("cancel");
        close(steps.subList(4, 5));
        assertThat(row().state()).isEqualTo("cancel");
    }

    @Test
    void aFunctionOfAQnaOrBugTaskIsNeverCancelled() {
        close(steps);
        JiraSettingsService.StructureView st = jiraSettings.structure(EPIC);
        for (String type : TaskTemplate.TYPES) {
            jiraSettings.saveStructure(EPIC, new WorkStructure(st.phases(), st.tasks().stream().map(t -> t.phase().equals("Implement_Coding")
                    ? new TaskTemplate(t.match(), t.phase(), t.prefix(), t.workflow(), type) : t).toList(), st.daily()));
            boolean never = type.equals(TaskTemplate.QNA) || type.equals(TaskTemplate.BUG);
            assertThat(row().state()).as("type " + type).isEqualTo(never ? "done" : "cancel");
        }
    }

    @Test
    void theBurndownLeavesItsHoursOutAndSaysWhatWasCancelled() {
        EffortService.BurndownView before = effort.burndown(ALL, EPIC, null, null, null);
        assertThat(before.burndown().cancelled()).isNull();
        close(steps);
        EffortService.BurndownView after = effort.burndown(ALL, EPIC, null, null, null);
        Burndown.BurndownChart b = after.burndown();
        assertThat(b.estimateH()).isEqualTo(before.burndown().estimateH() - estimate);
        assertThat(after.subtasks()).isEqualTo(before.subtasks() - 4);
        assertThat(b.cancelled()).isNotNull();
        assertThat(b.cancelled().estimateH()).isEqualTo(estimate);
        assertThat(b.cancelled().functions()).containsExactly(new Burndown.CancelledFunction(steps.getFirst().key(), "Payment flow revision", NAME,
                "2026-10-06", estimate));
        // the line before the cancel is the plan as it was
        assertThat(b.days()).extracting(Burndown.BurndownDay::beforeCancelH)
                .containsExactlyElementsOf(before.burndown().days().stream().map(d -> (Double) d.planRemainingH()).toList());
        // the tickets under the chart still add up to its point
        EffortService.BurndownDayView day = effort.burndownDay(ALL, EPIC, null, null, null, after.today());
        assertThat(day.rows()).extracting(EffortService.BurndownTicket::key).doesNotContainAnyElementsOf(steps.stream().map(Issue::key).toList());
        assertThat(day.rows().stream().mapToDouble(EffortService.BurndownTicket::planRemainingH).sum())
                .isCloseTo(b.planRemainingH(), org.assertj.core.data.Offset.offset(0.05));
    }

    @Test
    void theOverviewAndTheAnalysisLeaveItOut() {
        AnkenService.AnkenCard before = card();
        double phase = phaseEstimate();
        close(steps);
        AnkenService.AnkenCard after = card();
        assertThat(after.estimateH()).isEqualTo(before.estimateH() - estimate);
        assertThat(after.phases().get(1).total()).isEqualTo(before.phases().get(1).total() - 5);
        assertThat(anken.detail(ALL, EPIC).tasks().stream().mapToInt(AnkenService.PhaseTask::total).sum())
                .isEqualTo(after.phases().stream().mapToInt(tracker.domain.Overview.PhaseRollup::total).sum());
        assertThat(phaseEstimate()).isLessThan(phase);
    }

    private AnkenService.AnkenCard card() {
        return anken.detail(ALL, EPIC).card();
    }

    private double phaseEstimate() {
        return effort.analysis(ALL, EPIC).byPhase().stream().mapToDouble(tracker.domain.Analysis.EffortBar::estimateH).sum();
    }

    @Test
    void theDailyOverviewMarksItAndCountsTheRest() {
        DailyService.DailyContent before = daily.view(ALL, EPIC, null).content();
        close(steps);
        DailyService.DailyContent after = daily.view(ALL, EPIC, null).content();
        DailyService.DailySubPhase task = coding(after).subPhases().getFirst();
        assertThat(task.functions()).filteredOn(DailyService.DailyFunction::cancelled).extracting(DailyService.DailyFunction::name).containsExactly(NAME);
        assertThat(task.total()).isEqualTo(coding(before).subPhases().getFirst().total() - 5);
        assertThat(after.burndowns().getFirst().chart().cancelled().estimateH()).isEqualTo(estimate);
        assertThat(after.burndowns()).filteredOn(b -> "Prepare".equals(b.phase())).allMatch(b -> b.chart().cancelled() == null);
        // a snapshot stored before the Cancel status still loads
        snapshots.save(EPIC, "2026-10-06", "2026-10-06T18:00:00+07:00", "auto", before);
        String payload = jdbc.sql("SELECT payload FROM daily_snapshots WHERE epic_key = ? AND date = '2026-10-06'").param(EPIC).query(String.class).single();
        String old = payload.replace(",\"cancelled\":null", "").replace(",\"cancelled\":false", "").replace(",\"before_cancel_h\":null", "");
        assertThat(old).doesNotContain("cancel");
        jdbc.sql("UPDATE daily_snapshots SET payload = ? WHERE epic_key = ? AND date = '2026-10-06'").params(List.of(old, EPIC)).update();
        assertThat(daily.view(ALL, EPIC, "2026-10-06").content()).isEqualTo(before);
    }

    @Test
    void aTaskWithOnlyCancelledFunctionsIsDone() {
        close(new ArrayList<>(contexts.load(ALL).subtasks().stream().filter(i -> "PAY-1102".equals(i.parentKey())).toList()));
        DailyService.DailyGroup coding = coding(daily.view(ALL, EPIC, null).content());
        assertThat(List.of(coding.state(), coding.subPhases().getFirst().state())).containsExactly("done", "done");
        assertThat(List.of(coding.total(), coding.late())).containsExactly(0, 0);
    }

    private static DailyService.DailyGroup coding(DailyService.DailyContent c) {
        return c.groups().stream().filter(g -> g.name().equals("Implement_Coding")).findFirst().orElseThrow();
    }

    @Test
    void theDetailPlanMarksItsLinesAndTheMasterScheduleLeavesThemOut() {
        double before = effortOf(master.view(ALL, EPIC));
        close(steps);
        assertThat(detail.view(ALL, EPIC).lines()).filteredOn(DetailPlanService.MatrixLine::cancelled).extracting(DetailPlanService.MatrixLine::issueKey)
                .containsExactlyInAnyOrderElementsOf(steps.stream().map(Issue::key).toList());
        assertThat(effortOf(master.view(ALL, EPIC))).isCloseTo(before - estimate, org.assertj.core.data.Offset.offset(0.05));
    }

    private static double effortOf(MasterScheduleService.MasterScheduleView v) {
        return v.phases().stream().mapToDouble(p -> p.baEffortH() + p.balEffortH()).sum();
    }

    @Test
    void theTimesheetPlansNoneOfItsHours() {
        close(steps);
        List<String> keys = steps.stream().map(Issue::key).toList();
        for (String day : contexts.load(ALL).planDays(steps.getFirst()).keySet()) {
            for (String who : List.of("chi", "minh")) {
                assertThat(effort.dayDetail(ALL, who, day).entries()).extracting(EffortService.DayEntryView::key).doesNotContainAnyElementsOf(keys);
            }
        }
    }
}
