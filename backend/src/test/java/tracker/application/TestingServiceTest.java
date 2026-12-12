package tracker.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.within;
import static tracker.TestWorkbookFiles.row;
import static tracker.TestWorkbookFiles.twoDeviceSheet;
import static tracker.TestWorkbookFiles.workbook;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.annotation.DirtiesContext;

import tracker.DemoTest;
import tracker.application.AppError.Invalid;
import tracker.application.ports.TestWorkbooks;
import tracker.application.service.DetailPlanService;
import tracker.application.service.DetailPlanService.DayHours;
import tracker.application.service.DetailPlanService.MatrixLine;
import tracker.application.service.TestingService;
import tracker.application.service.TestingService.FileRow;
import tracker.application.service.TestingService.FunctionOption;
import tracker.domain.AccessStatus;
import tracker.domain.AnkenScope;
import tracker.domain.Permissions;
import tracker.domain.Role;
import tracker.domain.Viewer;

@DemoTest
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_EACH_TEST_METHOD)
class TestingServiceTest {
    static final String EPIC = "PAY-1100";
    static final AnkenScope SCOPE = new AnkenScope(Set.of(EPIC));
    static final Viewer PIM = new Viewer("pia@acme.vn", "Pia", "pia", Role.PIM, false, AccessStatus.ACTIVE, Permissions.defaults(Role.PIM),
            true, Set.of());

    @Autowired TestingService testing;
    @Autowired DetailPlanService details;
    @Autowired TestWorkbooks workbooks;

    @TempDir
    Path dir;

    /** A file with TOOL_DATA: {@code inScope} FPT cases (the first {@code done} OK on 2026-10-07), and one JP case, iPhone only. */
    Path file(String name, int inScope, int done) {
        List<List<Object>> rows = new ArrayList<>();
        for (int n = 1; n <= inScope; n++) {
            rows.add(n <= done ? row(n, "FPT", "OK", "2026-10-07", "an") : row(n, "FPT"));
        }
        rows.add(row(inScope + 1, "JP", "OK", "2026-10-07", "an"));
        return workbook().sheet("Login", twoDeviceSheet(rows))
                .toolData(List.of(row("Login", "iPhone", 3, 3 + inScope, "A", "B", "C", "D", "E", "F", "G")))
                .write(dir, name);
    }

    FileRow rowOf(String name) {
        return testing.source(SCOPE, EPIC).files().stream().filter(f -> f.name().equals(name)).findFirst().orElseThrow();
    }

    @Test
    void loadPreviewsAndUploadPublishes() {
        file("TC_A.xlsx", 3, 1);
        file("TC_B.xlsx", 2, 0);
        testing.setFolder(SCOPE, EPIC, dir.toString());

        assertThat(testing.load(SCOPE, EPIC).files()).extracting(FileRow::name, FileRow::state, FileRow::cases)
                .containsExactly(org.assertj.core.groups.Tuple.tuple("TC_A.xlsx", "new", 3),
                        org.assertj.core.groups.Tuple.tuple("TC_B.xlsx", "new", 2));
        assertThat(testing.summary(SCOPE, EPIC).rows()).isEmpty();

        testing.upload(SCOPE, EPIC, List.of("TC_A.xlsx"), PIM);

        FileRow a = rowOf("TC_A.xlsx");
        assertThat(a.state()).isEqualTo("same");
        assertThat(a.uploadedBy()).isEqualTo("Pia");
        assertThat(rowOf("TC_B.xlsx").state()).isEqualTo("new");
        assertThat(testing.summary(SCOPE, EPIC).files()).extracting(TestingService.FileInfo::name).containsExactly("TC_A.xlsx");
    }

    @Test
    void changesSinceTheUploadAreCounted() {
        Path a = file("TC_A.xlsx", 3, 0);
        testing.setFolder(SCOPE, EPIC, dir.toString());
        testing.load(SCOPE, EPIC);
        testing.upload(SCOPE, EPIC, List.of(), PIM);
        file("TC_A.xlsx", 3, 2);
        assertThat(a).exists();
        testing.load(SCOPE, EPIC);
        assertThat(rowOf("TC_A.xlsx")).extracting(FileRow::state, FileRow::changed).containsExactly("changed", 2);
    }

    @Test
    void aScopeOrTicketChangeCountsAsChanged() {
        file("TC_A.xlsx", 3, 0);
        testing.setFolder(SCOPE, EPIC, dir.toString());
        testing.load(SCOPE, EPIC);
        testing.upload(SCOPE, EPIC, List.of(), PIM);
        workbook().sheet("Login", twoDeviceSheet(List.of(row(1, "JP"), row(2, "FPT"), row(3, "FPT"), row(4, "JP", "OK", "2026-10-07", "an"))))
                .toolData(List.of(row("Login", "iPhone", 3, 6, "A", "B", "C", "D", "E", "F", "G")))
                .write(dir, "TC_A.xlsx");
        testing.load(SCOPE, EPIC);
        assertThat(rowOf("TC_A.xlsx")).extracting(FileRow::state, FileRow::changed).containsExactly("changed", 1);
    }

    @Test
    void anUnreadableSubfolderIsSkipped() throws IOException {
        file("TC_A.xlsx", 3, 0);
        Path locked = Files.createDirectory(dir.resolve("locked"));
        Files.setPosixFilePermissions(locked, java.nio.file.attribute.PosixFilePermissions.fromString("---------"));
        try {
            testing.setFolder(SCOPE, EPIC, dir.toString());
            testing.load(SCOPE, EPIC);
            assertThat(rowOf("TC_A.xlsx").state()).isEqualTo("new");
        } finally {
            Files.setPosixFilePermissions(locked, java.nio.file.attribute.PosixFilePermissions.fromString("rwx------"));
        }
    }

    @Test
    void aFileGoneFromTheFolderStaysUntilRemoved() throws IOException {
        Path a = file("TC_A.xlsx", 3, 1);
        testing.setFolder(SCOPE, EPIC, dir.toString());
        testing.load(SCOPE, EPIC);
        testing.upload(SCOPE, EPIC, List.of(), PIM);
        Files.delete(a);

        testing.load(SCOPE, EPIC);
        FileRow gone = rowOf("TC_A.xlsx");
        assertThat(gone.state()).isEqualTo("missing");
        assertThat(testing.summary(SCOPE, EPIC).rows()).isNotEmpty();

        testing.remove(SCOPE, EPIC, gone.id());
        assertThat(testing.source(SCOPE, EPIC).files()).isEmpty();
        assertThat(testing.summary(SCOPE, EPIC).rows()).isEmpty();
    }

    @Test
    void toolDataPreviewsThenApplies() {
        Path f = workbook().sheet("Login", twoDeviceSheet(List.of(row(1, "FPT", "OK"), row(2, "FPT")))).write(dir, "TC_N.xlsx");
        testing.setFolder(SCOPE, EPIC, dir.toString());
        testing.load(SCOPE, EPIC);

        var preview = testing.toolData(SCOPE, EPIC, List.of("TC_N.xlsx"), false).get(0);
        assertThat(preview.action()).isEqualTo("create");
        assertThat(preview.detected()).hasSize(2);
        assertThat(preview.changes()).isTrue();
        assertThat(workbooks.read(f).hasToolData()).isFalse();

        testing.toolData(SCOPE, EPIC, List.of("TC_N.xlsx"), true);
        assertThat(workbooks.read(f).hasToolData()).isTrue();
        assertThat(rowOf("TC_N.xlsx")).extracting(FileRow::hasToolData, FileRow::cases).containsExactly(true, 4);

        var check = testing.toolData(SCOPE, EPIC, List.of("TC_N.xlsx"), false).get(0);
        assertThat(check.action()).isEqualTo("check");
        assertThat(check.changes()).isFalse();
    }

    @Test
    void clearPreviewsThenApplies() {
        Path f = file("TC_A.xlsx", 3, 2);
        testing.setFolder(SCOPE, EPIC, dir.toString());
        testing.load(SCOPE, EPIC);

        var plan = testing.clear(SCOPE, EPIC, List.of("TC_A.xlsx"), List.of("Cancel"), false).get(0);
        assertThat(plan.rows()).isEqualTo(3);
        assertThat(workbooks.read(f).cases()).filteredOn(c -> c.result().equals("OK")).hasSize(3);

        testing.clear(SCOPE, EPIC, List.of("TC_A.xlsx"), List.of("Cancel"), true);
        assertThat(workbooks.read(f).cases()).filteredOn(c -> c.result().equals("OK")).isEmpty();
        assertThatThrownBy(() -> testing.clear(SCOPE, EPIC, List.of("TC_A.xlsx"), List.of("Nope"), false)).isInstanceOf(Invalid.class);
    }

    @Test
    void onlyFilesOfTheFolderAreTouched() throws IOException {
        Path inside = dir.resolve("in");
        Files.createDirectories(inside);
        file("TC_A.xlsx", 1, 0);
        Files.move(dir.resolve("TC_A.xlsx"), inside.resolve("TC_A.xlsx"));
        file("outside.xlsx", 1, 0);
        testing.setFolder(SCOPE, EPIC, inside.toString());
        testing.load(SCOPE, EPIC);

        assertThatThrownBy(() -> testing.toolData(SCOPE, EPIC, List.of("../outside.xlsx"), true)).isInstanceOf(Invalid.class);
        assertThatThrownBy(() -> testing.toolData(SCOPE, EPIC, List.of(dir.resolve("outside.xlsx").toString()), true))
                .isInstanceOf(Invalid.class);
        assertThatThrownBy(() -> testing.clear(SCOPE, EPIC, List.of("TC_Z.xlsx"), List.of(), true)).isInstanceOf(Invalid.class);
        assertThatThrownBy(() -> testing.setFolder(SCOPE, EPIC, dir.resolve("nope").toString())).isInstanceOf(Invalid.class);
    }

    @Test
    void lockFilesAreLeftOutAndABadFileFailsAlone() throws IOException {
        file("TC_A.xlsx", 1, 0);
        Files.writeString(dir.resolve("~$TC_A.xlsx"), "lock");
        Files.writeString(dir.resolve("broken.xlsx"), "not a workbook");
        testing.setFolder(SCOPE, EPIC, dir.toString());

        assertThat(testing.load(SCOPE, EPIC).files()).extracting(FileRow::name, FileRow::state)
                .containsExactly(org.assertj.core.groups.Tuple.tuple("broken.xlsx", "error"),
                        org.assertj.core.groups.Tuple.tuple("TC_A.xlsx", "new"));
        assertThat(rowOf("broken.xlsx").error()).contains("broken.xlsx");
        testing.upload(SCOPE, EPIC, List.of(), PIM);
        assertThat(testing.summary(SCOPE, EPIC).files()).extracting(TestingService.FileInfo::name).containsExactly("TC_A.xlsx");
    }

    FunctionOption plannedFunction() {
        return testing.functions(SCOPE, EPIC).stream().filter(f -> f.createPlanEstimateH() > 0 && createHours(f) > 0).findFirst()
                .orElseThrow();
    }

    double createHours(FunctionOption f) {
        return createLines(f).stream().flatMap(l -> l.cells().stream()).mapToDouble(DayHours::hours).sum();
    }

    List<MatrixLine> createLines(FunctionOption f) {
        return details.view(SCOPE, EPIC).lines().stream()
                .filter(l -> !l.removed() && "create".equals(l.step()) && l.subphase().equals(f.task()) && l.function().equals(f.function()))
                .toList();
    }

    long uploaded(String name, int inScope, int done) {
        file(name, inScope, done);
        testing.setFolder(SCOPE, EPIC, dir.toString());
        testing.load(SCOPE, EPIC);
        testing.upload(SCOPE, EPIC, List.of(name), PIM);
        return rowOf(name).id();
    }

    @Test
    void aFunctionIsLinkedToOneFile() {
        long a = uploaded("TC_A.xlsx", 2, 0);
        long b = uploaded("TC_B.xlsx", 2, 0);
        FunctionOption f = plannedFunction();
        testing.link(SCOPE, EPIC, a, f.task(), f.function());
        assertThatThrownBy(() -> testing.link(SCOPE, EPIC, b, f.task(), f.function())).isInstanceOf(Invalid.class);
        assertThatThrownBy(() -> testing.link(SCOPE, EPIC, b, f.task(), "No such function")).isInstanceOf(Invalid.class);
        assertThat(testing.functions(SCOPE, EPIC)).filteredOn(o -> o.function().equals(f.function()) && o.task().equals(f.task()))
                .singleElement().satisfies(o -> {
                    assertThat(o.fileId()).isEqualTo(a);
                    assertThat(o.counts().total()).isEqualTo(2);
                });
        testing.link(SCOPE, EPIC, a, null, null);
        testing.link(SCOPE, EPIC, b, f.task(), f.function());
        assertThat(rowOf("TC_B.xlsx").function()).isEqualTo(f.function());
    }

    @Test
    void burndownUsesTheCreateStepOfTheLinkedFunction() {
        long a = uploaded("TC_A.xlsx", 10, 0);
        FunctionOption f = plannedFunction();
        testing.link(SCOPE, EPIC, a, f.task(), f.function());

        var view = testing.burndown(SCOPE, EPIC, null);
        assertThat(view.chart().total()).isEqualTo(10);
        double expected = Math.max(0, 10 - 10 / f.createPlanEstimateH() * createHours(f));
        var days = view.chart().days();
        assertThat(days.get(days.size() - 1).planRemaining()).isCloseTo(expected, within(0.05));
        assertThat(days.get(0).planRemaining()).isEqualTo(10.0);
        assertThat(view.linked()).extracting(FunctionOption::fileId).containsExactly(a);

        assertThat(testing.daily(SCOPE, EPIC).plan()).isNotEmpty().allSatisfy(p -> assertThat(p.fileId()).isEqualTo(a));
    }

    @Test
    void unlinkedFilesAreNotOnTheBurndown() {
        uploaded("TC_A.xlsx", 10, 3);
        var view = testing.burndown(SCOPE, EPIC, null);
        assertThat(view.chart().total()).isZero();
        assertThat(view.chart().days()).isEmpty();
        assertThat(testing.summary(SCOPE, EPIC).rows()).isNotEmpty();
        assertThat(testing.daily(SCOPE, EPIC).rows()).isNotEmpty();
        assertThat(testing.daily(SCOPE, EPIC).plan()).isEmpty();
    }

    @Test
    void anInvalidConfigIsRefusedAndNothingIsSaved() {
        String before = testing.config().get("result_status");
        assertThatThrownBy(() -> testing.saveConfig("result_status", "{\"statuses\":[]}", PIM)).isInstanceOf(Invalid.class)
                .hasMessageContaining("statuses");
        assertThat(testing.config().get("result_status")).isEqualTo(before);
        assertThat(testing.config()).containsOnlyKeys("result_status", "scope_groups", "device_groups", "sheet_labels");
    }

    @Test
    void casesAreListedByStatus() {
        uploaded("TC_A.xlsx", 3, 1);
        assertThat(testing.cases(SCOPE, EPIC, List.of("OK"))).hasSize(2)
                .extracting(TestingService.CaseRow::scopeGroup).containsExactly("FPT", "JP");
        assertThat(testing.cases(SCOPE, EPIC, List.of())).hasSize(4);
    }
}
