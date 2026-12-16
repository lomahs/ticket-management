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
import tracker.application.ports.EstimationRepository;
import tracker.application.service.EstimationService;
import tracker.application.service.TicketService;
import tracker.application.service.TicketService.NewTicket;
import tracker.application.settings.SettingsStore;
import tracker.application.ports.TestWorkbooks;
import tracker.application.ports.TestWorkbooks.Operation;
import tracker.domain.testing.ToolIssue;
import tracker.domain.testing.ToolIssue.Code;
import tracker.application.ports.TestingRepository;
import tracker.application.service.DetailPlanService;
import tracker.application.service.DetailPlanService.DayHours;
import tracker.application.service.DetailPlanService.MatrixLine;
import tracker.application.service.TestingRuns.State;
import tracker.application.service.TestingService;
import tracker.application.service.TestingWorkspace;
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
    @Autowired TestingWorkspace workspace;
    @Autowired DetailPlanService details;
    @Autowired TestWorkbooks workbooks;
    @Autowired TestingRepository repo;
    @Autowired TicketService tickets;
    @Autowired EstimationService estimation;
    @Autowired EstimationRepository estimationRows;
    @Autowired SettingsStore store;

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
        testing.setManageScope(SCOPE, EPIC, false);
        testing.load(SCOPE, EPIC);
        assertThat(rowOf("TC_A.xlsx").state()).isEqualTo("same");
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
    void untrackingDeletesResultsAndLinkAndKeepsTheWorkbookOutOfBulkOperations() throws IOException {
        testPhases();
        String name = "ITA-Execute_Login.xlsx";
        long id = uploaded(name, 2, 1);
        long other = uploaded("ITB-Execute_Login.xlsx", 3, 1);
        testing.link(SCOPE, EPIC, id, "ITA Execute", "Login");
        testing.link(SCOPE, EPIC, other, "ITB Execute", "Login");
        Path path = dir.resolve(name);
        byte[] before = Files.readAllBytes(path);
        testing.untrack(SCOPE, EPIC, name, PIM);
        assertThat(rowOf(name)).isEqualTo(new FileRow(null, name, "untracked", false, 0, 0, 0, null, null, null, null, null, null, null));
        workspace.drop(EPIC);
        testing.load(SCOPE, EPIC);
        testing.upload(SCOPE, EPIC, List.of(), PIM);
        assertThat(testing.summary(SCOPE, EPIC).files()).extracting(TestingService.FileInfo::id).containsExactly(other);
        assertThat(testing.cases(SCOPE, EPIC, List.of())).extracting(TestingService.CaseRow::fileId).containsOnly(other);
        assertThat(testing.burndown(SCOPE, EPIC, null, null).linked()).extracting(FunctionOption::fileId).containsExactly(other);
        assertThat(testing.functions(SCOPE, EPIC)).filteredOn(f -> "ITA Execute".equals(f.task()) && "Login".equals(f.function()))
                .singleElement().satisfies(f -> assertThat(f.fileId()).isNull());
        for (boolean apply : List.of(false, true)) {
            assertThat(testing.clear(SCOPE, EPIC, List.of(), List.of(), apply))
                    .extracting(TestingService.ClearResult::file).containsExactly("ITB-Execute_Login.xlsx");
        }
        assertThat(Files.readAllBytes(path)).isEqualTo(before);
        testing.track(SCOPE, EPIC, name);
        assertThat(rowOf(name)).extracting(FileRow::state, FileRow::id, FileRow::task, FileRow::cases)
                .containsExactly("new", null, null, 2);
        assertThat(repo.files(EPIC)).hasSize(1);
    }

    @Test
    void exclusionsSurviveDisappearanceAndResetOnlyOnChangingTheFolder() throws IOException {
        Path a = file("A.xlsx", 2, 1);
        Files.writeString(dir.resolve("Bad.xlsx"), "unreadable workbook");
        testing.setFolder(SCOPE, EPIC, dir.toString());
        testing.load(SCOPE, EPIC);
        assertThat(rowOf("Bad.xlsx").state()).isEqualTo("error");
        testing.untrack(SCOPE, EPIC, "Bad.xlsx", PIM);
        testing.untrack(SCOPE, EPIC, "A.xlsx", PIM);
        Files.delete(a);
        assertThat(testing.load(SCOPE, EPIC).files()).extracting(FileRow::name).containsExactly("Bad.xlsx");
        file("A.xlsx", 2, 1);
        testing.setFolder(SCOPE, EPIC, dir.toString());
        assertThat(testing.load(SCOPE, EPIC).files()).extracting(FileRow::state).containsExactly("untracked", "untracked");
        repo.untrack("PAY-2000", "A.xlsx", "Pia", "2026-10-07T09:00:00Z");
        testing.setFolder(SCOPE, EPIC, Files.createDirectory(dir.resolve("other")).toString());
        assertThat(repo.untracked(EPIC)).isEmpty();
        assertThat(repo.untracked("PAY-2000")).containsExactly("A.xlsx");
    }

    @Test
    void untrackWorksBeforeLoadAndMixedRequestsDoNoWork() throws IOException {
        uploaded("B.xlsx", 1, 1);
        workspace.drop(EPIC);
        assertThat(rowOf("B.xlsx").state()).isEqualTo("uploaded");
        assertThat(testing.untrack(SCOPE, EPIC, "B.xlsx", PIM).files()).isEmpty();
        Path a = file("A.xlsx", 2, 1);
        byte[] before = Files.readAllBytes(a);
        testing.load(SCOPE, EPIC);
        var mixed = List.of("A.xlsx", "B.xlsx");
        assertThatThrownBy(() -> testing.upload(SCOPE, EPIC, mixed, PIM)).hasMessageContaining("B.xlsx is not tracked");
        assertThat(repo.files(EPIC)).isEmpty();
        assertThatThrownBy(() -> testing.clear(SCOPE, EPIC, mixed, List.of(), true)).hasMessageContaining("B.xlsx is not tracked");
        assertThat(Files.readAllBytes(a)).isEqualTo(before);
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
    void createRejectsEntireWorkbookWhenSecondSheetIsIncomplete() throws IOException {
        var search = twoDeviceSheet(List.of(row(1, "FPT")));
        search.get(1).set(11, null);
        Path file = workbook().sheet("Login", twoDeviceSheet(List.of(row(1, "FPT"))))
                .sheet("Search", search).write(dir, "partial.xlsx");
        byte[] before = Files.readAllBytes(file);
        testing.setFolder(SCOPE, EPIC, dir.toString());
        testing.load(SCOPE, EPIC);

        var result = testing.toolData(SCOPE, EPIC, List.of("partial.xlsx"), Operation.CREATE).getFirst();
        assertThat(workbooks.read(file).hasToolData()).isFalse();
        assertThat(Files.readAllBytes(file)).isEqualTo(before);
        assertThat(rowOf("partial.xlsx").hasToolData()).isFalse();
        assertThat(result.issues()).singleElement().satisfies(issue -> {
            assertThat(issue.code()).isEqualTo(Code.RESULT_COLUMNS_MISSING);
            assertThat(issue.sheet()).isEqualTo("Search");
            assertThat(issue.device()).isEqualTo("iPad");
            assertThat(issue.labels()).containsOnlyKeys("note_col");
        });
    }

    @Test
    void toolDataCreatesImmediatelyAndChecksCurrentContents() {
        Path f = workbook().sheet("Login", twoDeviceSheet(List.of(row(1, "FPT", "OK"), row(2, "FPT")))).write(dir, "TC_N.xlsx");
        testing.setFolder(SCOPE, EPIC, dir.toString());
        testing.load(SCOPE, EPIC);

        var result = testing.toolData(SCOPE, EPIC, List.of("TC_N.xlsx"), Operation.CREATE).getFirst();
        assertThat(result.state()).isEqualTo(State.DONE);
        assertThat(result.issues()).isEmpty();
        assertThat(workbooks.read(f).hasToolData()).isTrue();
        assertThat(rowOf("TC_N.xlsx")).extracting(FileRow::hasToolData, FileRow::cases).containsExactly(true, 4);

        var check = testing.toolData(SCOPE, EPIC, List.of("TC_N.xlsx"), Operation.CHECK).get(0);
        assertThat(check.state()).isEqualTo(State.DONE);
        assertThat(check.issues()).isEmpty();
        var exists = testing.toolData(SCOPE, EPIC, List.of("TC_N.xlsx"), Operation.CREATE).getFirst();
        assertThat(exists.issues()).extracting(ToolIssue::code).containsExactly(Code.TOOL_DATA_EXISTS);

        file("TC_N.xlsx", 1, 0); // external change removes iPad from TOOL_DATA
        var changed = testing.toolData(SCOPE, EPIC, List.of("TC_N.xlsx"), Operation.CHECK).getFirst();
        assertThat(changed.state()).isEqualTo(State.FAILED);
        assertThat(changed.canUpdate()).isTrue();
        assertThat(changed.issues()).extracting(ToolIssue::code).containsExactly(Code.BLOCK_ADDED);
        assertThat(workbooks.read(f).blocks()).hasSize(1);
        var updated = testing.toolData(SCOPE, EPIC, List.of("TC_N.xlsx"), Operation.UPDATE).getFirst();
        assertThat(updated.state()).isEqualTo(State.DONE);
        assertThat(updated.alreadyUpToDate()).isFalse();
        assertThat(workbooks.read(f).blocks()).hasSize(2);
        var current = testing.toolData(SCOPE, EPIC, List.of("TC_N.xlsx"), Operation.UPDATE).getFirst();
        assertThat(current.alreadyUpToDate()).isTrue();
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

        assertThatThrownBy(() -> testing.toolData(SCOPE, EPIC, List.of("../outside.xlsx"), Operation.CREATE)).isInstanceOf(Invalid.class);
        assertThatThrownBy(() -> testing.toolData(SCOPE, EPIC, List.of(dir.resolve("outside.xlsx").toString()), Operation.CREATE))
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

    /**
     * Phases ITA and ITB on the anken, as a test plan has them: Login under ITA Create test case, Login and Pay under ITA
     * Execute, Login under ITB Execute, each with Create hours planned on 2026-10-12 and 13.
     */
    void testPhases() {
        if (!estimationRows.findByEpic(EPIC).isEmpty()) return;
        DetailPlanningTest.declareItaAndItb(store, EPIC);
        String create = task("ITA Create test case");
        String ita = task("ITA Execute");
        String itb = task("ITB Execute");
        estimation.save(DetailPlanningTest.ALL, EPIC, List.of(DetailPlanningTest.row(0, 0, "Login", 3, 24).withTask(create),
                DetailPlanningTest.row(0, 1, "Login", 3, 24).withTask(ita), DetailPlanningTest.row(0, 2, "Pay", 3, 16).withTask(ita),
                DetailPlanningTest.row(0, 3, "Login", 3, 24).withTask(itb)));
        List<DetailPlanService.CellIn> cells = new ArrayList<>();
        estimationRows.findByEpic(EPIC).forEach(r -> {
            cells.add(new DetailPlanService.CellIn(r.id() + ":create", "2026-10-12", 8));
            cells.add(new DetailPlanService.CellIn(r.id() + ":create", "2026-10-13", 8));
        });
        details.saveCells(DetailPlanningTest.ALL, EPIC, cells);
    }

    String task(String name) {
        return tickets.applyBatch(DetailPlanningTest.ADMIN, DetailPlanningTest.ALL, EPIC, List.of(),
                List.of(new NewTicket("t", false, null, null, "[PAY] " + name, "an", null, null, null, null, List.of()))).created().get("t");
    }

    @Test
    void onlyTheFunctionsOfAnExecuteTaskCanBeLinked() {
        testPhases();
        assertThat(testing.functions(SCOPE, EPIC)).extracting(FunctionOption::task, FunctionOption::function, FunctionOption::phase)
                .containsExactlyInAnyOrder(org.assertj.core.groups.Tuple.tuple("ITA Execute", "Login", "ITA"),
                        org.assertj.core.groups.Tuple.tuple("ITA Execute", "Pay", "ITA"),
                        org.assertj.core.groups.Tuple.tuple("ITB Execute", "Login", "ITB"));
        long a = uploaded("TC_A.xlsx", 2, 0);
        assertThatThrownBy(() -> testing.link(SCOPE, EPIC, a, "ITA Create test case", "Login")).isInstanceOf(Invalid.class)
                .hasMessageContaining("Execute");
    }

    @Test
    void aLinkMadeBeforeOnlyExecuteFunctionsCouldBeLinkedStaysListed() {
        testPhases();
        long a = uploaded("TC_A.xlsx", 2, 0);
        repo.link(a, "ITA Create test case", "Login");
        assertThat(testing.functions(SCOPE, EPIC)).filteredOn(o -> o.task().equals("ITA Create test case"))
                .singleElement().satisfies(o -> assertThat(o.fileId()).isEqualTo(a));
        assertThat(rowOf("TC_A.xlsx").phase()).isEqualTo("ITA");
    }

    @Test
    void aFileHasThePhaseOfItsLinkAndANameSuggestion() {
        testPhases();
        long ita = uploaded("ITA-Execute_Login.xlsx", 2, 0);
        long itb = uploaded("ITB-Execute_Login.xlsx", 2, 0);
        uploaded("TC_Other.xlsx", 2, 0);
        assertThat(rowOf("ITA-Execute_Login.xlsx")).extracting(FileRow::phase, FileRow::suggestion)
                .containsExactly(null, new TestingService.Suggestion("ITA Execute", "Login"));
        assertThat(rowOf("TC_Other.xlsx").suggestion()).isNull();
        assertThat(testing.summary(SCOPE, EPIC).phases()).isEmpty();

        testing.link(SCOPE, EPIC, ita, "ITA Execute", "Login");
        assertThat(rowOf("ITA-Execute_Login.xlsx")).extracting(FileRow::phase, FileRow::suggestion).containsExactly("ITA", null);
        assertThat(rowOf("ITB-Execute_Login.xlsx").suggestion()).isEqualTo(new TestingService.Suggestion("ITB Execute", "Login"));
        assertThat(testing.summary(SCOPE, EPIC).phases()).containsExactly("ITA");
        testing.link(SCOPE, EPIC, itb, "ITB Execute", "Login");
        assertThat(testing.summary(SCOPE, EPIC).phases()).containsExactly("ITA", "ITB");
        assertThat(testing.summary(SCOPE, EPIC).files()).extracting(TestingService.FileInfo::name, TestingService.FileInfo::phase)
                .contains(org.assertj.core.groups.Tuple.tuple("ITB-Execute_Login.xlsx", "ITB"),
                        org.assertj.core.groups.Tuple.tuple("TC_Other.xlsx", null));
    }

    @Test
    void theBurndownOfOnePhaseCountsOnlyItsFiles() {
        testPhases();
        long ita = uploaded("ITA-Execute_Login.xlsx", 10, 0);
        long itb = uploaded("ITB-Execute_Login.xlsx", 6, 0);
        testing.link(SCOPE, EPIC, ita, "ITA Execute", "Login");
        testing.link(SCOPE, EPIC, itb, "ITB Execute", "Login");
        assertThat(testing.burndown(SCOPE, EPIC, null, null).chart().total()).isEqualTo(16);
        var one = testing.burndown(SCOPE, EPIC, null, "ITA");
        assertThat(one.chart().total()).isEqualTo(10);
        assertThat(one.linked()).extracting(FunctionOption::fileId).containsExactly(ita);
    }

    FunctionOption plannedFunction() {
        testPhases();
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
    void togglingReclassifiesTheUploadAndDropsOnlyThePreview() {
        long id = uploaded("A.xlsx", 2, 1);
        var fn = plannedFunction();
        testing.link(SCOPE, EPIC, id, fn.task(), fn.function());
        var stored = repo.cases(EPIC);
        var managed = testing.summary(SCOPE, EPIC);
        assertThat(managed.manageScope()).isTrue();
        assertThat(testing.setManageScope(SCOPE, EPIC, true).loadedAt()).isNotNull();
        var source = testing.setManageScope(SCOPE, EPIC, false);
        assertThat(source.loadedAt()).isNull();
        assertThat(source.manageScope()).isFalse();
        assertThat(source.files().getFirst().cases()).isEqualTo(3);
        assertThatThrownBy(() -> testing.upload(SCOPE, EPIC, List.of(), PIM)).isInstanceOf(Invalid.class);
        var summary = testing.summary(SCOPE, EPIC);
        assertThat(summary.scopes()).singleElement().satisfies(group -> {
            assertThat(group.key()).isEqualTo("ALL");
            assertThat(group.label()).isEqualTo("All");
            assertThat(group.excluded()).isFalse();
        });
        assertThat(summary.rows()).singleElement().satisfies(r -> assertThat(r.total()).isEqualTo(3));
        assertThat(testing.daily(SCOPE, EPIC).rows().getFirst().executed()).isEqualTo(2);
        assertThat(testing.burndown(SCOPE, EPIC, null, null).chart().total()).isEqualTo(3);
        assertThat(testing.functions(SCOPE, EPIC)).filteredOn(o -> o.fileId() != null)
                .singleElement().satisfies(o -> assertThat(o.counts().total()).isEqualTo(3));
        assertThat(testing.cases(SCOPE, EPIC, List.of())).allMatch(c -> c.scopeGroup().equals("ALL"));
        testing.setManageScope(SCOPE, EPIC, true);
        assertThat(testing.summary(SCOPE, EPIC)).isEqualTo(managed);
        assertThat(repo.cases(EPIC)).isEqualTo(stored);
    }

    @Test
    void unmanagedUploadKeepsMappedScopesAndMissingValuesFallBackWhenReenabled() {
        testing.setManageScope(SCOPE, EPIC, false);
        testing.setFolder(SCOPE, EPIC, dir.toString());
        workbook().sheet("Login", twoDeviceSheet(List.of(row(1, "JP", "OK"), row(2, null), row(3, "FPT", "対象外"))))
                .toolData(List.of(row("Login", "iPhone", 3, 5, "A", "B", "C", "D", "E", "F", "G")))
                .write(dir, "A.xlsx");
        testing.load(SCOPE, EPIC);
        testing.upload(SCOPE, EPIC, List.of(), PIM);
        assertThat(rowOf("A.xlsx").cases()).isEqualTo(2);
        assertThat(testing.summary(SCOPE, EPIC).rows().getFirst().total()).isEqualTo(2);
        testing.setManageScope(SCOPE, EPIC, true);
        assertThat(testing.cases(SCOPE, EPIC, List.of())).extracting(TestingService.CaseRow::scopeGroup)
                .containsExactly("JP", "Other", "FPT");
    }

    @Test
    void blankScopeMappingsAreCheckableButCannotReplaceTheUploadUntilRepaired() {
        String name = "A.xlsx";
        var names = List.of(name);
        workbook().sheet("Login", twoDeviceSheet(List.of(row(1, "FPT", "OK")))).write(dir, name);
        testing.setManageScope(SCOPE, EPIC, false);
        testing.setFolder(SCOPE, EPIC, dir.toString());
        testing.load(SCOPE, EPIC);
        assertThat(testing.toolData(SCOPE, EPIC, names, Operation.CREATE).getFirst().state()).isEqualTo(State.DONE);
        testing.upload(SCOPE, EPIC, names, PIM);
        assertThat(rowOf(name).cases()).isEqualTo(2);
        assertThat(testing.clear(SCOPE, EPIC, names, List.of(), false).getFirst().rows()).isOne();
        assertThat(testing.clear(SCOPE, EPIC, names, List.of(), true).getFirst().error()).isNull();
        assertThat(rowOf(name).changed()).isOne();
        testing.setManageScope(SCOPE, EPIC, true);
        testing.load(SCOPE, EPIC);
        assertThat(rowOf(name).hasToolData()).isTrue();
        assertThat(rowOf(name).error()).contains("Check");
        assertThatThrownBy(() -> testing.upload(SCOPE, EPIC, names, PIM)).isInstanceOf(Invalid.class);
        testing.upload(SCOPE, EPIC, List.of(), PIM);
        assertThat(testing.cases(SCOPE, EPIC, List.of())).hasSize(2).allMatch(c -> c.scopeGroup().equals("Other"));
        var check = testing.toolData(SCOPE, EPIC, names, Operation.CHECK).getFirst();
        assertThat(check.canUpdate()).isTrue();
        assertThat(check.issues()).extracting(ToolIssue::field).containsExactly("scope_col", "scope_col");
        assertThat(testing.toolData(SCOPE, EPIC, names, Operation.UPDATE).getFirst().state()).isEqualTo(State.DONE);
        assertThat(rowOf(name).error()).isNull();
        assertThat(rowOf(name).cases()).isEqualTo(2);
        assertThat(testing.toolData(SCOPE, EPIC, names, Operation.CHECK).getFirst().state()).isEqualTo(State.DONE);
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

        var view = testing.burndown(SCOPE, EPIC, null, null);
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
        var view = testing.burndown(SCOPE, EPIC, null, null);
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
