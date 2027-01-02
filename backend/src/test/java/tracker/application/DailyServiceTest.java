package tracker.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.verify;

import java.util.List;
import java.util.Objects;
import java.util.Set;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

import tracker.DemoTest;
import tracker.adapters.fake.Dataset;
import tracker.application.AppError.NotFound;
import tracker.application.ports.DailySnapshotRepository;
import tracker.application.ports.IssueRepository;
import tracker.application.service.DailyService;
import tracker.application.service.JiraSettingsService;
import tracker.application.service.DailyService.DailyContent;
import tracker.application.service.DailyService.DailyGroup;
import tracker.application.service.DailyService.DailySubPhase;
import tracker.application.service.DailyService.DailyTyped;
import tracker.application.service.DailyService.DailyView;
import tracker.application.service.TestingGroupService.ReportGroup;
import tracker.application.service.TestingGroupService.ReportGroupMember;
import tracker.domain.AnkenScope;
import tracker.domain.EventField;
import tracker.domain.Issue;
import tracker.domain.IssueEvent;
import tracker.domain.IssueKind;
import tracker.domain.Status;
import tracker.domain.TaskTemplate;
import tracker.domain.WorkStructure;
import tracker.domain.Worklog;

/** The Daily Overview on the demo data; captures and notes write, so the context is dropped afterwards. */
@DemoTest
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_EACH_TEST_METHOD)
class DailyServiceTest {
    static final AnkenScope ALL = new AnkenScope(Set.copyOf(Dataset.TRACKED_EPICS));

    @Autowired
    DailyService daily;
    @MockitoSpyBean
    TrackerContextLoader context;
    @Autowired
    DailySnapshotRepository snapshots;
    @Autowired
    JiraSettingsService jiraSettings;
    @Autowired
    IssueRepository issues;

    static DailyGroup group(DailyContent c, String name) {
        return c.groups().stream().filter(g -> g.name().equals(name)).findFirst().orElseThrow();
    }

    private static final String A = "PAY-1100";
    private static final String B = "PAY-1300";

    private static ReportGroup report(String... keys) {
        return new ReportGroup(1, "Release", java.util.Arrays.stream(keys).map(k -> new ReportGroupMember(k, k, null)).toList());
    }

    private void structure(String epic, List<String> dailyPhases) {
        jiraSettings.saveStructure(epic, new WorkStructure(epic.equals(A) ? List.of("ITA", "Design") : List.of("Design", "ITA"),
                List.of(new TaskTemplate("ITA Prepare", "ITA", "ITA", false),
                        new TaskTemplate("Design work", "Design", "D", false),
                        new TaskTemplate("Questions", "ITA", "Q", false, epic.equals(A) ? TaskTemplate.QNA : TaskTemplate.BUG)),
                dailyPhases));
    }

    private void work(String epic, String key, String name, int spent, int remaining) {
        String day = "2026-10-07";
        issues.save(new Issue(key, "PAY", epic, null, IssueKind.PARENT, name, "", Status.NYS, "an",
                null, null, 0, 0, day, "To Do", null, null, null, List.of(), List.of()));
        issues.save(new Issue(key + "-sub", "PAY", epic, key, IssueKind.SUBTASK, name, "", Status.WIP, "an",
                day, day, spent + remaining, remaining, day, "WIP", null, name, null,
                spent == 0 ? List.of() : List.of(new Worklog(day, "an", spent)), List.of()));
    }

    @Test
    void combinedProgressUsesSubtasksAndKeepsTaskAndIssueOwners() {
        structure(A, List.of());
        structure(B, List.of());
        work(A, "A1", "ITA Prepare", 9, 1);
        work(B, "B1", "ITA Prepare", 1, 29);
        work(A, "A2", "Questions", 0, 0);
        work(B, "B2", "Questions", 0, 0);
        clearInvocations(context);
        var v = daily.group(report(A, B));
        verify(context).load(new AnkenScope(Set.of(A, B)));
        assertThat(v.pct()).isEqualTo(25);
        assertThat(v.groups()).singleElement().satisfies(g -> {
            assertThat(g.pct()).isEqualTo(25);
            assertThat(g.total()).isEqualTo(2);
            assertThat(g.subPhases()).extracting(DailySubPhase::epic).containsExactly(A, B);
            assertThat(g.subPhases()).extracting(DailySubPhase::name).containsOnly("ITA Prepare");
        });
        assertThat(v.typed()).extracting(DailyTyped::epic, DailyTyped::type)
                .containsExactly(org.assertj.core.groups.Tuple.tuple(A, "qna"), org.assertj.core.groups.Tuple.tuple(B, "bug"));
        assertThat(v.burndowns()).hasSize(2).allSatisfy(b -> {
            assertThat(b.chart().estimateH()).isEqualTo(40);
            assertThat(b.chart().actualRemainingH()).isEqualTo(30);
            assertThat(b.progress().pct()).isEqualTo(25);
        });
    }

    @Test
    void dailySelectionsApplyPerAnkenAndOrderFollowsFirstDeclaration() {
        structure(A, List.of("ITA"));
        structure(B, List.of("Design"));
        work(A, "A1", "ITA Prepare", 9, 1);
        work(B, "B1", "ITA Prepare", 1, 29);
        work(A, "A2", "Design work", 2, 8);
        work(B, "B2", "Design work", 4, 6);
        work(B, "B3", "Questions", 4, 16);
        var v = daily.group(report(B, A));
        assertThat(v.groups()).extracting(DailyGroup::name).containsExactly("Design", "ITA");
        assertThat(v.groups()).extracting(DailyGroup::pct).containsExactly(40, 90);
        assertThat(v.burndowns()).extracting(b -> b.chart().estimateH()).containsExactly(80.0, 10.0, 10.0);
        assertThat(v.pct()).isEqualTo(25);
        assertThat(v.typed()).extracting(DailyTyped::epic).containsExactly(B);
        assertThat(daily.group(report(A, B)).groups()).extracting(DailyGroup::name).containsExactly("ITA", "Design");
        assertThat(daily.view(ALL, A, null).content().groups()).hasSize(2);
    }

    @Test
    void oneVisibleAnkenHasTheSameFiguresAsItsOwnView() {
        var c = daily.view(ALL, A, null).content();
        var v = daily.group(report(A));
        assertThat(v.groups()).isEqualTo(c.groups());
        assertThat(v.burndowns()).isEqualTo(c.burndowns());
        assertThat(v.typed()).isEqualTo(c.typed());
        assertThat(v.pct()).isEqualTo(c.pct());
    }

    @Test
    void oldTasksAndTypedIssuesWithoutOwnersStillLoad(@Autowired com.fasterxml.jackson.databind.ObjectMapper json) {
        var payload = json.valueToTree(daily.view(ALL, A, null).content());
        payload.get("groups").forEach(g -> g.get("sub_phases").forEach(t -> ((com.fasterxml.jackson.databind.node.ObjectNode) t).remove("epic")));
        payload.get("typed").forEach(t -> ((com.fasterxml.jackson.databind.node.ObjectNode) t).remove("epic"));
        snapshots.save(A, "2026-10-06", "2026-10-06T18:00:00+07:00", "auto", payload);
        var c = daily.view(ALL, A, "2026-10-06").content();
        assertThat(c.typed()).isNotEmpty().allMatch(t -> t.epic() == null);
        assertThat(c.groups()).flatExtracting(DailyGroup::subPhases).isNotEmpty().allMatch(t -> t.epic() == null);
    }

    @Test
    void todayIsLiveWithEveryPhaseGroup() {
        DailyView v = daily.view(ALL, "PAY-1100", null);
        assertThat(List.of(v.live(), v.today(), v.autoCapture(), v.content().date())).containsExactly(true, "2026-10-07", "18:00", "2026-10-07");
        assertThat(v.capturedAt()).isNull();
        assertThat(v.dailyPhases()).isEmpty();
        assertThat(v.content().groups()).extracting(DailyGroup::name, DailyGroup::state)
                .containsExactly(org.assertj.core.groups.Tuple.tuple("Prepare", "current"),
                        org.assertj.core.groups.Tuple.tuple("Implement_Coding", "current"),
                        org.assertj.core.groups.Tuple.tuple("Function Unit Test", "current"));
        assertThat(v.content().pct()).isBetween(1, 99);
        assertThat(v.content().diffH()).isEqualTo(v.content().actualRemainH() - v.content().planRemainH(),
                org.assertj.core.data.Offset.offset(0.011));
        assertThat(v.content().burndowns()).extracting(DailyService.DailyBurndown::phase)
                .containsExactly(null, "Prepare", "Implement_Coding", "Function Unit Test");
    }

    @Test
    void eachBurndownCarriesTheProgressOfItsSubTasks() {
        DailyContent c = daily.view(ALL, "PAY-1100", null).content();
        assertThat(c.burndowns().getFirst().progress())
                .isEqualTo(new DailyService.DailyProgress(c.pct(), c.planRemainH(), c.actualRemainH(), c.diffH()));
        for (DailyService.DailyBurndown b : c.burndowns().subList(1, c.burndowns().size())) {
            DailyService.DailyProgress p = b.progress();
            assertThat(p).isNotNull();
            assertThat(p.pct()).isEqualTo(group(c, b.phase()).pct());
            assertThat(p.diffH()).isEqualTo(p.actualRemainH() - p.planRemainH(), org.assertj.core.data.Offset.offset(0.011));
        }
    }

    @Test
    void eachTaskWithSubTasksIsRolledUpOnItsOwn() {
        List<DailySubPhase> tasks = daily.view(ALL, "PAY-1100", null).content().groups().stream().flatMap(g -> g.subPhases().stream()).toList();
        assertThat(tasks).isNotEmpty().allMatch(t -> t.total() > 0 && t.closed() <= t.total() && t.pct() >= 0 && t.pct() <= 100)
                .allMatch(t -> List.of("done", "current", "not_started").contains(t.state()));
        DailyGroup coding = group(daily.view(ALL, "PAY-1100", null).content(), "Implement_Coding");
        assertThat(coding.subPhases().stream().mapToInt(DailySubPhase::total).sum()).isEqualTo(coding.total());
    }

    @Test
    void studyTicketsThatShareANameAreSingleTicketsEach() {
        List<DailySubPhase> prepare = group(daily.view(ALL, "PAY-1100", null).content(), "Prepare").subPhases();
        assertThat(prepare).extracting(DailySubPhase::key).containsExactly("PAY-1101", "PAY-1160"); // typed Tasks are not listed
        DailySubPhase study = prepare.get(1);
        assertThat(study.name()).isEqualTo("Requirement study");
        assertThat(study.functions()).isEmpty();
        assertThat(study.tickets()).extracting(t -> t.key() + "/" + t.name() + "/" + t.assigneeId())
                .containsExactly("PAY-1161/Requirement study/an", "PAY-1162/Requirement study/binh", "PAY-1163/Requirement study/chi",
                        "PAY-1164/Requirement study/dung");
        assertThat(prepare.get(0).unmatched()).isPositive(); // "Kick-off with JM" and the rest do not match the name rule
    }

    @Test
    void functionsHaveFiveStepSlotsWithLateAndRounds() {
        DailySubPhase coding = group(daily.view(ALL, "PAY-1100", null).content(), "Implement_Coding").subPhases().get(0);
        assertThat(coding.functions()).hasSize(12).allMatch(f -> f.steps().size() == 5);
        DailyService.DailyFunction f03 = coding.functions().stream().filter(f -> f.id().equals("Domestic card payment")).findFirst().orElseThrow();
        assertThat(f03.baId()).isEqualTo("binh");
        DailyService.DailyStep fixBal = f03.steps().get(2);
        assertThat(List.of(fixBal.step(), fixBal.late(), fixBal.rounds())).containsExactly("fixb", true, 3);
        assertThat(coding.functions().stream().flatMap(f -> f.steps().stream()).filter(Objects::nonNull)
                .filter(s -> s.step().equals("jmr")).allMatch(s -> s.withJm())).isTrue();
    }

    @Test
    void typedTicketsAreListedByTypeWithWhereTheyAreAndTheirNote() {
        List<DailyTyped> typed = daily.view(ALL, "PAY-1100", null).content().typed();
        assertThat(typed).extracting(t -> t.type() + "/" + t.key() + "/" + (t.withJm() ? "JM" : "Team"))
                .containsExactly("qna/PAY-1170/JM", "qna/PAY-1171/JM", "qna/PAY-1172/JM", "qna/PAY-1173/Team", "qna/PAY-1168/Team",
                        "work_request/PAY-1176/Team", "work_request/PAY-1177/JM");
        DailyTyped closed = typed.get(4);
        assertThat(List.of(closed.status(), Objects.toString(closed.closedOn()))).containsExactly("C", "2026-10-05"); // closed in Jira, days after its last worklog
        assertThat(typed.get(1).note()).isEqualTo(Dataset.NOTES.get("PAY-1171"));
        assertThat(typed.get(2).note()).isEmpty();
    }

    @Test
    void aClosedTicketIsListedForSevenDaysFromTheDayItWasClosedNotItsLastWorklog() {
        // worked on long ago, closed in Jira a week before today: still listed, with the day it was closed
        closePay1168("2026-09-10", "2026-09-30");
        assertThat(daily.view(ALL, "PAY-1100", null).content().typed()).filteredOn(t -> t.key().equals("PAY-1168"))
                .extracting(DailyTyped::closedOn).containsExactly("2026-09-30");
        // a worklog written after it was closed keeps it no longer
        closePay1168("2026-10-06", "2026-09-29");
        assertThat(daily.view(ALL, "PAY-1100", null).content().typed()).extracting(DailyTyped::key).doesNotContain("PAY-1168");
    }

    /** PAY-1168 (a QnA) with one worklog on {@code logged}, closed in Jira on {@code closed}. */
    private void closePay1168(String logged, String closed) {
        Issue i = issues.findByKey("PAY-1168").orElseThrow();
        issues.save(new Issue(i.key(), i.project(), i.epicKey(), i.parentKey(), i.kind(), i.summary(), i.phase(), Status.CLOSED,
                i.assigneeId(), i.plannedStart(), i.plannedEnd(), i.estimateH(), 0, "2026-09-01", i.jiraStatus(), i.functionId(),
                i.functionName(), i.step(), List.of(new Worklog(logged, "an", 1, "")),
                List.of(new IssueEvent(closed, EventField.STATUS, "W", "C")), i.reporterId(), i.labels()));
    }

    @Test
    void aNoteIsSavedAndABlankOneRemoved() {
        daily.saveNote(ALL, "PAY-1172", "  Ask again on Friday ", "minh");
        assertThat(daily.view(ALL, "PAY-1100", null).content().typed()).filteredOn(t -> t.key().equals("PAY-1172"))
                .extracting(DailyTyped::note).containsExactly("Ask again on Friday");
        daily.saveNote(ALL, "PAY-1172", " ", "minh");
        assertThat(daily.view(ALL, "PAY-1100", null).content().typed()).filteredOn(t -> t.key().equals("PAY-1172"))
                .extracting(DailyTyped::note).containsExactly("");
        assertThatThrownBy(() -> daily.saveNote(new AnkenScope(Set.of("PAY-1300")), "PAY-1172", "x", "an")).isInstanceOf(NotFound.class);
    }

    @Test
    void aCaptureFreezesTheDayAndAPastDayIsReadBack() {
        clearInvocations(context);
        DailyView captured = daily.capture(ALL, "PAY-1100", "minh");
        verify(context).load(ALL);
        assertThat(captured.live()).isTrue();
        assertThat(captured.capturedAt()).startsWith("2026-10-07T");
        assertThat(captured.snapshots()).extracting(DailyService.SnapshotOption::date, DailyService.SnapshotOption::capturedBy)
                .containsExactly(org.assertj.core.groups.Tuple.tuple("2026-10-07", "minh"));
        assertThat(daily.uncaptured()).doesNotContain("PAY-1100").contains("PAY-1300");
        // a past day: the stored content, notes as they were, and nothing recomputed
        DailyContent then = captured.content();
        snapshots.save("PAY-1100", "2026-10-06", "2026-10-06T18:00:00+07:00", "auto", then);
        daily.saveNote(ALL, "PAY-1171", "changed later", "minh");
        DailyView past = daily.view(ALL, "PAY-1100", "2026-10-06");
        assertThat(List.of(past.live(), past.capturedBy())).containsExactly(false, "auto");
        assertThat(past.content()).isEqualTo(then);
        assertThat(past.snapshots()).extracting(DailyService.SnapshotOption::date).containsExactly("2026-10-07", "2026-10-06");
        assertThatThrownBy(() -> daily.view(ALL, "PAY-1100", "2026-10-01")).isInstanceOf(NotFound.class);
        assertThatThrownBy(() -> daily.view(new AnkenScope(Set.of("PAY-1300")), "PAY-1100", null)).isInstanceOf(NotFound.class);
    }

    @Test
    void notStartedPhaseGroupsAreKept() {
        DailyContent c = daily.view(ALL, "PAY-1420", null).content();
        assertThat(c.groups()).extracting(DailyGroup::state).contains("not_started");
        assertThat(c.burndowns()).extracting(DailyService.DailyBurndown::phase)
                .containsExactlyElementsOf(java.util.stream.Stream.concat(java.util.stream.Stream.of((String) null),
                        c.groups().stream().map(DailyGroup::name)).toList());
    }

    @Test
    void theDailySettingIsReturnedAlsoForAPastDay() {
        var now = jiraSettings.structure("PAY-1100");
        jiraSettings.saveStructure("PAY-1100", new WorkStructure(now.phases(), now.tasks(), List.of("Implement_Coding")));
        DailyView today = daily.view(ALL, "PAY-1100", null);
        assertThat(today.dailyPhases()).containsExactly("Implement_Coding");
        snapshots.save("PAY-1100", "2026-10-06", "2026-10-06T18:00:00+07:00", "auto", today.content());
        assertThat(daily.view(ALL, "PAY-1100", "2026-10-06").dailyPhases()).containsExactly("Implement_Coding");
    }

    @Test
    void anOldSnapshotWithoutABaselineStillLoads(@Autowired org.springframework.jdbc.core.JdbcTemplate jdbc) {
        DailyView today = daily.view(ALL, "PAY-1100", null);
        assertThat(today.content().burndowns()).allMatch(b -> b.chart().baselineH() == null);
        snapshots.save("PAY-1100", "2026-10-06", "2026-10-06T18:00:00+07:00", "auto", today.content());
        // as it was stored before the Baseline plan existed
        String payload = jdbc.queryForObject("SELECT payload FROM daily_snapshots WHERE epic_key = 'PAY-1100' AND date = '2026-10-06'", String.class);
        String old = payload.replace(",\"baseline_remaining_h\":null", "").replace(",\"baseline_h\":null", "");
        assertThat(old).doesNotContain("baseline_");
        jdbc.update("UPDATE daily_snapshots SET payload = ? WHERE epic_key = 'PAY-1100' AND date = '2026-10-06'", old);
        DailyView past = daily.view(ALL, "PAY-1100", "2026-10-06");
        assertThat(past.content().burndowns()).isNotEmpty().allMatch(b -> b.chart().baselineH() == null
                && b.chart().days().stream().allMatch(d -> d.baselineRemainingH() == null));
    }
}
