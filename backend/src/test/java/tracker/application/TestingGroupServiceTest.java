package tracker.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import java.util.Set;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.annotation.DirtiesContext;

import tracker.DemoTest;
import tracker.application.ports.IssueRepository;
import tracker.application.ports.TestingRepository;
import tracker.application.ports.TestingGroupRepository;
import tracker.application.service.TestingConfigService;
import tracker.domain.testing.TestingConfig;
import tracker.domain.testing.TestingReportGroup;
import tracker.domain.Issue;
import tracker.domain.IssueKind;
import tracker.domain.Status;
import tracker.domain.StepKind;
import tracker.application.service.TestingGroupService;
import tracker.application.service.TestingService;
import tracker.application.settings.SettingsStore;
import tracker.domain.AccessStatus;
import tracker.domain.Permissions;
import tracker.domain.Role;
import tracker.domain.Viewer;
import tracker.domain.testing.TestCase;

@DemoTest
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_EACH_TEST_METHOD)
class TestingGroupServiceTest {
    private static final Viewer ADMIN = new Viewer("a@example.com", "Admin", "a", Role.PIM, true, AccessStatus.ACTIVE,
            Permissions.defaults(Role.PIM), false, Set.of());
    private static final String A = "PAY-1100";
    private static final String B = "PAY-1300";
    @Autowired TestingGroupService groups;
    @Autowired TestingRepository repo;
    @Autowired TestingConfigService configs;
    private static final String C = "CRM-400";
    private static final String DEVICES = "device_groups";
    private static final String MOBILE = "{\"families\":[{\"key\":\"Mobile\",\"match\":[\"phone\"]}]}";

    @Test
    void copiesOwnStateAndPropagatesAllFourEvenWhileOff(@Autowired SettingsStore store) {
        configs.save(A, DEVICES, MOBILE, ADMIN);
        configs.save(B, "sheet_labels", configs.shared().get("sheet_labels"), ADMIN);
        assertThat(groups.preview(ADMIN, null, List.of(A, B)).changed()).containsExactly(B);
        long id = groups.save(ADMIN, null, "Release", List.of(A, B)).id();
        assertThat(repo.ownConfigs(B)).isEqualTo(repo.ownConfigs(A));
        store.update(s -> s.jira.turnOff(B));
        assertThat(configs.read(A, ADMIN).group().members()).containsExactly(A);
        assertThat(configs.read(A, ADMIN).group().off()).isOne();
        var onlyOff = groups.preview(ADMIN, id, List.of(C, "PAY-1420"));
        assertThat(onlyOff.changed()).isEmpty();
        assertThat(onlyOff.off()).isOne();
        var preview = groups.preview(ADMIN, id, List.of(C, A));
        assertThat(preview.changed()).containsExactly(A);
        assertThat(preview.off()).isOne();
        groups.save(ADMIN, id, "Release", List.of(C, A));
        assertThat(repo.ownConfigs(A)).isEmpty();
        assertThat(repo.ownConfigs(B)).isEmpty();
        for (String name : TestingConfig.NAMES) {
            String value = configs.shared().get(name);
            configs.save(A, name, value, ADMIN);
            for (String key : List.of(A, B, C)) assertThat(repo.ownConfigs(key)).containsEntry(name, value);
            configs.save(C, name, null, ADMIN);
            for (String key : List.of(A, B, C)) assertThat(repo.ownConfigs(key)).isEmpty();
        }
        configs.save(A, DEVICES, MOBILE, ADMIN);
        groups.delete(id);
        assertThat(repo.ownConfigs(B)).containsEntry(DEVICES, MOBILE);
    }

    @Test
    void previewComparesParsedRowsAndCopiesOnlyDifferences() {
        configs.save(A, DEVICES, MOBILE, ADMIN);
        String reordered = "{\"families\":[{\"match\":[\"phone\"],\"key\":\"Mobile\"}]}";
        configs.save(B, DEVICES, reordered, ADMIN);
        assertThat(groups.preview(ADMIN, null, List.of(A, B)).changed()).isEmpty();
        long id = groups.save(ADMIN, null, "Release", List.of(A, B)).id();
        assertThat(repo.ownConfigs(B).get(DEVICES)).isEqualTo(reordered);
        groups.save(ADMIN, id, "Release", List.of(A, C));
        assertThat(repo.ownConfigs(C)).containsEntry(DEVICES, MOBILE);
        assertThat(repo.ownConfigs(B)).containsKey(DEVICES);
    }

    @Test
    void blocksLegacyOverlapUntilRepaired(@Autowired TestingGroupRepository stored) {
        groups.save(ADMIN, null, "First", List.of(A, B));
        assertThatThrownBy(() -> groups.save(ADMIN, null, "Second", List.of(B, C)))
                .isInstanceOf(AppError.Conflict.class).hasMessage(B + " is already in the report group First.");
        long id = stored.save(new TestingReportGroup(0, "Second", List.of(B, C)), "admin", "now").id();
        assertThat(configs.read(A, ADMIN).group().conflict()).isEqualTo(B + " is in multiple report groups: First, Second."
                + " To change these settings, leave it in one group in Settings › Jira.");
        assertThatThrownBy(() -> configs.save(A, DEVICES, MOBILE, ADMIN)).isInstanceOf(AppError.Conflict.class);
        assertThatThrownBy(() -> configs.save(B, DEVICES, null, ADMIN)).isInstanceOf(AppError.Conflict.class);
        groups.save(ADMIN, id, "Second", List.of(C, "PAY-1420"));
        configs.save(A, DEVICES, MOBILE, ADMIN);
        assertThat(repo.ownConfigs(B)).containsKey(DEVICES);
        assertThat(repo.ownConfigs(C)).isEmpty();
    }

    @Test
    void untrackedMembersAreUpdatedButNotCountedAsOff(@Autowired SettingsStore store) {
        long id = groups.save(ADMIN, null, "First", List.of(A, B)).id();
        store.update(s -> s.jira.remove(B));
        var group = configs.save(A, DEVICES, MOBILE, ADMIN).group();
        assertThat(group.members()).containsExactly(A);
        assertThat(group.off()).isZero();
        assertThat(repo.ownConfigs(B)).containsEntry(DEVICES, MOBILE);
        assertThat(groups.preview(ADMIN, id, List.of(C, A)).off()).isZero();
    }

    @Test
    void identifiesOffMembersBlockingRepairs(@Autowired SettingsStore store, @Autowired TestingGroupRepository stored) {
        groups.save(ADMIN, null, "First", List.of(A, B));
        long id = stored.save(new TestingReportGroup(0, "Second", List.of(B, C)), "admin", "now").id();
        store.update(s -> s.jira.turnOff(B));
        String message = B + " (turned off) is in multiple report groups: First, Second."
                + " To change these settings, leave it in one group in Settings › Jira.";
        assertThat(configs.read(A, ADMIN).group().conflict()).isEqualTo(message);
        assertThatThrownBy(() -> configs.save(A, DEVICES, MOBILE, ADMIN)).isInstanceOf(AppError.Conflict.class).hasMessage(message);
        assertThatThrownBy(() -> groups.save(ADMIN, id, "Second", List.of(C, "PAY-1420")))
                .isInstanceOf(AppError.Conflict.class).hasMessage(B + " (turned off) is already in the report group First.");
    }

    @Test
    void rollsBackWholeWritesOnMemberFailure(@Autowired JdbcClient sql) {
        sql.sql("""
                CREATE TRIGGER reject_member BEFORE INSERT ON test_anken_config
                WHEN NEW.epic_key='PAY-1300' BEGIN SELECT RAISE(ABORT, 'failed'); END
                """).update();
        groups.save(ADMIN, null, "Release", List.of(A, B));
        assertThatThrownBy(() -> configs.save(A, DEVICES, MOBILE, ADMIN)).isInstanceOf(DataAccessException.class);
        assertThat(repo.ownConfigs(A)).isEmpty();
        configs.save(C, DEVICES, MOBILE, ADMIN);
        long id = groups.list(ADMIN).getFirst().id();
        assertThatThrownBy(() -> groups.save(ADMIN, id, "Edit", List.of(C, A, B))).isInstanceOf(DataAccessException.class);
        assertThat(groups.list(ADMIN).getFirst().name()).isEqualTo("Release");
        assertThat(repo.ownConfigs(A)).isEmpty();
    }

    @Test
    void adminsCanRepairOrDeleteGroupsAfterUntracking(@Autowired SettingsStore store) {
        long id = groups.save(ADMIN, null, "Release", List.of(A, B)).id();
        store.update(s -> s.jira.epics = List.of("PAY-1420", "CRM-400"));
        assertThat(groups.list(ADMIN).getFirst().members()).isEmpty();
        assertThatThrownBy(() -> groups.summary(ADMIN, id, false)).isInstanceOf(AppError.NotFound.class);
        groups.save(ADMIN, id, "Repaired", List.of("CRM-400", "PAY-1420"));
        assertThat(groups.list(ADMIN).getFirst().members()).hasSize(2);
        groups.delete(id);
        assertThat(groups.list(ADMIN)).isEmpty();
    }

    @Test
    void burndownUsesBothPlansAndTheSharedCalendarAfterAnEmptyMember(@Autowired IssueRepository issues) {
        long id = groups.save(ADMIN, null, "Release", List.of("CRM-400", A, B)).id();
        var cases = List.of(new TestCase("Login", "Phone", 3, "1", "FPT", "OK", "2026-10-05", "Lan", "", ""));
        for (String epic : List.of(A, B)) {
            String task = epic + "-task";
            issues.save(new Issue(task, "PAY", epic, null, IssueKind.PARENT, "[Prepare] Execute", "", Status.NYS,
                    "an", null, null, 0, 0, "2026-10-01", "To Do", null, null, null, List.of(), List.of()));
            issues.save(new Issue(epic + "-create", "PAY", epic, task, IssueKind.SUBTASK, "Login", "", Status.NYS,
                    "an", "2026-10-12", "2026-10-13", 16, 16, "2026-10-01", "To Do", task + ":Login", "Login",
                    StepKind.CREATE, List.of(), List.of()));
            long file = repo.upload(epic, "Same.xlsx", 1, cases, "admin", "now");
            repo.setTask(file, "Prepare", task, "Execute");
            repo.link(file, "Login");
        }
        long missing = repo.upload(B, "No plan.xlsx", 1, cases, "admin", "now");
        repo.setTask(missing, "Prepare", B + "-task", "Execute");
        repo.link(missing, "Another");
        var chart = groups.burndown(ADMIN, id, null, null, "Prepare").chart();
        assertThat(chart.total()).isEqualTo(2);
        assertThat(chart.withoutPlan()).containsExactly(missing);
        assertThat(chart.days()).anyMatch(d -> d.date().equals("2026-10-11") && d.off());
        assertThat(chart.days()).anyMatch(d -> d.date().equals("2026-10-12") && d.planRemaining() == 1 && d.actualRemaining() == null);
        assertThat(groups.burndown(ADMIN, id, A, null, null).chart().total()).isOne();
        assertThat(groups.daily(ADMIN, id).plan()).hasSize(4);
    }

    @Test
    void usesEachScopeModeAndExcludesUnphasedFilesEvenById() {
        long id = groups.save(ADMIN, null, "Release", List.of(A, B)).id();
        var cases = List.of(new TestCase("Login", "Phone", 3, "1", "JP", "NG", "2026-10-05", "Lan", "", ""));
        long a = repo.upload(A, "Same.xlsx", 1, cases, "admin", "now");
        long b = repo.upload(B, "Same.xlsx", 1, cases, "admin", "now");
        long other = repo.upload(A, "Other.xlsx", 1, cases, "admin", "now");
        repo.saveManageScope(B, false);
        repo.setPhase(a, "Prepare");
        repo.setPhase(b, "Prepare");
        repo.untrack(B, "Same.xlsx", "admin", "now");
        configs.save(B, DEVICES, MOBILE, ADMIN);
        String statuses = configs.shared().get("result_status").replace("\"show_total_item\": true", "\"show_total_item\": false")
                .replace("\"label\": \"OK\"", "\"label\": \"Passed\"");
        configs.save(B, "result_status", statuses, ADMIN);
        var meta = groups.summary(ADMIN, id, true);
        assertThat(meta.showTotalItem()).isFalse();
        assertThat(meta.statuses().getFirst().label()).isEqualTo("Passed");
        assertThat(groups.summary(ADMIN, id, false).rows()).extracting(r -> r.family()).containsExactly("Mobile", "Mobile");
        assertThat(meta.files()).extracting(TestingService.FileInfo::id).containsExactly(a, b);
        assertThat(meta.rows()).isEmpty();
        assertThat(meta.phases()).containsExactly("Prepare");
        assertThat(meta.manageScope()).isTrue();
        assertThat(groups.summary(ADMIN, id, false).rows()).extracting(r -> r.scopeGroup()).containsExactly("JP", "ALL");
        assertThat(groups.cases(ADMIN, id, null, List.of(), null)).extracting(TestingService.CaseRow::inScope).containsExactly(false, true);
        assertThat(groups.cases(ADMIN, id, null, List.of(), other)).isEmpty();
        assertThat(groups.cases(ADMIN, id, A, List.of(), b)).isEmpty();
        assertThat(groups.daily(ADMIN, id).rows()).extracting(r -> r.fileId()).containsExactly(b);
    }
}
