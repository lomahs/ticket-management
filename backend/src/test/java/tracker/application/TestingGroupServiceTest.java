package tracker.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import java.util.Set;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.annotation.DirtiesContext;

import tracker.DemoTest;
import tracker.application.ports.IssueRepository;
import tracker.application.ports.TestingRepository;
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
        var meta = groups.summary(ADMIN, id, true);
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
