package tracker.adapters.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.jdbc.core.simple.JdbcClient;

import tracker.TrackerTest;
import tracker.application.ports.TestingGroupRepository;
import tracker.domain.testing.TestingReportGroup;
import tracker.application.ports.TestingRepository;
import tracker.application.ports.TestingRepository.TestFile;
import tracker.domain.testing.TestCase;

@TrackerTest
class TestingPersistenceTest {
    static final String EPIC = "PAY-1100";
    static final String AT = "2026-10-07T09:00:00Z";

    @Autowired TestingRepository repo;
    @MockitoSpyBean JdbcTemplate template;
    @Autowired JdbcClient jdbc;

    @Test
    void reportMembershipIsOrderedAndCascades(@Autowired TestingGroupRepository groups) {
        var a = groups.save(new TestingReportGroup(0, "A", List.of("X", "Y")), "Minh", AT);
        var b = groups.save(new TestingReportGroup(0, "B", List.of("Y", "X")), "Minh", AT);
        var edited = groups.save(new TestingReportGroup(a.id(), "C", List.of("Y", "X")), "Minh", AT);
        assertThat(groups.find(a.id())).contains(edited);
        assertThat(groups.delete(a.id())).isTrue();
        assertThat(jdbc.sql("SELECT group_id FROM test_report_group_member").query(Long.class).list()).containsExactly(b.id(), b.id());
    }

    @Test
    void manageScopeDefaultsOnAndIsIndependentOfFoldersAndOtherAnkens() {
        assertThat(repo.manageScope(EPIC)).isTrue();
        repo.saveManageScope(EPIC, false);
        repo.saveFolder(EPIC, "/tmp/a");
        repo.saveFolder(EPIC, "/tmp/b");
        assertThat(new JdbcTestingRepository(jdbc, template).manageScope(EPIC)).isFalse();
        assertThat(repo.manageScope("PAY-2000")).isTrue();
        repo.saveManageScope(EPIC, true);
        assertThat(repo.manageScope(EPIC)).isTrue();
    }

    static TestCase tc(int row, String result) {
        return new TestCase("Login", "iPhone", row, Integer.toString(row), "FPT", result, row == 3 ? "2026-10-07" : null, "an", "", "");
    }

    @Test
    void phaseSurvivesReuploadAndRepositoryRecreation() {
        long id = repo.upload(EPIC, "Login.xlsx", 1, List.of(tc(3, "OK")), "Minh", AT);
        repo.setPhase(id, "ITA");
        assertThat(repo.upload(EPIC, "Login.xlsx", 1, List.of(tc(3, "NG")), "Lan", AT)).isEqualTo(id);
        assertThat(new JdbcTestingRepository(jdbc, template).files(EPIC)).extracting(TestFile::phase).containsExactly("ITA");
    }

    @Test
    void oneFileKeepsUploadOrderAndBelongsToItsAnken() {
        var cases = List.of(tc(9, "NG"), tc(3, "OK"));
        long id = repo.upload(EPIC, "A.xlsx", 1, cases, "Minh", AT);
        repo.upload(EPIC, "B.xlsx", 1, List.of(tc(4, "OK")), "Minh", AT);
        repo.upload("PAY-2000", "A.xlsx", 1, List.of(tc(5, "NG")), "Minh", AT);
        assertThat(repo.cases(EPIC, id)).containsExactlyElementsOf(cases);
        assertThat(repo.cases("PAY-2000", id)).isEmpty();
    }

    @Test
    void uploadReplacesTheCasesAndKeepsTheLink() {
        long id = repo.upload(EPIC, "TC_A.xlsx", 1, List.of(tc(3, "OK"), tc(4, "NG"), tc(5, "")), "Minh", AT);
        repo.setTask(id, "PAY-9101", "ITA Execute");
        repo.link(id, "Login");
        long again = repo.upload(EPIC, "TC_A.xlsx", 2, List.of(tc(3, "OK"), tc(4, "OK")), "Lan", "2026-10-08T09:00:00Z");

        assertThat(again).isEqualTo(id);
        assertThat(repo.files(EPIC)).containsExactly(
                new TestFile(id, EPIC, "TC_A.xlsx", null, "PAY-9101", "ITA Execute", "Login", 2, "2026-10-08T09:00:00Z", "Lan"));
        assertThat(repo.cases(EPIC)).containsExactly(Map.entry(id, List.of(tc(3, "OK"), tc(4, "OK"))));
    }

    @Test
    void aFunctionIsLinkedToOneFileOnly() {
        long a = repo.upload(EPIC, "TC_A.xlsx", 1, List.of(tc(3, "OK")), "Minh", AT);
        long b = repo.upload(EPIC, "TC_B.xlsx", 1, List.of(tc(3, "OK")), "Minh", AT);
        repo.setTask(a, "PAY-9101", "ITA Execute");
        repo.setTask(b, "PAY-9101", "ITA Execute");
        repo.link(a, "Login");
        assertThatThrownBy(() -> repo.link(b, "Login")).isInstanceOf(DataAccessException.class);
        repo.link(a, null);
        repo.link(b, "Login");
        repo.setTask(b, "PAY-9104", "UAT Execute");
        assertThat(repo.files(EPIC)).extracting(TestFile::taskKey, TestFile::functionName)
                .containsExactly(org.assertj.core.groups.Tuple.tuple("PAY-9101", null), org.assertj.core.groups.Tuple.tuple("PAY-9104", null));
        repo.setTask(b, "PAY-9101", "ITA Execute");
        repo.link(b, "Login");
        assertThat(repo.files(EPIC)).extracting(TestFile::functionName).containsExactly(null, "Login");
    }

    @Test
    void removeDeletesTheFileAndItsCases() {
        long a = repo.upload(EPIC, "TC_A.xlsx", 1, List.of(tc(3, "OK")), "Minh", AT);
        long b = repo.upload(EPIC, "TC_B.xlsx", 1, List.of(tc(3, "NG")), "Minh", AT);
        repo.remove(List.of(a));
        assertThat(repo.files(EPIC)).extracting(TestFile::id).containsExactly(b);
        assertThat(repo.cases(EPIC)).containsOnlyKeys(b);
        assertThat(repo.files("PAY-2000")).isEmpty();
    }

    @Test
    void aRememberedPhaseNeverOverwritesALinkChangedSince() {
        long id = repo.upload(EPIC, "A.xlsx", 1, List.of(tc(3, "OK")), "Minh", AT);
        repo.setTask(id, "PAY-9101", "ITA Execute");
        repo.setPhase(id, "ITB"); // a user picks another Phase while an older read still holds the Task
        repo.rememberPhase(id, "PAY-9101", "ITA");
        assertThat(repo.files(EPIC)).extracting(TestFile::phase, TestFile::taskKey).containsExactly(tuple("ITB", null));
        repo.setTask(id, "PAY-9103", "ITB Execute");
        repo.rememberPhase(id, "PAY-9103", "ITB");
        assertThat(repo.files(EPIC)).extracting(TestFile::phase, TestFile::taskKey).containsExactly(tuple("ITB", "PAY-9103"));
    }

    @Test
    void untrackKeepsTheUploadAndLinkAndIsScopedToTheExactRelativeNameAndAnken() {
        String name = "ITA/A.xlsx";
        long id = repo.upload(EPIC, name, 1, List.of(tc(3, "OK")), "Minh", AT);
        repo.setTask(id, "PAY-9101", "ITA Execute");
        repo.link(id, "Login");
        assertThat(repo.upload(EPIC, "ITB/A.xlsx", 1, List.of(tc(4, "NG")), "Minh", AT)).isEqualTo(id);
        repo.upload("PAY-2000", name, 1, List.of(), "Minh", AT);
        assertThatThrownBy(() -> repo.untrack(EPIC, name, null, AT)).isInstanceOf(DataAccessException.class);
        assertThat(repo.cases(EPIC)).containsKey(id);
        assertThat(repo.files(EPIC)).extracting(TestFile::functionName).contains("Login");

        repo.untrack(EPIC, name, "Lan", AT);
        assertThat(repo.untracked(EPIC)).containsExactly(name);
        assertThat(repo.files(EPIC)).extracting(TestFile::name, TestFile::functionName)
                .containsExactly(tuple("ITB/A.xlsx", "Login"));
        assertThat(repo.cases(EPIC, id)).hasSize(1);
        assertThat(repo.files("PAY-2000")).extracting(TestFile::name).containsExactly(name);
        assertThat(repo.untracked("PAY-2000")).isEmpty();
    }

    @Test
    void canonicalNameIsStoredAndSuffixesStayDistinct() {
        long id = repo.upload(EPIC, "old/カ\u3099.XLSX", 1, List.of(tc(3, "OK")), "Lan", AT);
        assertThat(repo.upload(EPIC, "ガ.xlsx", 1, List.of(tc(3, "NG")), "An", AT)).isEqualTo(id);
        assertThat(repo.upload(EPIC, "ガ (1).xlsx", 1, List.of(tc(3, "NG")), "An", AT)).isNotEqualTo(id);
        assertThat(jdbc.sql("SELECT name_key FROM test_file WHERE epic_key=? ORDER BY id").param(EPIC)
                .query(String.class).list()).containsExactly("ガ.xlsx", "ガ (1).xlsx");
    }

    @Test
    void folderAndConfigAreKeptPerEpicAndName() {
        assertThat(repo.folder(EPIC)).isNull();
        repo.saveFolder(EPIC, "/tmp/a");
        repo.saveFolder(EPIC, "/tmp/b");
        repo.saveFolder("PAY-2000", "/tmp/c");
        assertThat(repo.folder(EPIC)).isEqualTo("/tmp/b");

        assertThat(repo.configs()).isEmpty();
        repo.saveConfig("result_status", "{\"a\":1}", "Minh", AT);
        repo.saveConfig("result_status", "{\"a\":2}", "Minh", AT);
        assertThat(repo.configs()).containsExactly(Map.entry("result_status", "{\"a\":2}"));
    }

    @Test
    void uploadBatchesCasesInWorkbookOrder() {
        var rows = java.util.stream.IntStream.range(3, 503).mapToObj(i -> tc(i, "OK")).toList();
        long id = repo.upload(EPIC, "Many.xlsx", 1, rows, "Minh", AT);
        assertThat(repo.cases(EPIC, id)).isEqualTo(rows);
        org.mockito.Mockito.verify(template).batchUpdate(org.mockito.ArgumentMatchers.contains("INSERT INTO test_case"),
                org.mockito.ArgumentMatchers.<Object[]>anyList());
    }

    @Test
    void duplicateRowsRollBackTheWholeReplacement() {
        long id = repo.upload(EPIC, "A.xlsx", 1, List.of(tc(3, "OK")), "Minh", AT);
        assertThatThrownBy(() -> repo.upload(EPIC, "A.xlsx", 2, List.of(tc(3, "NG"), tc(3, "OK")), "Lan", AT))
                .isInstanceOf(DataAccessException.class);
        assertThat(repo.cases(EPIC, id)).containsExactly(tc(3, "OK"));
        assertThat(repo.files(EPIC).getFirst().uploadedBy()).isEqualTo("Minh");
    }
}
