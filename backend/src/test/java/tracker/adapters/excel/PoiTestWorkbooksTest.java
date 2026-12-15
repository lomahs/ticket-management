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
        assertThat(report.issues()).containsExactly(ToolIssue.header(null, config.labels()));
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
            assertThat(invalid.issues()).containsExactly(ToolIssue.header("Login", config.labels()));
            assertThat(invalid.differences()).isEmpty();
            assertThat(Files.readAllBytes(file)).isEqualTo(before);
        }
    }

    @Test
    void checkReportsObsoleteEntriesAndUpdateOnlyRemovesThemForACompleteLayout() throws IOException {
        var gone = row("Gone", "iPhone", 3, 6, "A", "B", "C", "D", "E", "F", "G");
        var rows = twoDeviceSheet(List.of(row(1, "FPT")));
        rows.getFirst().set(7, null);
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
        assertThat(invalid.issues()).containsExactly(ToolIssue.deviceMissing("Broken", 1, config.labels()));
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
        assertThat(invalid.issues()).extracting(ToolIssue::device).containsExactly("iPhone", "iPad");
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
        var layout = LayoutDetection.detect("Login", grid, labels);
        assertThat(layout.blocks()).singleElement().satisfies(b -> assertThat(b.noteCol()).isEqualTo("G"));
        grid.set(93, List.of());
        grid.set(92, List.of("", "", "iPhone"));
        assertThat(LayoutDetection.detect("Login", grid, labels).issues())
                .containsExactly(ToolIssue.deviceMissing("Login", 100, labels));
        grid.addFirst(List.of());
        assertThat(LayoutDetection.detect("Login", grid, labels).candidate()).isFalse();
    }

    @Test
    void invalidDetectedSpanIsRejectedBeforeSaving() {
        var grid = new ArrayList<List<String>>();
        grid.add(List.of("", "", "iPhone"));
        grid.add(List.of("No.", "担当者", "結果", "確認日", "確認者", "Ticket", "Note"));
        grid.addAll(Collections.nCopies(100_001, List.of("1", "FPT")));
        assertThat(LayoutDetection.detect("Login", grid, config.labels()).issues())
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
