package tracker.domain.testing;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;

import tracker.domain.testing.TestFigures.DailyRow;
import tracker.domain.testing.TestFigures.FileCounts;
import tracker.domain.testing.TestFigures.SummaryRow;

class TestFiguresTest {
    final TestingConfig config = TestingConfig.defaults();

    static TestCase tc(int row, String scope, String result, String date, String pic) {
        return new TestCase("Login", "iPhone Max", row, Integer.toString(row), scope, result, date, pic, "", "");
    }

    @Test
    void summaryTotalsCountOnlyCountedStatuses() {
        List<SummaryRow> rows = TestFigures.summary(Map.of(1L, List.of(tc(3, "FPT", "OK", null, "an"), tc(4, "FPT", "NG", null, "an"),
                tc(5, "FPT", "対象外", null, ""))), config);
        assertThat(rows).hasSize(1);
        SummaryRow r = rows.get(0);
        assertThat(r.scopeGroup()).isEqualTo("FPT");
        assertThat(r.family()).isEqualTo("iPhone");
        assertThat(r.total()).isEqualTo(2);
        assertThat(r.counts()).containsEntry("OOS", 1).containsEntry("OK", 1).containsEntry("NG", 1).containsEntry("NYS", 0);
    }

    @Test
    void summaryHasARowPerScopeGroupFileAndDevice() {
        List<SummaryRow> rows = TestFigures.summary(Map.of(1L, List.of(tc(3, "FPT", "OK", null, "an"), tc(4, "JP", "OK", null, "an"),
                tc(5, "??", "OK", null, "an"))), config);
        assertThat(rows).extracting(SummaryRow::scopeGroup).containsExactly("FPT", "JP", "Other");
    }

    @Test
    void fileRowsKeepSourceSheetOrderAndReconcileWithSummary() {
        var cases = List.of(tc(3, "JP", "NG", null, "an"), tc(4, "FPT", "対象外", null, ""),
                tc(5, "FPT", "OK", null, "an"), new TestCase("Account", "iPhone Max", 3, "1", "FPT", "NG", null, "an", "", ""));
        var rows = TestFigures.fileRows(cases, config);
        assertThat(rows).extracting(TestFigures.FileSheetRow::sheet).containsExactly("Login", "Login", "Account");
        assertThat(rows).extracting(TestFigures.FileSheetRow::scopeGroup).containsExactly("FPT", "JP", "FPT");
        assertThat(rows.getFirst().counts()).containsEntry("OOS", 1).containsEntry("NG", 0);
        assertThat(rows.getFirst().total()).isOne();
        for (var summary : TestFigures.summary(Map.of(1L, cases), config)) {
            var matching = rows.stream().filter(r -> r.scopeGroup().equals(summary.scopeGroup()) && r.device().equals(summary.device())).toList();
            assertThat(matching.stream().mapToInt(TestFigures.FileSheetRow::total).sum()).isEqualTo(summary.total());
            summary.counts().forEach((key, count) ->
                    assertThat(matching.stream().mapToInt(r -> r.counts().get(key)).sum()).isEqualTo(count));
        }
    }

    @Test
    void dailyCountsExecutedPerDateAndPic() {
        List<DailyRow> rows = TestFigures.daily(Map.of(1L, List.of(
                tc(3, "FPT", "OK", "2026-10-05", "an"), tc(4, "FPT", "OK", "2026-10-05", "an"),
                tc(5, "FPT", "対象外", "2026-10-05", "an"), tc(6, "JP", "OK", "2026-10-05", "an"),
                tc(7, "FPT", "OK", null, "an"), tc(8, "FPT", "NG", "2026-10-06", "bo"))), config);
        assertThat(rows).containsExactly(
                new DailyRow(1, "iPhone Max", "2026-10-05", "an", Map.of("OK", 2, "Cancel", 1), 2),
                new DailyRow(1, "iPhone Max", "2026-10-06", "bo", Map.of("NG", 1), 1));
    }

    @Test
    void functionCountsAreInScopeOnly() {
        FileCounts c = TestFigures.functionCounts(List.of(tc(3, "FPT", "OK", null, "an"), tc(4, "FPT", "NG", null, "an"),
                tc(5, "FPT", "", null, ""), tc(6, "FPT", "保留", null, "an"), tc(7, "JP", "OK", null, "an"),
                tc(8, "FPT", "対象外", null, "")), config);
        assertThat(c).isEqualTo(new FileCounts(4, 2, 2));
    }

    @Test
    void figuresFollowTheConfigNotTheUpload() throws Exception {
        List<TestCase> cases = List.of(tc(3, "FPT", "保留", null, "an"));
        assertThat(TestFigures.summary(Map.of(1L, cases), config).get(0).counts()).containsEntry("Pending", 1);

        ObjectMapper m = new ObjectMapper();
        ObjectNode statuses = (ObjectNode) m.readTree(TestingConfig.defaultJson(TestingConfig.RESULT_STATUS));
        for (var s : statuses.withArray("statuses")) {
            if (s.get("key").asText().equals("Pending")) ((ObjectNode) s).putArray("match");
            if (s.get("key").asText().equals("OK")) ((ArrayNode) s.get("match")).add("保留");
        }
        TestingConfig changed = TestingConfig.of(Map.of(TestingConfig.RESULT_STATUS, m.writeValueAsString(statuses)));
        assertThat(TestFigures.summary(Map.of(1L, cases), changed).get(0).counts()).containsEntry("Pending", 0).containsEntry("OK", 1);
    }

    @Test
    void dailyKeepsExcludedColumnsButNeverExecutesThem() throws Exception {
        var m = new ObjectMapper();
        var json = m.readTree(TestingConfig.defaultJson(TestingConfig.RESULT_STATUS));
        ((ObjectNode) json.at("/statuses/0")).put("excluded", true);
        var custom = TestingConfig.of(Map.of(TestingConfig.RESULT_STATUS, json.toString()));
        var day = TestFigures.daily(Map.of(1L, List.of(tc(3, "FPT", "OK", "2026-10-05", "an"),
                tc(4, "FPT", "NG", "2026-10-05", "an"))), custom).getFirst();
        assertThat(day.counts()).containsEntry("OK", 1);
        assertThat(day.executed()).isOne();
    }
}
