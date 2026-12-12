package tracker.adapters.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataAccessException;

import tracker.TrackerTest;
import tracker.application.ports.TestingRepository;
import tracker.application.ports.TestingRepository.TestFile;
import tracker.domain.testing.TestCase;

@TrackerTest
class TestingPersistenceTest {
    static final String EPIC = "PAY-1100";
    static final String AT = "2026-10-07T09:00:00Z";

    @Autowired TestingRepository repo;

    static TestCase tc(int row, String result) {
        return new TestCase("Login", "iPhone", row, Integer.toString(row), "FPT", result, row == 3 ? "2026-10-07" : null, "an", "", "");
    }

    @Test
    void uploadReplacesTheCasesAndKeepsTheLink() {
        long id = repo.upload(EPIC, "TC_A.xlsx", 1, List.of(tc(3, "OK"), tc(4, "NG"), tc(5, "")), "Minh", AT);
        repo.link(id, "ITA Execute", "Login");
        long again = repo.upload(EPIC, "TC_A.xlsx", 2, List.of(tc(3, "OK"), tc(4, "OK")), "Lan", "2026-10-08T09:00:00Z");

        assertThat(again).isEqualTo(id);
        assertThat(repo.files(EPIC)).containsExactly(
                new TestFile(id, EPIC, "TC_A.xlsx", "ITA Execute", "Login", 2, "2026-10-08T09:00:00Z", "Lan"));
        assertThat(repo.cases(EPIC)).containsExactly(Map.entry(id, List.of(tc(3, "OK"), tc(4, "OK"))));
    }

    @Test
    void aFunctionIsLinkedToOneFileOnly() {
        long a = repo.upload(EPIC, "TC_A.xlsx", 1, List.of(tc(3, "OK")), "Minh", AT);
        long b = repo.upload(EPIC, "TC_B.xlsx", 1, List.of(tc(3, "OK")), "Minh", AT);
        repo.link(a, "ITA Execute", "Login");
        assertThatThrownBy(() -> repo.link(b, "ITA Execute", "Login")).isInstanceOf(DataAccessException.class);
        repo.link(a, null, null);
        repo.link(b, "ITA Execute", "Login");
        assertThat(repo.files(EPIC)).extracting(TestFile::functionName).containsExactly(null, "Login");
    }

    @Test
    void removeDeletesTheFileAndItsCases() {
        long a = repo.upload(EPIC, "TC_A.xlsx", 1, List.of(tc(3, "OK")), "Minh", AT);
        long b = repo.upload(EPIC, "TC_B.xlsx", 1, List.of(tc(3, "NG")), "Minh", AT);
        repo.remove(a);
        assertThat(repo.files(EPIC)).extracting(TestFile::id).containsExactly(b);
        assertThat(repo.cases(EPIC)).containsOnlyKeys(b);
        assertThat(repo.files("PAY-2000")).isEmpty();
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
}
