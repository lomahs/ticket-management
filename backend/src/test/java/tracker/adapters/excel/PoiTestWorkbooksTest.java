package tracker.adapters.excel;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static tracker.TestWorkbookFiles.row;
import static tracker.TestWorkbookFiles.twoDeviceSheet;
import static tracker.TestWorkbookFiles.workbook;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import tracker.application.ports.TestWorkbooks;
import tracker.application.ports.TestWorkbooks.Operation;
import tracker.domain.testing.ToolIssue;
import tracker.domain.testing.ToolIssue.Code;
import tracker.domain.testing.SheetConfig;
import tracker.domain.testing.SheetLabels;
import tracker.domain.testing.SheetReport;
import tracker.domain.testing.SheetReport.Check;
import tracker.domain.testing.SheetReport.Reason;
import tracker.domain.testing.SheetReport.State;
import tracker.domain.testing.TestCase;
import tracker.domain.testing.TestingConfig;
import tracker.domain.testing.ToolDataDiff;

class PoiTestWorkbooksTest {
    private final PoiTestWorkbooks workbooks = new PoiTestWorkbooks();
    private final TestingConfig config = TestingConfig.defaults();

    @TempDir
    Path dir;

    private static final List<Object> IPHONE_BLOCK = row("Login", "iPhone", 3, 6, "A", "B", "C", "D", "E", "F", "G");
    private static final List<Object> IPAD_BLOCK = row("Login", "iPad", 3, 6, "A", "B", "H", "I", "J", "K", "L");

    private Path sampleWithToolData() {
        return workbook()
                .sheet("Login", twoDeviceSheet(List.of(
                        row(1, "FPT", "OK", "2026-10-05", "an", null, null, "NG", "2026-10-06", "bo", "PAY-9", "bad"),
                        row(null, null, "Group title"),
                        row(2, "FPT", "保留", null, "an", null, null, null, null, null, null, null),
                        row(3, "JP", "対象外", null, null, null, null, "OK", null, "bo", null, null))))
                .toolData(List.of(IPHONE_BLOCK, IPAD_BLOCK))
                .write(dir, "TC_A.xlsx");
    }

    private static List<List<Object>> wrongOrderSheet() {
        return List.of(row(null, null, "iPhone"),
                row("No.", "担当者", "結果", "確認者", "確認日", "Ticket", "Note"),
                row(1, "FPT", "OK", "an", "2026-12-20", "ABC-1", "Done"));
    }

    @Test
    void wrongOrderFailsCreateWithoutWriting() throws IOException {
        Path file = workbook().sheet("Login", wrongOrderSheet()).write(dir, "order.xlsx");
        byte[] before = Files.readAllBytes(file);

        var report = workbooks.toolData(file, config.labels(), Operation.CREATE);

        assertThat(report.issues()).extracting(ToolIssue::code).containsExactly(Code.RESULT_COLUMNS_ORDER);
        assertThat(report.sheets()).singleElement().satisfies(sheet -> {
            assertThat(sheet.blocks()).hasSize(1);
            assertThat(sheet.errors()).isEqualTo(1);
            var order = sheet.blocks().getFirst().order();
            assertThat(order.reason()).isEqualTo(Reason.WRONG_ORDER);
            assertThat(order.cells()).extracting(ToolIssue.SheetCell::ref).containsExactly("C2", "D2", "E2", "F2", "G2");
            assertThat(report.issues()).containsExactly(ToolIssue.order("Login", "iPhone", 2, order.cells()));
        });
        assertThat(Files.readAllBytes(file)).isEqualTo(before);
    }

    @Test
    void ignoresTicketAndNoteBeforeBlocksAndAllowsGapsAcrossZ() {
        var row = new ArrayList<>(Collections.nCopies(24, ""));
        row.addAll(List.of("Ticket", "Note", "結果", "Other", "確認日", "", "確認者", "Ticket ID", "Note 1"));
        var names = new ArrayList<>(Collections.nCopies(26, ""));
        names.add("iPhone");
        var layout = LayoutDetection.detect("Login", List.of(
                List.of("No.", "担当者", "Ticket", "Note"), names, row, List.of("1", "FPT")), config.labels(), true);
        assertThat(layout.issues()).isEmpty();
        assertThat(layout.blocks()).containsExactly(new SheetConfig("Login", "iPhone", 4, 4,
                "A", "B", "AA", "AC", "AE", "AF", "AG"));
        assertThat(layout.report().result().ref()).isEqualTo("AA3:AG3");
        assertThat(LayoutDetection.detect("History", List.of(List.of("No.", "Ticket", "Note")), config.labels(), false)
                .candidate()).isFalse();
    }

    @Test
    void repeatedTicketAndNoteCloseBlocksAndOnlyTheSecondDeviceHasWrongOrder() {
        for (String first : List.of("確認者", "確認日")) {
            String other = first.equals("確認者") ? "確認日" : "確認者";
            for (String repeat : List.of("Ticket", "Note")) {
                var layout = LayoutDetection.detect("Login", List.of(
                        List.of("", "", "iPhone", "", "", "", "", "Other", "iPad"),
                        List.of("No.", "担当者", "結果", "確認日", "確認者", "Ticket", "Note", repeat,
                                first, "結果", other, "Ticket", "Note")), config.labels(), true);
                assertThat(layout.issues()).extracting(ToolIssue::code).containsExactly(Code.RESULT_COLUMNS_ORDER);
                assertThat(layout.issues().getFirst().device()).isEqualTo("iPad");
                assertThat(layout.blocks()).extracting(SheetConfig::resultCol).containsExactly("C", "J");
                assertThat(layout.report().blocks()).extracting(b -> b.order().state()).containsExactly(State.OK, State.NG);
            }
        }
    }

    @Test
    void forceCreatePreservesActualMappingsAndCheckStillReportsOrder() throws IOException {
        Path file = workbook().sheet("Login", wrongOrderSheet()).write(dir, "order.xlsx");
        workbooks.toolData(file, config.labels(), Operation.CREATE, true, true);
        var read = workbooks.read(file);
        assertThat(read.blocks()).containsExactly(new SheetConfig("Login", "iPhone", 3, 3, "A", "B", "C", "E", "D", "F", "G"));
        assertThat(read.cases()).containsExactly(new TestCase("Login", "iPhone", 3, "1", "FPT", "OK", "2026-12-20", "an", "ABC-1", "Done"));
        byte[] before = Files.readAllBytes(file);
        var check = workbooks.toolData(file, config.labels(), Operation.CHECK, true, true);
        assertThat(check.issues()).extracting(ToolIssue::code).containsExactly(Code.RESULT_COLUMNS_ORDER);
        assertThat(check.differences()).isEmpty();
        assertThat(Files.readAllBytes(file)).isEqualTo(before);
        assertThat(workbooks.planClear(file, config, Set.of()).rows()).isOne();
    }

    @Test
    void forceCannotBypassMissingColumnsOrDuplicates() throws IOException {
        var incomplete = twoDeviceSheet(List.of(row(1, "FPT")));
        incomplete.get(1).set(11, null);
        var duplicate = twoDeviceSheet(List.of(row(1, "FPT")));
        duplicate.getFirst().set(7, "iPhone");
        Collections.swap(duplicate.get(1), 3, 4);
        Path file = workbook().sheet("Login", wrongOrderSheet()).sheet("Search", incomplete)
                .sheet("Other", duplicate).write(dir, "mixed.xlsx");
        byte[] before = Files.readAllBytes(file);
        var report = workbooks.toolData(file, config.labels(), Operation.CREATE, true, true);
        assertThat(report.issues()).extracting(ToolIssue::code).containsExactly(Code.RESULT_COLUMNS_ORDER,
                Code.RESULT_COLUMNS_MISSING, Code.RESULT_COLUMNS_ORDER, Code.DUPLICATE_BLOCK);
        assertThat(report.sheets().getLast().blocks().getFirst().order().reason()).isEqualTo(Reason.WRONG_ORDER);
        assertThat(Files.readAllBytes(file)).isEqualTo(before);
    }

    @Test
    void unmanagedCreateIgnoresHistoryAndAcceptsResultLabelsOnTheNextRow() {
        var file = workbook()
                .sheet("History", List.of(row("No.", "Date", "Content"), row(1, "2026-10-07", "Initial revision")))
                .sheet("Login", List.of(row(null, "iPhone"), row("No."),
                        row(null, "結果", "確認日", "確認者", "Ticket", "Note"), row(1, "OK")))
                .write(dir, "with-history.xlsx");

        var created = workbooks.toolData(file, config.labels(), Operation.CREATE, false);
        assertThat(created.issues()).isEmpty();
        assertThat(created.blocks()).extracting(SheetConfig::sheet).containsExactly("Login");
        assertThat(workbooks.read(file, false).cases()).hasSize(1);
    }

    @Test
    void unmanagedCandidatesStillReportMissingDevicesAndColumnsForConfiguredLabels() {
        var labels = SheetLabels.parse(config.labels().json().replace("Note", "Remarks"));
        var missingDevice = LayoutDetection.detect("Login", List.of(List.of("No", "結果", "Remarks (optional)")), labels, false);
        assertThat(missingDevice.issues()).extracting(ToolIssue::code).containsExactly(Code.DEVICE_MISSING);
        var oneLabel = LayoutDetection.detect("Login", List.of(List.of("", "iPhone"), List.of("No.", "Remarks")), labels, false);
        assertThat(oneLabel.candidate()).isFalse();
        var incomplete = LayoutDetection.detect("Login", List.of(List.of("", "iPhone"), List.of("No."), List.of("", "結果", "Remarks")), labels, false);
        assertThat(incomplete.issues()).extracting(ToolIssue::code).containsExactly(Code.RESULT_COLUMNS_MISSING);
        assertThat(LayoutDetection.detect("History", List.of(List.of("No.", "Note")), labels, false).candidate()).isFalse();
    }

    @Test
    void unmanagedWorkbookCreatesReadsAndChecksWithoutScope() {
        Path file = workbook().sheet("Login", List.of(
                row(null, "iPhone", null, null, null, null, "iPad"),
                row("No.", "結果", "確認日", "確認者", "Ticket", "Note", "結果", "確認日", "確認者", "Ticket", "Note"),
                row(1, "OK"), row(null, "Group title"), row("TC-2"), row(3))).write(dir, "no-scope.xlsx");
        var created = workbooks.toolData(file, config.labels(), Operation.CREATE, false);
        assertThat(created.issues()).isEmpty();
        assertThat(created.blocks()).hasSize(2).allMatch(block -> block.scopeCol().isEmpty());
        var read = workbooks.read(file, false);
        assertThat(read.cases()).extracting(TestCase::caseNo).containsExactly("1", "TC-2", "3", "1", "TC-2", "3");
        assertThat(read.cases()).allMatch(c -> c.scope().isEmpty());
        var check = workbooks.toolData(file, config.labels(), Operation.CHECK, false);
        assertThat(check.issues()).isEmpty();
        assertThat(check.differences()).isEmpty();
        // The group title sits in a result column, but has no case number.
        assertThat(workbooks.planClear(file, TestingConfig.of(java.util.Map.of(), false), Set.of()).rows()).isOne();
    }

    @Test
    void unmanagedCheckIgnoresMissingBlankInvalidAndExistingScopeMappings() throws IOException {
        for (String mapping : List.of("missing", "", "?", "ZZZ", "B")) {
            var header = new ArrayList<Object>(SheetConfig.COLUMNS);
            if (mapping.equals("missing")) header.set(5, "unused");
            var block = new ArrayList<>(IPHONE_BLOCK);
            block.set(5, mapping);
            var sheet = twoDeviceSheet(List.of(row(1, "JP", "OK"), row(2), row(3), row(4)));
            sheet.getFirst().set(7, null);
            sheet.set(1, row("No.", "担当者", "結果", "確認日", "確認者", "チケット", "備考"));
            var file = workbook().sheet("Login", sheet).sheet("TOOL_DATA", List.of(header, block)).write(dir, "ignored.xlsx");
            byte[] before = Files.readAllBytes(file);
            var read = workbooks.read(file, false);
            assertThat(read.cases()).hasSize(4);
            assertThat(read.cases().getFirst().scope()).isEqualTo(mapping.equals("B") ? "JP" : "");
            for (Operation op : List.of(Operation.CHECK, Operation.UPDATE)) {
                var report = workbooks.toolData(file, config.labels(), op, false);
                assertThat(report.issues()).isEmpty();
                assertThat(report.differences()).isEmpty();
            }
            assertThat(Files.readAllBytes(file)).isEqualTo(before);
            var unmanaged = TestingConfig.of(java.util.Map.of(), false);
            var preview = workbooks.planClear(file, unmanaged, Set.of());
            assertThat(preview.rows()).isOne();
            workbooks.applyClear(file, unmanaged, Set.of(), preview.token());
            assertThat(workbooks.read(file, false).cases().getFirst().result()).isEmpty();
        }
    }

    @Test
    void unmanagedUpdatePreservesExistingScopeAndHeaderIssuesNameOnlyRequiredLabels() {
        var file = workbook().sheet("Login", twoDeviceSheet(List.of(row(1, "JP"))))
                .toolData(List.of(IPHONE_BLOCK, IPAD_BLOCK)).write(dir, "update.xlsx");
        var report = workbooks.toolData(file, config.labels(), Operation.UPDATE, false);
        assertThat(report.differences()).extracting(ToolIssue::field).containsExactly("end_row", "end_row");
        assertThat(workbooks.read(file).cases()).hasSize(2).allMatch(c -> c.scope().equals("JP"));
        var history = workbook().sheet("History", List.of(row("Title"))).write(dir, "history.xlsx");
        var issue = workbooks.toolData(history, config.labels(), Operation.CREATE, false).issues().getFirst();
        assertThat(issue.code()).isEqualTo(Code.NO_TEST_SHEET);
        assertThat(issue.labels()).containsOnlyKeys("test_no_col");
    }

    @Test
    void readsCasesOfEveryBlockAndSkipsRowsWithoutScope() {
        TestWorkbooks.Read read = workbooks.read(sampleWithToolData());
        assertThat(read.hasToolData()).isTrue();
        assertThat(read.blocks()).hasSize(2);
        assertThat(read.cases()).hasSize(6);
        TestCase first = read.cases().get(0);
        assertThat(first).isEqualTo(new TestCase("Login", "iPhone", 3, "1", "FPT", "OK", "2026-10-05", "an", "", ""));
        assertThat(read.cases()).filteredOn(c -> c.device().equals("iPad") && c.row() == 3)
                .singleElement().extracting(TestCase::ticketId).isEqualTo("PAY-9");
    }

    @Test
    void aTextNoFamilyWordMatchesOnTheDeviceRowIsAnInvalidDeviceName() {
        List<List<Object>> rows = List.of(
                row("Login test", null, "iPhone", null, null, null, null, "Android"),
                row("No.", "担当者", "結果", "確認日", "確認者", "チケット", "備考", "結果", "確認日", "確認者", "チケット", "備考"),
                row(1, "FPT", "OK", null, null, null, null, "NG"));
        Path file = workbook().sheet("Login", rows).write(dir, "TC_O.xlsx");

        TestWorkbooks.Detection created = workbooks.toolData(file, config.labels(), Operation.CREATE);

        assertThat(created.issues()).extracting(ToolIssue::code).containsExactly(Code.DEVICE_INVALID);
        assertThat(created.issues().getFirst().cells()).containsExactly(new ToolIssue.SheetCell("H1", "Android"));
        assertThat(created.issues().getFirst().keywords()).containsExactly("iPhone", "iPad");
    }

    @Test
    void aBlockWithNothingOnTheDeviceRowHasNoDeviceToTest() {
        List<List<Object>> rows = List.of(
                row(null, null, "iPhone"),
                row("No.", "担当者", "結果", "確認日", "確認者", "チケット", "備考", "結果", "確認日", "確認者", "チケット", "備考"),
                row(1, "FPT", "OK"));
        Path file = workbook().sheet("Login", rows).write(dir, "TC_E.xlsx");

        TestWorkbooks.Detection created = workbooks.toolData(file, config.labels(), Operation.CREATE);

        assertThat(created.issues()).isEmpty();
        assertThat(created.blocks()).extracting(SheetConfig::device).containsExactly("iPhone");
    }

    @Test
    void twoDeviceNamesOverOneBlockAreAnError() {
        List<List<Object>> rows = List.of(
                row(null, null, "iPhone", null, "iPad"),
                row("No.", "担当者", "結果", "確認日", "確認者", "チケット", "備考"),
                row(1, "FPT", "OK"));
        Path file = workbook().sheet("Login", rows).write(dir, "TC_2.xlsx");

        TestWorkbooks.Detection created = workbooks.toolData(file, config.labels(), Operation.CREATE);

        assertThat(created.blocks()).isEmpty();
        assertThat(created.issues()).extracting(ToolIssue::code).containsExactly(Code.DEVICE_MANY);
        assertThat(created.sheets().getFirst().blocks().getFirst().columns()).isEmpty();
        assertThat(created.sheets().getFirst().errors()).isOne();
        assertThat(created.issues().getFirst().cells())
                .containsExactly(new ToolIssue.SheetCell("C1", "iPhone"), new ToolIssue.SheetCell("E1", "iPad"));
    }

    @Test
    void withoutAFamilyWordAboveTheResultColumnsTheDeviceIsMissingAndTheNearestCellsAreNamed() {
        List<List<Object>> rows = List.of(
                row(null, null, "Android"),
                row("No.", "担当者", "結果", "確認日", "確認者", "チケット", "備考"),
                row(1, "FPT", "OK"));
        Path file = workbook().sheet("Login", rows).write(dir, "TC_A.xlsx");

        TestWorkbooks.Detection created = workbooks.toolData(file, config.labels(), Operation.CREATE);

        assertThat(created.blocks()).isEmpty();
        assertThat(created.issues()).extracting(ToolIssue::code).containsExactly(Code.DEVICE_MISSING);
        assertThat(created.issues().getFirst().cells()).containsExactly(new ToolIssue.SheetCell("C1", "Android"));
    }

    @Test
    void theRowSetInSheetLabelsIsTheDeviceRowWhenAFamilyWordIsOnIt() {
        SheetLabels three = SheetLabels.parse(TestingConfig.defaultJson(TestingConfig.SHEET_LABELS)
                .replaceFirst("\"device_row_window\": 1", "\"device_row_window\": 3"));
        List<List<Object>> rows = List.of(
                row(null, null, "iPad"),
                row(null, null, "Note"),
                row(null, null, "iPhone 15 on the left"),
                row("No.", "担当者", "結果", "確認日", "確認者", "チケット", "備考"),
                row(1, "FPT", "OK"));
        assertThat(workbooks.toolData(workbook().sheet("Login", rows).write(dir, "TC_W3.xlsx"), three, Operation.CREATE).blocks())
                .extracting(SheetConfig::device).containsExactly("iPad");
        assertThat(workbooks.toolData(workbook().sheet("Login", rows).write(dir, "TC_W1.xlsx"), config.labels(), Operation.CREATE).blocks())
                .extracting(SheetConfig::device)
                .containsExactly("iPhone 15 on the left");
    }

    @Test
    void theResultHeaderWinsOverAnEarlierNumberAndScopeRow() {
        List<List<Object>> rows = List.of(
                row(null, null, null, "iPhone"),
                row("No.", "担当者", "備考 for the whole test"),
                row(), row(),
                row("No.", "担当者", "iPhone notes", "iPhone"),
                row(null, null, null, "結果", "確認日", "確認者", "チケット", "備考"),
                row(1, "FPT", "x", "OK"));
        Path file = workbook().sheet("Login", rows).write(dir, "TC_R.xlsx");

        TestWorkbooks.Detection created = workbooks.toolData(file, config.labels(), Operation.CREATE);

        assertThat(created.issues()).isEmpty();
        assertThat(created.blocks()).containsExactly(new SheetConfig("Login", "iPhone", 7, 7, "A", "B", "D", "E", "F", "G", "H"));
    }

    @Test
    void aDeviceNameFartherAboveThanTheWindowIsStillFoundByItsWord() {
        List<List<Object>> rows = new ArrayList<>();
        rows.add(row("Login", null, "iPhone", null, null, null, null, "iPad"));
        for (int i = 0; i < 8; i++) rows.add(row("note " + i));
        rows.add(row("No.", "担当者", "結果", "確認日", "確認者", "チケット", "備考", "結果", "確認日", "確認者", "チケット", "備考"));
        rows.add(row(1, "FPT", "OK"));
        Path file = workbook().sheet("Login", rows).write(dir, "TC_F.xlsx");

        TestWorkbooks.Detection created = workbooks.toolData(file, config.labels(), Operation.CREATE);

        assertThat(created.issues()).isEmpty();
        assertThat(created.blocks()).extracting(SheetConfig::device).containsExactly("iPhone", "iPad");
        assertThat(created.blocks()).extracting(SheetConfig::startRow).containsOnly(11);
    }

    @Test
    void deviceNamesAreReadOnlyOverTheResultColumnsSoASideAreaWithMoreDeviceWordsIsNotABlock() {
        List<List<Object>> rows = List.of(
                row("Login", null, null, null, null, null, null, null, "iPhone", "iPad", "iPhone", "iPad"),
                row(null, null, "iPhone", null, null, null, null, null, "x", "x", "x", "x"),
                row("No.", "担当者", "結果", "確認日", "確認者", "チケット", "備考"),
                row(1, "FPT", "OK"));
        Path file = workbook().sheet("Logout", rows).write(dir, "TC_S.xlsx");

        TestWorkbooks.Detection created = workbooks.toolData(file, config.labels(), Operation.CREATE);

        assertThat(created.issues()).isEmpty();
        assertThat(created.blocks()).containsExactly(new SheetConfig("Logout", "iPhone", 4, 4, "A", "B", "C", "D", "E", "F", "G"));
    }

    @Test
    void aDeviceNameMergedFromLeftOfItsResultColumnsStillNamesThem() {
        List<List<Object>> rows = List.of(
                row(null, null, "iPhone", null, null, null, null, null, "iPad"),
                row("No.", "担当者", "Content", "結果", "確認日", "確認者", "チケット", "備考", "結果", "確認日", "確認者", "チケット", "備考"),
                row(1, "FPT", "text", "OK"));
        Path file = workbook().sheet("Login", rows).merge("Login", "C1:H1").merge("Login", "I1:M1").write(dir, "TC_M.xlsx");

        TestWorkbooks.Detection created = workbooks.toolData(file, config.labels(), Operation.CREATE);

        assertThat(created.issues()).isEmpty();
        assertThat(created.blocks()).extracting(SheetConfig::device, SheetConfig::resultCol)
                .containsExactly(org.assertj.core.groups.Tuple.tuple("iPhone", "D"), org.assertj.core.groups.Tuple.tuple("iPad", "I"));
    }

    @Test
    void aSheetHasOneHeaderAndALaterNumberLabelIsNotASecondTable() {
        List<List<Object>> rows = new ArrayList<>(twoDeviceSheet(List.of(row(1, "FPT", "OK"))));
        rows.add(row("No.", "担当者", "結果", "確認日", "確認者", "チケット", "備考"));
        rows.add(row(2, "FPT", "OK"));
        Path file = workbook().sheet("Login", rows).write(dir, "TC_G.xlsx");

        TestWorkbooks.Detection created = workbooks.toolData(file, config.labels(), Operation.CREATE);

        assertThat(created.issues()).isEmpty();
        assertThat(created.blocks()).extracting(SheetConfig::device).containsExactly("iPhone", "iPad");
    }

    @Test
    void theSearchFartherUpForADeviceGoesUpToTheFirstRow() {
        List<List<Object>> rows = new ArrayList<>();
        rows.add(row(null, "iPhone"));
        rows.add(row("No.", "Date", "Content"));
        for (int i = 0; i < 8; i++) rows.add(row("note " + i));
        rows.add(row("No.", "結果", "確認日", "確認者", "Ticket", "Note"));
        rows.add(row(1, "OK"));

        var layout = LayoutDetection.detect("Login", rows.stream().map(PoiTestWorkbooksTest::text).toList(), config.labels(), false);

        assertThat(layout.issues()).isEmpty();
        assertThat(layout.blocks()).extracting(SheetConfig::device).containsExactly("iPhone");
    }

    @Test
    void scopeAndResultColumnsWithinTwoRowsOfTheTestNumberAndCasesStartBelowTheLowestOfThem() {
        List<List<Object>> rows = List.of(
                row("Login"), row(), row(), row(),
                row(null, "担当者"),
                row("No."),
                row(null, null, "iPhone", null, null, null, null, "iPad"),
                row(null, null, "結果", "確認日", "確認者", "チケット", "備考", "結果", "確認日", "確認者", "チケット", "備考"),
                row(1, "FPT", "OK"),
                row(2, "JP"));
        Path file = workbook().sheet("Login", rows).write(dir, "TC_R.xlsx");

        TestWorkbooks.Detection created = workbooks.toolData(file, config.labels(), Operation.CREATE);

        assertThat(created.issues()).isEmpty();
        assertThat(created.blocks()).containsExactly(
                new SheetConfig("Login", "iPhone", 9, 10, "A", "B", "C", "D", "E", "F", "G"),
                new SheetConfig("Login", "iPad", 9, 10, "A", "B", "H", "I", "J", "K", "L"));
    }

    @Test
    void deviceNamesOnTheTestNumberRowAreFoundAboveTheResultColumns() {
        List<List<Object>> rows = List.of(
                row("No.", "担当者", "iPhone", null, null, null, null, "iPad"),
                row(null, null, "結果", "確認日", "確認者", "チケット", "備考", "結果", "確認日", "確認者", "チケット", "備考"),
                row(1, "FPT", "OK"));
        Path file = workbook().sheet("Login", rows).write(dir, "TC_S.xlsx");

        TestWorkbooks.Detection created = workbooks.toolData(file, config.labels(), Operation.CREATE);

        assertThat(created.issues()).isEmpty();
        assertThat(created.blocks()).extracting(SheetConfig::device).containsExactly("iPhone", "iPad");
        assertThat(created.blocks()).extracting(SheetConfig::startRow).containsOnly(3);
    }

    @Test
    void theFiveResultColumnsOfADeviceMustShareOneRow() {
        List<List<Object>> rows = List.of(
                row(null, null, "iPhone"),
                row("No.", "担当者", "結果", "確認日", "確認者"),
                row(null, null, null, null, null, "チケット", "備考"),
                row(1, "FPT", "OK"));

        var layout = LayoutDetection.detect("Login", rows.stream().map(PoiTestWorkbooksTest::text).toList(), config.labels(), true);

        assertThat(layout.issues()).extracting(ToolIssue::code).containsExactly(Code.RESULT_COLUMNS_MISSING);
    }

    private static List<String> text(List<Object> row) {
        return row.stream().map(v -> v == null ? "" : String.valueOf(v)).toList();
    }

    @Test
    void aTestNumberMergedOverTwoRowsFindsTheScopeOnTheRowBelow() {
        List<List<Object>> rows = List.of(
                row(null, null, "iPhone", null, null, null, null, "iPad"),
                row("No.", null, "結果", "確認日", "確認者", "チケット", "備考", "結果", "確認日", "確認者", "チケット", "備考"),
                row(null, "担当者"),
                row(1, "FPT", "OK"),
                row(2, "JP"));
        Path file = workbook().sheet("Login", rows).merge("Login", "A2:A3").write(dir, "TC_M.xlsx");

        TestWorkbooks.Detection created = workbooks.toolData(file, config.labels(), Operation.CREATE);

        assertThat(created.issues()).isEmpty();
        assertThat(created.blocks()).containsExactly(
                new SheetConfig("Login", "iPhone", 4, 5, "A", "B", "C", "D", "E", "F", "G"),
                new SheetConfig("Login", "iPad", 4, 5, "A", "B", "H", "I", "J", "K", "L"));
        assertThat(workbooks.read(file).cases()).hasSize(4);
    }

    @Test
    void detectsTheLayoutFromTheLabels() {
        Path file = workbook().sheet("Login", twoDeviceSheet(List.of(
                row(1, "FPT", "OK"), row(2, "FPT"), row(3, "JP")))).write(dir, "TC_B.xlsx");
        List<SheetConfig> detected = workbooks.toolData(file, config.labels(), Operation.CREATE).blocks();
        assertThat(detected).containsExactly(
                new SheetConfig("Login", "iPhone", 3, 5, "A", "B", "C", "D", "E", "F", "G"),
                new SheetConfig("Login", "iPad", 3, 5, "A", "B", "H", "I", "J", "K", "L"));
        assertThat(workbooks.read(file).hasToolData()).isTrue();
    }

    @Test
    void writeToolDataThenReadGivesTheDetectedBlocks() {
        Path file = workbook().sheet("Login", twoDeviceSheet(List.of(
                row(1, "FPT", "OK"), row(2, "FPT", "NG")))).write(dir, "TC_C.xlsx");
        List<SheetConfig> detected = workbooks.toolData(file, config.labels(), Operation.CREATE).blocks();
        TestWorkbooks.Read read = workbooks.read(file);
        assertThat(read.hasToolData()).isTrue();
        assertThat(read.blocks()).isEqualTo(detected);
        assertThat(read.cases()).hasSize(4);
    }

    @Test
    void sheetCaseIsIgnoredButDeviceCaseMatters() {
        var stored = new SheetConfig("login", "iPhone", 3, 6, "A", "B", "C", "D", "E", "F", "G");
        var found = new SheetConfig("Login", "iPhone", 3, 6, "A", "B", "C", "D", "E", "F", "G");
        var renamed = new SheetConfig("Login", "iphone", 3, 6, "A", "B", "C", "D", "E", "F", "G");
        assertThat(ToolDataDiff.diff(List.of(stored), List.of(found), Set.of("Login"))).isEmpty();
        assertThat(ToolDataDiff.diff(List.of(stored), List.of(renamed), Set.of("Login")))
                .extracting(ToolIssue::code).containsExactly(Code.BLOCK_REMOVED, Code.BLOCK_ADDED);
        assertThat(ToolDataDiff.duplicates(List.of(stored, found, renamed)))
                .containsExactly(ToolIssue.block(Code.DUPLICATE_BLOCK, "Login", "iPhone"));
    }

    @Test
    void diffReportsChangedFieldsAndMissingBlocks() {
        SheetConfig iphone = new SheetConfig("Login", "iPhone", 3, 6, "A", "B", "C", "D", "E", "F", "G");
        SheetConfig ipad = new SheetConfig("Login", "iPad", 3, 6, "A", "B", "H", "I", "J", "K", "L");
        SheetConfig moved = new SheetConfig("Login", "iPhone", 3, 6, "A", "B", "D", "D", "E", "F", "G");
        SheetConfig added = new SheetConfig("Pay", "iPhone", 3, 9, "A", "B", "C", "D", "E", "F", "G");
        assertThat(ToolDataDiff.diff(List.of(iphone, ipad), List.of(moved, added), Set.of("Login", "Pay"))).containsExactly(
                ToolIssue.changed(iphone, moved, "result_col"),
                ToolIssue.block(Code.BLOCK_REMOVED, "Login", "iPad"),
                ToolIssue.block(Code.BLOCK_ADDED, "Pay", "iPhone"));
        assertThat(ToolDataDiff.diff(List.of(iphone), List.of(iphone), Set.of("Login"))).isEmpty();
    }

    @Test
    void onlyPairedHeadersQualifyAndExpectedSheetsCannotSilentlyDisappear() throws IOException {
        var cover = List.of(row("No."), row("担当者", "No"));
        var noCases = workbook().sheet("History", cover).write(dir, "cover.xlsx");
        var report = workbooks.toolData(noCases, config.labels(), Operation.CREATE);
        assertThat(report.issues()).containsExactly(ToolIssue.header(null, config.labels(), true));
        assertThat(workbooks.toolData(noCases, config.labels(), Operation.CHECK).issues())
                .containsExactly(ToolIssue.failure(Code.TOOL_DATA_MISSING, null));

        var book = workbook().sheet("Login", cover).sheet("Search", twoDeviceSheet(List.of(row(1, "FPT"))));
        Path file = book.write(dir, "cases.xlsx");
        assertThat(workbooks.toolData(file, config.labels(), Operation.CREATE).issues()).isEmpty();
        assertThat(workbooks.read(file).blocks()).extracting(SheetConfig::sheet).containsExactly("Search", "Search");

        book.toolData(List.of(IPHONE_BLOCK)).write(dir, "cases.xlsx");
        byte[] before = Files.readAllBytes(file);
        for (Operation op : List.of(Operation.CHECK, Operation.UPDATE)) {
            var invalid = workbooks.toolData(file, config.labels(), op);
            assertThat(invalid.issues()).containsExactly(ToolIssue.header("Login", config.labels(), true));
            assertThat(invalid.differences()).isEmpty();
            assertThat(Files.readAllBytes(file)).isEqualTo(before);
        }
    }

    @Test
    void checkReportsObsoleteEntriesAndUpdateOnlyRemovesThemForACompleteLayout() throws IOException {
        var gone = row("Gone", "iPhone", 3, 6, "A", "B", "C", "D", "E", "F", "G");
        var rows = twoDeviceSheet(List.of(row(1, "FPT")));
        rows.getFirst().set(7, null);
        rows.set(1, row("No.", "担当者", "結果", "確認日", "確認者", "チケット", "備考"));
        var book = workbook().sheet("Login", rows).toolData(List.of(IPHONE_BLOCK, IPAD_BLOCK, gone));
        Path file = book.write(dir, "changed.xlsx");
        byte[] before = Files.readAllBytes(file);
        var check = workbooks.toolData(file, config.labels(), Operation.CHECK);
        assertThat(check.differences()).extracting(ToolIssue::code)
                .containsExactly(Code.FIELD_CHANGED, Code.BLOCK_REMOVED, Code.SHEET_REMOVED);
        assertThat(check.sheets()).extracting(SheetReport::sheet).containsExactly("Login", "Gone");
        assertThat(check.sheets().getLast().inWorkbook()).isFalse();
        assertThat(check.sheets().getLast().errors()).isOne();
        assertThat(check.differences().getFirst().toolValue()).isEqualTo("6");
        assertThat(check.differences().getFirst().sheetValue()).isEqualTo("3");
        assertThat(Files.readAllBytes(file)).isEqualTo(before);

        book.sheet("Broken", List.of(row("No.", "担当者"))).write(dir, "changed.xlsx");
        before = Files.readAllBytes(file);
        var invalid = workbooks.toolData(file, config.labels(), Operation.UPDATE);
        assertThat(invalid.issues()).containsExactly(ToolIssue.columns("Broken", null, 1, config.labels().resultColumns()));
        assertThat(Files.readAllBytes(file)).isEqualTo(before);

        book.sheet("Broken", List.of(row("History"))).write(dir, "changed.xlsx");
        workbooks.toolData(file, config.labels(), Operation.UPDATE);
        assertThat(workbooks.read(file).blocks()).extracting(SheetConfig::device).containsExactly("iPhone");
        assertThat(workbooks.toolData(file, config.labels(), Operation.CHECK).differences()).isEmpty();
    }

    @Test
    void updateSkipsAFileCorrectedOutsideTheApp() throws IOException {
        var rows = twoDeviceSheet(List.of(row(1, "FPT")));
        var book = workbook().sheet("Login", rows).toolData(List.of(IPHONE_BLOCK));
        Path file = book.write(dir, "edited.xlsx");
        assertThat(workbooks.toolData(file, config.labels(), Operation.CHECK).differences()).isNotEmpty();
        book.toolData(List.of(row("Login", "iPhone", 3, 3, "A", "B", "C", "D", "E", "F", "G"),
                row("Login", "iPad", 3, 3, "A", "B", "H", "I", "J", "K", "L"))).write(dir, "edited.xlsx");
        byte[] before = Files.readAllBytes(file);
        var result = workbooks.toolData(file, config.labels(), Operation.UPDATE);
        assertThat(result.issues()).isEmpty();
        assertThat(result.differences()).isEmpty();
        assertThat(Files.readAllBytes(file)).isEqualTo(before);
    }

    @Test
    void reportsEveryMissingColumnAndDuplicateIdentities() {
        var rows = twoDeviceSheet(List.of(row(1, "FPT")));
        rows.set(1, row("No", "担当者"));
        var book = workbook().sheet("Login", rows);
        var file = book.write(dir, "columns.xlsx");
        var invalid = workbooks.toolData(file, config.labels(), Operation.CREATE);
        assertThat(invalid.issues()).extracting(ToolIssue::code, ToolIssue::device)
                .containsExactly(org.assertj.core.groups.Tuple.tuple(Code.RESULT_COLUMNS_MISSING, null));
        assertThat(invalid.issues()).allSatisfy(issue -> {
            assertThat(issue.headerRow()).isEqualTo(2);
            assertThat(issue.labels()).isEqualTo(config.labels().resultColumns());
        });

        rows = twoDeviceSheet(List.of(row(1, "FPT")));
        rows.getFirst().set(7, "iPhone");
        book.sheet("Login", rows).write(dir, "columns.xlsx");
        var duplicate = workbooks.toolData(file, config.labels(), Operation.CREATE);
        assertThat(duplicate.issues()).containsExactly(ToolIssue.block(Code.DUPLICATE_BLOCK, "Login", "iPhone"));
        assertThat(duplicate.sheets().getFirst().blocks()).extracting(b -> b.device().reason()).containsExactly(Reason.DUPLICATE, Reason.DUPLICATE);
        book.sheet("Login", twoDeviceSheet(List.of())).toolData(List.of(IPHONE_BLOCK, IPHONE_BLOCK)).write(dir, "columns.xlsx");
        assertThat(workbooks.toolData(file, config.labels(), Operation.UPDATE).issues())
                .containsExactly(ToolIssue.block(Code.DUPLICATE_BLOCK, "Login", "iPhone"));
    }

    @Test
    void usesConfiguredHeaderLimitDeviceWindowAndResultPrefixes() {
        var labels = SheetLabels.parse(config.labels().json().replace("No.", "Number").replace("担当者", "Owner"));
        var grid = new ArrayList<List<String>>(Collections.nCopies(100, List.of()));
        grid.set(93, List.of("", "", "iPhone"));
        grid.set(99, List.of("NUMBER", "Owner"));
        grid.add(List.of("", "", "結果", "確認日", "確認者", "Ticket ID", "Note 1"));
        var layout = LayoutDetection.detect("Login", grid, labels, true);
        assertThat(layout.blocks()).singleElement().satisfies(b -> assertThat(b.noteCol()).isEqualTo("G"));
        grid.set(93, List.of());
        grid.set(92, List.of("", "", "iPhone"));
        assertThat(LayoutDetection.detect("Login", grid, labels, true).blocks()).extracting(SheetConfig::device).containsExactly("iPhone");
        grid.set(92, List.of("", "", "Pixel"));
        assertThat(LayoutDetection.detect("Login", grid, labels, true).issues())
                .containsExactly(ToolIssue.deviceMissing("Login", 100, labels, List.of(new ToolIssue.SheetCell("C93", "Pixel"))));
        grid.addFirst(List.of());
        assertThat(LayoutDetection.detect("Login", grid, labels, true).candidate()).isFalse();
    }

    @Test
    void invalidDetectedSpanIsRejectedBeforeSaving() {
        var grid = new ArrayList<List<String>>();
        grid.add(List.of("", "", "iPhone"));
        grid.add(List.of("No.", "担当者", "結果", "確認日", "確認者", "Ticket", "Note"));
        grid.addAll(Collections.nCopies(100_001, List.of("1", "FPT")));
        var layout = LayoutDetection.detect("Login", grid, config.labels(), true);
        assertThat(layout.issues()).containsExactly(ToolIssue.block(Code.INVALID_DETECTED_RANGE, "Login", "iPhone"));
        assertThat(layout.report().blocks().getFirst().rows().reason()).isEqualTo(Reason.RANGE);
        assertThat(layout.report().errors()).isOne();
    }

    @Test
    void recognizesTrimmedToolSheetAndPreservesParserMessages() {
        var file = workbook().sheet(" tool_data ", List.of(row("No.", "担当者"))).write(dir, "invalid.xlsx");
        assertThat(workbooks.toolData(file, config.labels(), Operation.CREATE).issues())
                .containsExactly(ToolIssue.failure(Code.TOOL_DATA_EXISTS, null));
        assertThat(workbooks.toolData(file, config.labels(), Operation.CHECK).issues())
                .containsExactly(ToolIssue.failure(Code.TOOL_DATA_INVALID, "Missing column 'sheet' in TOOL_DATA"));
    }

    @Test
    void comparesBothRowsAndAllSevenColumnsIncludingTheirValues() {
        var stored = new SheetConfig("Login", "iPhone", 3, 6, "A", "B", "C", "D", "E", "F", "G");
        var found = new SheetConfig("Login", "iPhone", 4, 7, "B", "C", "D", "E", "F", "G", "H");
        var changes = ToolDataDiff.diff(List.of(stored), List.of(found), Set.of("Login"));
        assertThat(changes).extracting(ToolIssue::field).containsExactlyElementsOf(SheetConfig.COLUMNS.subList(2, 11));
        assertThat(changes).allSatisfy(issue -> {
            assertThat(issue.code()).isEqualTo(Code.FIELD_CHANGED);
            assertThat(issue.toolValue()).isEqualTo(stored.get(issue.field()));
            assertThat(issue.sheetValue()).isEqualTo(found.get(issue.field()));
        });
    }

    @Test
    void clearKeepsTheKeptStatusesAndCancelWithoutPic() {
        Path file = workbook()
                .sheet("Login", twoDeviceSheet(List.of(
                        row(1, "FPT", "OK", "2026-10-05", "an", "T-1", "n1"),
                        row(2, "FPT", "NG", "2026-10-05", "an", null, null),
                        row(3, "FPT", "対象外", null, "an", null, "why"),
                        row(4, "FPT", "対象外", "2026-10-06", null, "T-9", "keep"))))
                .toolData(List.of(row("Login", "iPhone", 3, 6, "A", "B", "C", "D", "E", "F", "G")))
                .write(dir, "TC_D.xlsx");
        TestWorkbooks.ClearPlan plan = workbooks.planClear(file, config, Set.of());
        assertThat(plan.blocks()).containsExactly(new TestWorkbooks.ClearBlock("Login", "iPhone", 2));

        workbooks.applyClear(file, config, Set.of(), plan.token());

        List<TestCase> cases = workbooks.read(file).cases();
        assertThat(cases.get(0)).isEqualTo(new TestCase("Login", "iPhone", 3, "1", "FPT", "", null, "", "", ""));
        assertThat(cases.get(1).result()).isEmpty();
        assertThat(cases.get(2)).isEqualTo(new TestCase("Login", "iPhone", 5, "3", "FPT", "対象外", null, "an", "", "why"));
        assertThat(cases.get(3)).isEqualTo(new TestCase("Login", "iPhone", 6, "4", "FPT", "対象外", "2026-10-06", "", "T-9", "keep"));
        assertThat(workbooks.planClear(file, config, Set.of("Cancel", "OOS")).blocks()).isEmpty();
    }

    @Test
    void testDatesOfEveryKindBecomeIsoOrNull() {
        Path file = workbook()
                .sheet("Login", twoDeviceSheet(List.of(
                        row(1, "FPT", "OK", LocalDate.of(2026, 10, 7)),
                        row(2, "FPT", "OK", "2026/10/07"),
                        row(3, "FPT", "OK", "2026-10-07"),
                        row(4, "FPT", "OK", null),
                        row(5, "FPT", "OK", "abc"),
                        row(6, "FPT", "OK", "2026-10-07 00:00:00"),
                        row(7, "FPT", "OK", 7),
                        row(8, "FPT", "OK", "1026/10/07"))))
                .toolData(List.of(row("Login", "iPhone", 3, 10, "A", "B", "C", "D", "E", "F", "G")))
                .write(dir, "TC_E.xlsx");
        assertThat(workbooks.read(file).cases()).extracting(TestCase::testDate)
                .containsExactly("2026-10-07", "2026-10-07", "2026-10-07", null, null, "2026-10-07", null, null);
    }

    @Test
    void aWorkbookOpenInExcelIsNotWritten() throws IOException {
        Path file = workbook().sheet("Login", twoDeviceSheet(List.of(row(1, "FPT"))))
                .toolData(List.of(IPHONE_BLOCK)).write(dir, "locked.xlsx");
        Files.writeString(file.resolveSibling("~$" + file.getFileName()), "lock");
        byte[] before = Files.readAllBytes(file);
        assertThatThrownBy(() -> workbooks.applyClear(file, config, Set.of(), workbooks.planClear(file, config, Set.of()).token()))
                .isInstanceOf(TestWorkbooks.Failed.class)
                .hasMessageContaining("open in Excel");
        assertThatThrownBy(() -> workbooks.toolData(file, config.labels(), Operation.UPDATE))
                .isInstanceOf(TestWorkbooks.Failed.class)
                .hasMessageContaining("open in Excel");
        assertThat(Files.readAllBytes(file)).isEqualTo(before);
    }

    @Test
    void lockFilesAreSkippedAndABadFileFailsAlone() throws IOException {
        Path bad = dir.resolve("broken.xlsx");
        Files.writeString(bad, "not a workbook");
        assertThatThrownBy(() -> workbooks.read(bad))
                .isInstanceOf(TestWorkbooks.Failed.class)
                .hasMessageContaining("broken.xlsx");

        Path badToolData = workbook().sheet("Login", twoDeviceSheet(List.of(row(1, "FPT", "OK"))))
                .toolData(List.of(row("Login", "iPhone", "x", 6, "A", "B", "C", "D", "E", "F", "G")))
                .write(dir, "TC_F.xlsx");
        assertThatThrownBy(() -> workbooks.read(badToolData))
                .isInstanceOf(TestWorkbooks.Failed.class)
                .hasMessageContaining("start_row");
        assertThat(workbooks.read(sampleWithToolData()).cases()).hasSize(6);
    }

    @Test
    void invalidDeviceDoesNotFailUnvalidatedColumns() {
        var rows = twoDeviceSheet(List.of(row(1, "FPT")));
        rows.getFirst().set(7, "Pixel");
        rows.set(1, row("No.", "担当者", "結果", "確認日", "確認者", "チケット", "備考", "結果", "確認日", "確認者", "チケット"));
        Path file = workbook().sheet("Login", rows).write(dir, "pixel.xlsx");
        var report = workbooks.toolData(file, config.labels(), Operation.CREATE);
        assertThat(report.issues()).extracting(ToolIssue::code).containsExactly(Code.DEVICE_INVALID);
        var sheet = report.sheets().getFirst();
        var pixel = sheet.blocks().getLast();
        assertThat(pixel.device().state()).isEqualTo(State.NG);
        assertThat(pixel.columns()).doesNotContainKey("note_col").isEmpty();
        assertThat(sheet.errors()).isEqualTo(1);
    }

    @Test
    void aFailedCreateReportsEachItemOfTheSheetWithItsState() {
        List<List<Object>> rows = List.of(
                row(null, null, "iPhone", null, null, null, null, "Pixel", null, null, null, null, null),
                row("No.", "担当者", "結果", "確認日", "確認者", "チケット", "備考", "結果", "確認日", "確認者", "チケット", "備考",
                        "結果", "確認日", "確認者", "チケット"),
                row(1, "FPT", "OK"));
        Path file = workbook().sheet("Fine", twoDeviceSheet(List.of(row(1, "FPT", "OK")))).sheet("Login", rows).write(dir, "TC_R1.xlsx");

        var created = workbooks.toolData(file, config.labels(), Operation.CREATE);

        assertThat(created.sheets()).extracting(SheetReport::sheet).containsExactly("Login"); // only the sheet with an error
        SheetReport r = created.sheets().getFirst();
        assertThat(r.testNo()).isEqualTo(Check.ok(2, "A2", "No."));
        assertThat(r.scope()).isEqualTo(Check.ok(2, "B2", "担当者"));
        assertThat(r.result()).isEqualTo(Check.ok(2, "C2:P2", null));
        assertThat(r.device()).isEqualTo(Check.ok(1, null, null));
        assertThat(r.blocks()).extracting(b -> b.no(), b -> b.from(), b -> b.to())
                .containsExactly(org.assertj.core.groups.Tuple.tuple(1, "C2", "G2"), org.assertj.core.groups.Tuple.tuple(2, "H2", "L2"),
                        org.assertj.core.groups.Tuple.tuple(3, "M2", "P2"));
        var iphone = r.blocks().get(0);
        assertThat(iphone.device()).isEqualTo(Check.ok(1, "C1", "iPhone"));
        assertThat(iphone.rows()).isEqualTo(Check.ok(null, "3:3", null));
        assertThat(iphone.columns().get("note_col")).isEqualTo(Check.ok(2, "G2", "備考"));
        var pixel = r.blocks().get(1);
        assertThat(pixel.device().state()).isEqualTo(State.NG);
        assertThat(pixel.device().reason()).isEqualTo(Reason.INVALID);
        assertThat(pixel.device().cells()).containsExactly(new ToolIssue.SheetCell("H1", "Pixel"));
        var third = r.blocks().get(2); // nothing over it on the device row: not tested
        assertThat(third.device().state()).isEqualTo(State.SKIPPED);
        assertThat(third.columns().values()).extracting(Check::state).containsOnly(State.SKIPPED);
        assertThat(r.errors()).isEqualTo(1);
    }

    @Test
    void aMissingColumnIsNgWithTheLabelsThatWouldMatch() {
        List<List<Object>> rows = List.of(
                row(null, null, "iPhone"),
                row("No.", "担当者", "結果", "確認日", "確認者", "チケット"),
                row(1, "FPT", "OK"));
        Path file = workbook().sheet("Login", rows).write(dir, "TC_R2.xlsx");

        SheetReport r = workbooks.toolData(file, config.labels(), Operation.CREATE).sheets().getFirst();

        Check note = r.blocks().getFirst().columns().get("note_col");
        assertThat(note.state()).isEqualTo(State.NG);
        assertThat(note.reason()).isEqualTo(Reason.MISSING);
        assertThat(note.expected()).isEqualTo(config.labels().resultColumns().get("note_col"));
        assertThat(r.blocks().getFirst().rows()).isNull();
    }

    @Test
    void withoutADeviceRowTheDeviceIsNgWithTheFamilyWordsAndTheCellsSeen() {
        List<List<Object>> rows = List.of(
                row(null, null, "Round 1"),
                row("No.", "担当者", "結果", "確認日", "確認者", "チケット", "備考"),
                row(1, "FPT", "OK"));
        Path file = workbook().sheet("Login", rows).write(dir, "TC_R3.xlsx");

        SheetReport r = workbooks.toolData(file, config.labels(), Operation.CREATE).sheets().getFirst();

        assertThat(r.device().state()).isEqualTo(State.NG);
        assertThat(r.device().expected()).containsExactly("iPhone", "iPad");
        assertThat(r.device().cells()).containsExactly(new ToolIssue.SheetCell("C1", "Round 1"));
        assertThat(r.blocks().getFirst().device()).isNull();
    }

    @Test
    void withoutAHeaderThereIsOneWorkbookIssueWithLabelsAndScanLimit() {
        Path file = workbook().sheet("Cover", List.of(row("Title"))).sheet("Login", List.of(row("Number", "Owner"))).write(dir, "TC_R4.xlsx");
        for (boolean managed : List.of(true, false)) {
            var created = workbooks.toolData(file, config.labels(), Operation.CREATE, managed);
            assertThat(created.sheets()).isEmpty();
            assertThat(created.issues()).containsExactly(ToolIssue.header(null, config.labels(), managed));
            assertThat(created.issues().getFirst().scanLimit()).isEqualTo(100);
        }
    }

    @Test
    void keepsPartialHeadersOnlyForExpectedSheetsOnCheckAndUpdate() throws IOException {
        Path file = workbook().sheet("Cover", List.of(row("Title"))).sheet("Login", List.of(row("No.")))
                .toolData(List.of(IPHONE_BLOCK)).write(dir, "partial.xlsx");
        byte[] before = Files.readAllBytes(file);
        for (boolean managed : List.of(true, false)) {
            for (Operation operation : List.of(Operation.CHECK, Operation.UPDATE)) {
                var report = workbooks.toolData(file, config.labels(), operation, managed);
                assertThat(report.sheets()).extracting(SheetReport::sheet).containsExactly("Login");
                var sheet = report.sheets().getFirst();
                assertThat(sheet.testNo()).isEqualTo(Check.ok(1, "A1", "No."));
                assertThat(sheet.expectedHeader()).isEqualTo(report.issues().getFirst().labels());
                assertThat((managed ? sheet.scope() : sheet.result()).reason()).isEqualTo(Reason.MISSING);
                assertThat(sheet.errors()).isOne();
                assertThat(Files.readAllBytes(file)).isEqualTo(before);
            }
        }
    }

    @Test
    void reportsInvalidCellsAndTheOriginOfAMergedNameInWorkbookOrder() {
        var rows = twoDeviceSheet(List.of(row(1, "FPT")));
        rows.getFirst().set(3, "Pixel");
        var merged = List.of(row(null, "iPhone"), row("No.", "担当者", "結果", "確認日", "確認者", "チケット"));
        Path file = workbook().sheet("Z", rows).sheet("Fine", twoDeviceSheet(List.of(row(1, "FPT"))))
                .sheet("A", merged).merge("A", "B1:G1").write(dir, "origins.xlsx");
        var reports = workbooks.toolData(file, config.labels(), Operation.CREATE).sheets();
        assertThat(reports).extracting(SheetReport::sheet).containsExactly("Z", "A");
        var invalid = reports.getFirst().blocks().getFirst().device();
        assertThat(invalid.ref()).isEqualTo("D1");
        assertThat(invalid.text()).isEqualTo("Pixel");
        assertThat(reports.getLast().blocks().getFirst().device().ref()).isEqualTo("B1");
    }

    @Test
    void storesDuplicatesSeparatelyEvenWhenTheirDeviceOrSheetIsMissing() {
        var gone = row("Gone", "iPad", 3, 6, "A", "B", "C", "D", "E", "F", "G");
        var rows = twoDeviceSheet(List.of(row(1, "FPT")));
        rows.getFirst().set(7, null);
        Path file = workbook().sheet("Login", rows).sheet("Broken", List.of(row("No.", "担当者")))
                .toolData(List.of(IPHONE_BLOCK, IPHONE_BLOCK, IPAD_BLOCK, IPAD_BLOCK, gone, gone)).write(dir, "dups.xlsx");
        var reports = workbooks.toolData(file, config.labels(), Operation.CHECK).sheets();
        assertThat(reports).extracting(SheetReport::sheet).containsExactly("Login", "Broken", "Gone");
        var blocks = reports.getFirst().blocks();
        assertThat(blocks.getFirst().device().state()).isEqualTo(State.OK);
        assertThat(blocks.get(1).device().state()).isEqualTo(State.SKIPPED);
        assertThat(blocks.subList(2, 4)).extracting(b -> b.device().text()).containsExactly("iPhone", "iPad");
        assertThat(reports.getLast().blocks().getFirst().device().reason()).isEqualTo(Reason.DUPLICATE_IN_TOOL_DATA);
        assertThat(reports).extracting(SheetReport::errors).containsExactly(2, 1, 1);
    }

    @Test
    void sharedFieldsAndBothRangeChangesKeepRawValuesPerDevice() {
        var phone = row("Login", "iPhone", 2, 6, "D", "", "C", "D", "E", "F", "G");
        var pad = row("Login", "iPad", 3, 3, "E", "B", "H", "I", "J", "K", "L");
        Path file = workbook().sheet("Login", twoDeviceSheet(List.of(row(1, "FPT"))))
                .toolData(List.of(phone, pad)).write(dir, "changes.xlsx");
        var sheet = workbooks.toolData(file, config.labels(), Operation.CHECK).sheets().getFirst();
        assertThat(sheet.testNo().differences()).containsExactly(
                new SheetReport.Difference("test_no_col", "iPhone", "D", "A"),
                new SheetReport.Difference("test_no_col", "iPad", "E", "A"));
        assertThat(sheet.scope().differences()).containsExactly(new SheetReport.Difference("scope_col", "iPhone", "", "B"));
        assertThat(sheet.blocks().getFirst().rows().differences()).containsExactly(
                new SheetReport.Difference("start_row", "iPhone", "2", "3"),
                new SheetReport.Difference("end_row", "iPhone", "6", "3"));
        assertThat(sheet.errors()).isEqualTo(3);
    }

    @Test
    void aCheckMarksWhatDiffersFromTOOL_DATAOnItsItem() {
        var stored = row("Login", "iPhone", 3, 6, "A", "B", "C", "D", "E", "F", "H");
        var gone = row("Login", "Galaxy iPad", 3, 6, "A", "B", "H", "I", "J", "K", "L");
        Path file = workbook().sheet("Login", twoDeviceSheet(List.of(row(1, "FPT", "OK"))))
                .toolData(List.of(stored, IPAD_BLOCK, gone)).write(dir, "TC_R5.xlsx");

        var check = workbooks.toolData(file, config.labels(), Operation.CHECK);

        SheetReport r = check.sheets().getFirst();
        Check note = r.blocks().get(0).columns().get("note_col");
        assertThat(note.reason()).isEqualTo(Reason.CHANGED);
        assertThat(note.ref()).isEqualTo("G2");
        assertThat(note.differences()).containsExactly(new SheetReport.Difference("note_col", "iPhone", "H", "G"));
        assertThat(r.blocks().get(0).rows().reason()).isEqualTo(Reason.CHANGED);
        assertThat(r.blocks().get(1).device().state()).isEqualTo(State.OK);
        var removed = r.blocks().getLast();
        assertThat(removed.no()).isNull();
        assertThat(removed.device().reason()).isEqualTo(Reason.NOT_ON_SHEET);
        assertThat(removed.device().text()).isEqualTo("Galaxy iPad");
    }

    @Test
    void aCreateThatSucceedsHasNoSheetReport() {
        Path file = workbook().sheet("Login", twoDeviceSheet(List.of(row(1, "FPT", "OK")))).write(dir, "TC_R6.xlsx");
        assertThat(workbooks.toolData(file, config.labels(), Operation.CREATE).sheets()).isEmpty();
    }

    @Test
    void clearLeavesManagedSeparatorsAlone() throws Exception {
        Path path = workbook().sheet("Login", twoDeviceSheet(List.of(row(1, "FPT", "OK"),
                row(null, null, null, null, null, null, "Section 2"), row(2, "FPT", "NG"))))
                .toolData(List.of(IPHONE_BLOCK)).write(dir, "groups.xlsx");
        assertThat(workbooks.planClear(path, config, Set.of()).rows()).isEqualTo(2);
        workbooks.applyClear(path, config, Set.of(), workbooks.planClear(path, config, Set.of()).token());
        try (var wb = org.apache.poi.ss.usermodel.WorkbookFactory.create(path.toFile(), null, true)) {
            assertThat(ExcelCells.text(wb.getSheet("Login").getRow(3), 6)).isEqualTo("Section 2");
        }
    }

    @Test
    void concurrentCreatesFromTwoAnkenOnlyWriteTheSameWorkbookOnce() throws Exception {
        Path file = workbook().sheet("Login", twoDeviceSheet(List.of(row(1, "FPT", "OK")))).write(dir, "shared.xlsx");
        var start = new CyclicBarrier(2);
        Callable<TestWorkbooks.Detection> create = () -> {
            start.await(5, TimeUnit.SECONDS);
            return workbooks.toolData(file, config.labels(), Operation.CREATE);
        };
        try (var pool = Executors.newFixedThreadPool(2)) {
            var first = pool.submit(create);
            var second = pool.submit(create);
            assertThat(List.of(first.get(), second.get())).flatExtracting(TestWorkbooks.Detection::issues)
                    .extracting(ToolIssue::code).containsExactly(Code.TOOL_DATA_EXISTS);
        }
        assertThat(workbooks.read(file).cases()).hasSize(2);
    }

    @Test
    void clearRefusesToBlankHeaderCells() throws IOException {
        var block = row("Login", "iPhone", 2, 4, "A", "B", "C", "D", "E", "F", "G");
        Path file = workbook().sheet("Login", twoDeviceSheet(List.of(row(1, "FPT", "OK"))))
                .toolData(List.of(block)).write(dir, "header.xlsx");
        byte[] before = Files.readAllBytes(file);
        assertThatThrownBy(() -> workbooks.planClear(file, config, Set.of()))
                .isInstanceOf(TestWorkbooks.Failed.class).hasMessageContaining("below header row 2");
        assertThat(Files.readAllBytes(file)).isEqualTo(before);
    }

    @Test
    void clearRejectsShiftedResultColumns() throws IOException {
        var rows = twoDeviceSheet(List.of(row(1, "FPT", "Description", "OK")));
        rows.get(1).add(2, "Description");
        rows.getFirst().add(2, null);
        Path path = workbook().sheet("Login", rows).toolData(List.of(IPHONE_BLOCK)).write(dir, "shift.xlsx");
        byte[] original = Files.readAllBytes(path);
        assertThatThrownBy(() -> workbooks.planClear(path, config, Set.of()))
                .isInstanceOf(TestWorkbooks.Failed.class).hasMessageContaining("Login").hasMessageContaining("Check TOOL_DATA");
        assertThat(Files.readAllBytes(path)).isEqualTo(original);
    }

    @Test
    void coordinatesMustBeWholeAndWithinExcelLimits() {
        for (Object value : List.of(3.9, 1048577, "XFE", "NaN", "Infinity", "3.0000000000000001")) {
            var block = new ArrayList<>(IPHONE_BLOCK);
            if (value.equals("XFE")) block.set(6, value);
            else { block.set(2, value); block.set(3, value); }
            Path path = workbook().sheet("Login", twoDeviceSheet(List.of())).toolData(List.of(block)).write(dir, "bounds.xlsx");
            assertThatThrownBy(() -> workbooks.read(path)).isInstanceOf(TestWorkbooks.Failed.class).hasMessageContaining("TOOL_DATA row 2");
            assertThat(workbooks.toolData(path, config.labels(), Operation.CHECK).issues().getFirst().code()).isEqualTo(Code.TOOL_DATA_INVALID);
        }
        var last = row("Login", "iPhone", 1048576, 1048576, "A", "B", "C", "D", "E", "F", "XFD");
        Path path = workbook().sheet("Login", twoDeviceSheet(List.of())).toolData(List.of(last)).write(dir, "limit.xlsx");
        assertThat(workbooks.read(path).blocks()).hasSize(1);
    }

    @Test
    void clearChecksOnlyMappedColumnsEvenWithADraftSheet() throws IOException {
        var draft = twoDeviceSheet(List.of(row(1, "FPT", "draft")));
        draft.getFirst().set(7, "Unknown");
        var first = twoDeviceSheet(List.of(row(1, "FPT", "OK")));
        first.getFirst().set(7, "Unknown"); // unmapped block on a mapped sheet
        var second = twoDeviceSheet(List.of(row(1, "FPT", "NG")));
        second.getFirst().set(2, "iPhone renamed");
        var book = workbook().sheet("S1", first).sheet("S2", second).sheet("S3", draft)
                .toolData(List.of(row("S1", "iPhone", 3, 3, "A", "B", "C", "D", "E", "F", "G"),
                        row("S2", "iPhone", 3, 3, "A", "B", "C", "D", "E", "F", "G")));
        Path file = book.write(dir, "draft.xlsx");
        assertThat(workbooks.toolData(file, config.labels(), Operation.CHECK).issues()).extracting(ToolIssue::code)
                .contains(Code.DEVICE_INVALID);
        var plan = workbooks.planClear(file, config, Set.of());
        assertThat(plan.rows()).isEqualTo(2);
        workbooks.applyClear(file, config, Set.of(), plan.token());
        assertThat(workbooks.read(file).cases()).allMatch(tc -> tc.result().isEmpty());
        try (var wb = org.apache.poi.ss.usermodel.WorkbookFactory.create(file.toFile(), null, true)) {
            assertThat(ExcelCells.text(wb.getSheet("S3").getRow(2), 2)).isEqualTo("draft");
        }
        first.get(1).set(2, "Description");
        book.write(dir, "draft.xlsx");
        assertThatThrownBy(() -> workbooks.planClear(file, config, Set.of()))
                .hasMessageContaining("S1").hasMessageContaining("Check TOOL_DATA");
    }
}
