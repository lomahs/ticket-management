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

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import tracker.application.ports.TestWorkbooks;
import tracker.application.ports.TestWorkbooks.Operation;
import tracker.domain.testing.ToolIssue;
import tracker.domain.testing.ToolIssue.Code;
import tracker.domain.testing.SheetConfig;
import tracker.domain.testing.SheetLabels;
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
        assertThat(workbooks.planClear(file, config.statuses(), Set.of(), false).rows()).isOne();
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
            assertThat(workbooks.planClear(file, config.statuses(), Set.of(), false).rows()).isOne();
            workbooks.applyClear(file, config.statuses(), Set.of(), false);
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
    void theResultRowIsTheNearestRowWithTwoResultLabels() {
        List<List<Object>> rows = List.of(
                row(null, null, null, "iPhone"),
                row("No.", "担当者", "備考 for the whole test"),
                row(null, null, null, "結果", "確認日", "確認者", "チケット", "備考"),
                row(1, "FPT", "x", "OK"));
        Path file = workbook().sheet("Login", rows).write(dir, "TC_R.xlsx");

        TestWorkbooks.Detection created = workbooks.toolData(file, config.labels(), Operation.CREATE);

        assertThat(created.issues()).isEmpty();
        assertThat(created.blocks()).containsExactly(new SheetConfig("Login", "iPhone", 4, 4, "A", "B", "D", "E", "F", "G", "H"));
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
        assertThat(workbooks.toolData(file, config.labels(), Operation.CREATE).issues())
                .containsExactly(ToolIssue.block(Code.DUPLICATE_BLOCK, "Login", "iPhone"));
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
        assertThat(LayoutDetection.detect("Login", grid, config.labels(), true).issues())
                .containsExactly(ToolIssue.block(Code.INVALID_DETECTED_RANGE, "Login", "iPhone"));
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
                        row(4, "FPT", "対象外"))))
                .toolData(List.of(row("Login", "iPhone", 3, 6, "A", "B", "C", "D", "E", "F", "G")))
                .write(dir, "TC_D.xlsx");
        // As the old app: a Cancel without a PIC is OOS, cleared unless OOS is kept too.
        assertThat(workbooks.planClear(file, config.statuses(), Set.of("Cancel")).blocks())
                .containsExactly(new TestWorkbooks.ClearBlock("Login", "iPhone", 3));
        TestWorkbooks.ClearPlan plan = workbooks.planClear(file, config.statuses(), Set.of("Cancel", "OOS"));
        assertThat(plan.blocks()).containsExactly(new TestWorkbooks.ClearBlock("Login", "iPhone", 2));

        workbooks.applyClear(file, config.statuses(), Set.of("Cancel", "OOS"));

        List<TestCase> cases = workbooks.read(file).cases();
        assertThat(cases.get(0)).isEqualTo(new TestCase("Login", "iPhone", 3, "1", "FPT", "", null, "", "", ""));
        assertThat(cases.get(1).result()).isEmpty();
        assertThat(cases.get(2)).isEqualTo(new TestCase("Login", "iPhone", 5, "3", "FPT", "対象外", null, "an", "", "why"));
        assertThat(cases.get(3).result()).isEqualTo("対象外");
        assertThat(workbooks.planClear(file, config.statuses(), Set.of("Cancel", "OOS")).blocks()).isEmpty();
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
        assertThatThrownBy(() -> workbooks.applyClear(file, config.statuses(), Set.of()))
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
}
