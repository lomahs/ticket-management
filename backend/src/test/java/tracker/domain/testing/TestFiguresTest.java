package tracker.domain.testing;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.groups.Tuple.tuple;

import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;

import tracker.domain.RuleError;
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

    static TestCase on(String sheet, String device, int row, String result) {
        // 対象外 without a PIC is Out Of Scope: an excluded status.
        return new TestCase(sheet, device, row, Integer.toString(row), "FPT", result, null, result.equals("対象外") ? "" : "an", "", "");
    }

    /** A test item is one row of a sheet; each row lists the items with a counted case on it, by their index in the file. */
    @Test
    void summaryRowsListTheirCountedItems() {
        var cases = List.of(on("Login", "iPhone Max", 3, "OK"), on("Login", "Galaxy S", 3, "OK"),
                on("Login", "iPhone Max", 4, "対象外"), on("Login", "Galaxy S", 4, "NG"), on("Account", "Galaxy S", 3, ""));
        List<SummaryRow> rows = TestFigures.summary(Map.of(1L, cases), config);
        assertThat(rows).extracting(SummaryRow::device, SummaryRow::items).containsExactly(
                tuple("iPhone Max", List.of(0)),
                tuple("Galaxy S", List.of(0, 1, 2)));
    }

    @Test
    void summaryListsNoItemsWhenTotalItemIsOff() throws Exception {
        var m = new ObjectMapper();
        ObjectNode json = (ObjectNode) m.readTree(TestingConfig.defaultJson(TestingConfig.RESULT_STATUS));
        json.put("show_total_item", false);
        var off = TestingConfig.of(Map.of(TestingConfig.RESULT_STATUS, json.toString()));
        assertThat(off.statuses().showTotalItem()).isFalse();
        assertThat(config.statuses().showTotalItem()).isTrue();
        assertThat(TestFigures.summary(Map.of(1L, List.of(on("Login", "iPhone Max", 3, "OK"))), off))
                .allSatisfy(r -> assertThat(r.items()).isEmpty());
    }

    @Test
    void totalItemIsOnWhenTheSavedConfigPredatesIt() throws Exception {
        var m = new ObjectMapper();
        ObjectNode json = (ObjectNode) m.readTree(TestingConfig.defaultJson(TestingConfig.RESULT_STATUS));
        json.remove("show_total_item");
        assertThat(ResultStatuses.parse(json.toString()).showTotalItem()).isTrue();
        json.put("show_total_item", "yes");
        assertThatThrownBy(() -> ResultStatuses.parse(json.toString()))
                .isInstanceOf(RuleError.class).hasMessageContaining("show_total_item");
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
                tc(9, "FPT", "OK", "2026-10-08", "an"), tc(7, "FPT", "OK", null, "an"), tc(8, "FPT", "NG", "2026-10-06", "bo"))), config, "2026-10-07");
        assertThat(rows).containsExactly(
                new DailyRow(1, "iPhone Max", "2026-10-05", "an", Map.of("OK", 2, "Cancel", 1), 2),
                new DailyRow(1, "iPhone Max", "2026-10-06", "bo", Map.of("NG", 1), 1));
    }

    static TestCase why(TestCase tc, String ticket, String note) {
        return new TestCase(tc.sheet(), tc.device(), tc.row(), tc.caseNo(), tc.scope(), tc.result(), tc.testDate(), tc.pic(), ticket, note);
    }

    boolean missing(TestCase tc) {
        return TestFigures.missingData(tc, config.statuses().classify(tc.result(), tc.pic()), config.statuses(), "2026-10-07");
    }

    @Test
    void missingDataFollowsTheStatusRules() {
        // OK needs a Test date (not after today) and a PIC.
        assertThat(missing(tc(1, "FPT", "OK", "2026-10-07", "an"))).isFalse();
        assertThat(missing(tc(2, "FPT", "OK", null, "an"))).isTrue();
        assertThat(missing(tc(3, "FPT", "OK", "2026-10-08", "an"))).isTrue();
        assertThat(missing(tc(4, "FPT", "OK", "2026-10-07", ""))).isTrue();
        // NG, NG-OK, Pending and Cancel with a PIC also need a Ticket ID or a Note: one is enough.
        assertThat(missing(tc(5, "FPT", "NG", "2026-10-07", "an"))).isTrue();
        assertThat(missing(why(tc(6, "FPT", "NG", "2026-10-07", "an"), "T-1", ""))).isFalse();
        assertThat(missing(why(tc(7, "FPT", "保留", "2026-10-07", "an"), "", "why"))).isFalse();
        assertThat(missing(why(tc(8, "FPT", "対象外", null, "an"), "T-1", ""))).isTrue();
        // Cancel without a PIC is OOS: it needs a Ticket ID or a Note only.
        assertThat(missing(tc(9, "FPT", "対象外", null, ""))).isTrue();
        assertThat(missing(why(tc(10, "FPT", "対象外", null, ""), "", "out of scope"))).isFalse();
        // No result: nothing to fill yet.
        assertThat(missing(tc(11, "FPT", "", null, ""))).isFalse();
    }

    @Test
    void functionCountsAreInScopeOnly() {
        FileCounts c = TestFigures.functionCounts(List.of(tc(3, "FPT", "OK", null, "an"), tc(4, "FPT", "NG", null, "an"),
                tc(5, "FPT", "", null, ""), tc(6, "FPT", "保留", null, "an"), tc(7, "JP", "OK", null, "an"),
                tc(8, "FPT", "対象外", null, ""), tc(9, "FPT", "対象外", null, "an")), config);
        // A Cancel is worked but not an issue on the chip; the issues are by status, in config order.
        assertThat(c).isEqualTo(new FileCounts(5, 3, Map.of("NG", 1, "Pending", 1)));
        assertThat(c.issues().keySet()).containsExactly("NG", "Pending");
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
                tc(4, "FPT", "NG", "2026-10-05", "an"))), custom, "2026-10-07").getFirst();
        assertThat(day.counts()).containsEntry("OK", 1);
        assertThat(day.executed()).isOne();
    }
}
