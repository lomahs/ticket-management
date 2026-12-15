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
import java.util.List;
import java.util.Set;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import tracker.application.ports.TestWorkbooks;
import tracker.domain.testing.SheetConfig;
import tracker.domain.testing.TestCase;
import tracker.domain.testing.TestingConfig;
import tracker.domain.testing.ToolDataDiff;
import tracker.domain.testing.ToolDataDiff.BlockDiff;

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
        List<SheetConfig> detected = workbooks.detect(file, config.labels());
        assertThat(detected).containsExactly(
                new SheetConfig("Login", "iPhone", 3, 5, "A", "B", "C", "D", "E", "F", "G"),
                new SheetConfig("Login", "iPad", 3, 5, "A", "B", "H", "I", "J", "K", "L"));
        assertThat(workbooks.read(file).hasToolData()).isFalse();
    }

    @Test
    void writeToolDataThenReadGivesTheDetectedBlocks() {
        Path file = workbook().sheet("Login", twoDeviceSheet(List.of(
                row(1, "FPT", "OK"), row(2, "FPT", "NG")))).write(dir, "TC_C.xlsx");
        List<SheetConfig> detected = workbooks.detect(file, config.labels());
        workbooks.writeToolData(file, detected);
        TestWorkbooks.Read read = workbooks.read(file);
        assertThat(read.hasToolData()).isTrue();
        assertThat(read.blocks()).isEqualTo(detected);
        assertThat(read.cases()).hasSize(4);
    }

    @Test
    void diffReportsChangedFieldsAndMissingBlocks() {
        SheetConfig iphone = new SheetConfig("Login", "iPhone", 3, 6, "A", "B", "C", "D", "E", "F", "G");
        SheetConfig ipad = new SheetConfig("Login", "iPad", 3, 6, "A", "B", "H", "I", "J", "K", "L");
        SheetConfig moved = new SheetConfig("Login", "iPhone", 3, 6, "A", "B", "D", "D", "E", "F", "G");
        SheetConfig added = new SheetConfig("Pay", "iPhone", 3, 9, "A", "B", "C", "D", "E", "F", "G");
        assertThat(ToolDataDiff.diff(List.of(iphone, ipad), List.of(moved, added))).containsExactly(
                new BlockDiff("Login", "iPhone", "changed", List.of("result_col")),
                new BlockDiff("Login", "iPad", "removed", List.of()),
                new BlockDiff("Pay", "iPhone", "added", List.of()));
        assertThat(ToolDataDiff.diff(List.of(iphone), List.of(iphone))).isEmpty();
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
        Path file = sampleWithToolData();
        Files.writeString(file.resolveSibling("~$" + file.getFileName()), "lock");
        byte[] before = Files.readAllBytes(file);
        assertThatThrownBy(() -> workbooks.applyClear(file, config.statuses(), Set.of()))
                .isInstanceOf(TestWorkbooks.Failed.class)
                .hasMessageContaining("open in Excel");
        assertThatThrownBy(() -> workbooks.writeToolData(file, List.of()))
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
