package tracker.adapters.excel;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import tracker.application.ports.TestWorkbooks.Operation;
import tracker.domain.testing.SheetConfig;
import tracker.domain.testing.ToolIssue;
import tracker.domain.testing.ToolIssue.Code;
import tracker.domain.testing.TestingConfig;

/** The demo's test case files read as the demo shows them, with the shipped configs. */
class DemoTestCaseFilesTest {
    private final PoiTestWorkbooks workbooks = new PoiTestWorkbooks();
    private final TestingConfig config = TestingConfig.defaults();

    @TempDir
    Path dir;

    private Path copy(String name) throws IOException {
        Path file = dir.resolve(name);
        try (InputStream in = getClass().getResourceAsStream("/demo/testing/" + name)) {
            assertThat(in).as(name).isNotNull();
            Files.copy(in, file);
        }
        return file;
    }

    @Test
    void theSamplesTOOL_DATAMatchesTheirSheetsUnderTheShippedLabels() throws IOException {
        for (String name : new String[] {"TC_Sample_01.xlsx", "TC_Sample_02.xlsx", "TC_Sample_04.xlsx"}) {
            assertThat(workbooks.toolData(copy(name), config.labels(), Operation.CHECK).issues()).as(name).isEmpty();
        }
    }

    @Test
    void anAndroidColumnIsADeviceOfTheFamilyOther() throws IOException {
        var created = workbooks.toolData(copy("TC_Variant_Android.xlsx"), config.labels(), Operation.CREATE);
        assertThat(created.issues()).isEmpty();
        assertThat(created.blocks()).extracting(SheetConfig::device).containsExactly("iPhone", "Android");
        assertThat(config.devices().familyOf("Android")).isEqualTo("Other");
    }

    @Test
    void theOtherDevicesExampleHasTOOL_DATAAndTwoOfItsDevicesAreOfTheFamilyOther() throws IOException {
        Path file = copy("TC_Other_Devices.xlsx");
        assertThat(workbooks.toolData(file, config.labels(), Operation.CHECK).issues()).isEmpty();
        var read = workbooks.read(file, true);
        assertThat(read.blocks()).extracting(SheetConfig::device).containsExactly("iPhone", "Android", "Pixel 8");
        assertThat(read.blocks()).extracting(b -> config.devices().familyOf(b.device())).containsExactly("iPhone", "Other", "Other");
        assertThat(read.cases()).isNotEmpty();
    }

    @Test
    void aDeviceRowFarAboveTheHeaderIsFound() throws IOException {
        var created = workbooks.toolData(copy("TC_Variant_FarDevice.xlsx"), config.labels(), Operation.CREATE);
        assertThat(created.issues()).isEmpty();
        assertThat(created.blocks()).extracting(SheetConfig::device).containsExactly("iPhone", "iPad");
    }

    @Test
    void aSheetWithoutADeviceNamesTheCellItSaw() throws IOException {
        var created = workbooks.toolData(copy("TC_Variant_NoDevice.xlsx"), config.labels(), Operation.CREATE);
        assertThat(created.issues()).extracting(ToolIssue::code).containsExactly(Code.DEVICE_MISSING);
        assertThat(created.issues().getFirst().cells()).extracting(ToolIssue.SheetCell::text).containsExactly("Round 1");
    }

    private List<Code> createFails(String name) throws IOException {
        var created = workbooks.toolData(copy(name), config.labels(), Operation.CREATE);
        return created.issues().stream().map(ToolIssue::code).toList();
    }

    @Test
    void eachFailingVariantFailsCreateForItsReason() throws IOException {
        assertThat(createFails("TC_Fail_OldLabels.xlsx")).containsExactly(Code.NO_TEST_SHEET);
        assertThat(createFails("TC_Fail_MissingColumn.xlsx")).containsExactly(Code.RESULT_COLUMNS_MISSING, Code.RESULT_COLUMNS_MISSING);
        assertThat(createFails("TC_Fail_SameDeviceTwice.xlsx")).containsExactly(Code.DUPLICATE_BLOCK);
        assertThat(createFails("TC_Fail_OneBrokenSheet.xlsx")).containsExactly(Code.RESULT_COLUMNS_MISSING);
        assertThat(createFails("TC_Sample_01.xlsx")).containsExactly(Code.TOOL_DATA_EXISTS);
    }
}
