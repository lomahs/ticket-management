package tracker.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static tracker.TestWorkbookFiles.row;
import static tracker.TestWorkbookFiles.twoDeviceSheet;
import static tracker.TestWorkbookFiles.workbook;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.annotation.DirtiesContext;

import tracker.DemoTest;
import tracker.application.AppError.Invalid;
import tracker.application.settings.SettingsStore;
import tracker.application.ports.TestWorkbooks;
import tracker.application.ports.TestWorkbooks.Operation;
import tracker.domain.testing.ToolIssue;
import tracker.domain.testing.ToolIssue.Code;
import tracker.application.ports.TestingRepository;
import tracker.application.service.AllocationService;
import tracker.application.service.TestingRuns.State;
import tracker.application.service.TestingConfigService;
import tracker.application.service.TestingService;
import tracker.application.service.TestingWorkspace;
import tracker.application.service.TestingService.FileRow;
import tracker.application.service.TestingService.AutoLink;
import tracker.application.service.TestingService.FunctionOption;
import tracker.application.service.TestingService.PlanCell;
import tracker.application.service.TestingService.ExecuteFunction;
import tracker.application.service.TestingService.ExecuteTask;
import tracker.application.service.TestingService.Suggestion;
import tracker.application.ports.IssueRepository;
import tracker.domain.Issue;
import tracker.domain.IssueKind;
import tracker.domain.Status;
import tracker.domain.StepKind;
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
    @Autowired TestingConfigService configs;
    @Autowired TestingWorkspace workspace;
    @Autowired TestWorkbooks workbooks;
    @MockitoSpyBean TestingRepository repo;
    @MockitoSpyBean AllocationService allocations;
    @MockitoSpyBean TrackerContextLoader context;
    @Autowired SettingsStore store;
    @Autowired IssueRepository issues;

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
    void aPhaseLessUploadIsInNoPhaseOfSummaryDailyOrDetail() {
        long id = uploaded("Unassigned.xlsx", 3, 1);

        assertThat(testing.summary(SCOPE, EPIC).files()).isEmpty();
        assertThat(testing.summary(SCOPE, EPIC).rows()).isEmpty();
        assertThat(testing.summary(SCOPE, EPIC, true).files()).extracting(TestingService.FileInfo::epic).containsExactly(EPIC);
        assertThat(testing.summary(SCOPE, EPIC, true).files()).extracting(TestingService.FileInfo::id).containsExactly(id);
        assertThat(testing.daily(SCOPE, EPIC).rows()).isEmpty();
        assertThat(testing.cases(SCOPE, EPIC, List.of())).isEmpty();
        // the file's own Detail still opens
        assertThat(testing.cases(SCOPE, EPIC, List.of(), id)).hasSize(4);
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
        assertThat(testing.summary(SCOPE, EPIC, true).files()).extracting(TestingService.FileInfo::name).containsExactly("TC_A.xlsx");
    }

    /** Test cases uploaded to an anken appear only in that anken: another anken's screens and writes never reach them. */
    @Test
    void anUploadIsSeenOnlyInItsAnken() {
        String other = "PAY-1300";
        AnkenScope both = new AnkenScope(Set.of(EPIC, other));
        file("TC_A.xlsx", 3, 1);
        testing.setFolder(both, EPIC, dir.toString());
        testing.load(both, EPIC);
        testing.upload(both, EPIC, List.of(), PIM);
        long id = rowOf("TC_A.xlsx").id();
        jiraPhases();
        testing.setPhase(both, EPIC, List.of(id), "ITA");
        assertThat(testing.summary(both, EPIC).rows()).isNotEmpty();

        assertThat(testing.source(both, other).files()).isEmpty();
        assertThat(testing.summary(both, other).files()).isEmpty();
        assertThat(testing.summary(both, other).rows()).isEmpty();
        assertThat(testing.daily(both, other).rows()).isEmpty();
        assertThat(testing.cases(both, other, List.of())).isEmpty();
        assertThat(testing.burndown(both, other, id, null).chart().total()).isZero();
        assertThat(testing.functions(both, other)).isEmpty();
        assertThatThrownBy(() -> testing.setTask(both, other, List.of(id), null)).isInstanceOf(tracker.application.AppError.NotFound.class);
        assertThatThrownBy(() -> testing.remove(both, other, id)).isInstanceOf(tracker.application.AppError.NotFound.class);
        assertThatThrownBy(() -> testing.link(both, other, id, null)).isInstanceOf(tracker.application.AppError.NotFound.class);
        assertThat(rowOf("TC_A.xlsx").state()).isEqualTo("same");
    }

    @Test
    void movingTheFolderRootKeepsOneUploadAndItsLink() throws IOException {
        jiraPhases();
        Path child = Files.createDirectory(dir.resolve("ITA"));
        Files.move(file("Login.xlsx", 3, 1), child.resolve("Login.xlsx"));
        testing.setFolder(SCOPE, EPIC, child.toString());
        testing.load(SCOPE, EPIC);
        long id = testing.upload(SCOPE, EPIC, List.of(), PIM).files().getFirst().id();
        testing.setPhase(SCOPE, EPIC, List.of(id), "ITA");
        testing.setTask(SCOPE, EPIC, List.of(id), ITA);
        testing.link(SCOPE, EPIC, id, "Login");
        var daily = testing.daily(SCOPE, EPIC);
        var chart = testing.burndown(SCOPE, EPIC, null, null).chart();
        testing.setFolder(SCOPE, EPIC, dir.toString());
        assertThat(testing.load(SCOPE, EPIC).files()).singleElement()
                .extracting(FileRow::id, FileRow::name, FileRow::state, FileRow::phase, FileRow::taskKey, FileRow::function)
                .containsExactly(id, "ITA/Login.xlsx", "same", "ITA", ITA, "Login");
        testing.upload(SCOPE, EPIC, List.of(), PIM);
        assertThat(repo.files(EPIC)).singleElement().extracting(TestingRepository.TestFile::name).isEqualTo("ITA/Login.xlsx");
        assertThat(testing.functions(SCOPE, EPIC)).singleElement().satisfies(f -> {
            assertThat(f.fileId()).isEqualTo(id);
            assertThat(f.counts().total()).isEqualTo(3);
        });
        assertThat(testing.cases(SCOPE, EPIC, List.of())).hasSize(4);
        assertThat(testing.daily(SCOPE, EPIC)).isEqualTo(daily);
        assertThat(testing.burndown(SCOPE, EPIC, null, null).chart()).isEqualTo(chart);
    }

    @Test
    void duplicatesUseTheLoadedTimeThenPathAndAnExplicitPromotionKeepsTheLink() throws IOException {
        jiraPhases();
        for (String folder : List.of("A", "B", "C")) Files.createDirectory(dir.resolve(folder));
        String a = "A/Login.xlsx", b = "B/login.XLSX", c = "C/Login.xlsx";
        Files.setLastModifiedTime(file(a, 1, 1), FileTime.fromMillis(10000));
        Files.setLastModifiedTime(file(b, 2, 1), FileTime.fromMillis(20000));
        Files.setLastModifiedTime(file(c, 3, 1), FileTime.fromMillis(20000));
        testing.setFolder(SCOPE, EPIC, dir.toString());
        assertThat(testing.load(SCOPE, EPIC).files()).extracting(FileRow::state, FileRow::countedFile)
                .containsExactly(tuple("duplicate", b), tuple("new", b), tuple("duplicate", b));
        assertThat(rowOf(a).sameName()).containsExactlyInAnyOrder(b, c);
        testing.upload(SCOPE, EPIC, List.of(), PIM);
        long id = rowOf(b).id();
        assertThat(repo.cases(EPIC, id)).hasSize(3);
        testing.setPhase(SCOPE, EPIC, List.of(id), "ITA");
        testing.setTask(SCOPE, EPIC, List.of(id), ITA);
        testing.link(SCOPE, EPIC, id, "Login");
        testing.upload(SCOPE, EPIC, List.of(c, a), PIM);
        assertThat(rowOf(c).id()).isEqualTo(id);
        assertThat(repo.cases(EPIC, id)).hasSize(4);
        testing.upload(SCOPE, EPIC, List.of(a), PIM);
        testing.load(SCOPE, EPIC);
        testing.upload(SCOPE, EPIC, List.of(b, a, c), PIM);
        assertThat(rowOf(a)).extracting(FileRow::id, FileRow::function, FileRow::state).containsExactly(id, "Login", "same");
        assertThat(rowOf(b)).extracting(FileRow::id, FileRow::state).containsExactly(null, "duplicate");
        assertThat(repo.files(EPIC)).hasSize(1);
        assertThat(repo.cases(EPIC, id)).hasSize(2);
        Files.writeString(dir.resolve(a), "broken");
        testing.load(SCOPE, EPIC);
        testing.upload(SCOPE, EPIC, List.of(), PIM);
        assertThat(rowOf(a)).extracting(FileRow::id, FileRow::state).containsExactly(id, "error");
        assertThat(repo.cases(EPIC, id)).hasSize(2);
    }

    @Test
    void createAndUpdateOnOtherCopiesKeepTheChoiceFromLoad() throws IOException {
        Files.createDirectory(dir.resolve("old"));
        Files.createDirectory(dir.resolve("older"));
        Path a = file("A.xlsx", 1, 0);
        Path b = file("old/A.xlsx", 2, 0);
        Path c = workbook().sheet("Login", twoDeviceSheet(List.of(row(1, "FPT")))).write(dir, "older/A.xlsx");
        Files.setLastModifiedTime(a, FileTime.fromMillis(20000));
        for (Path path : List.of(b, c)) Files.setLastModifiedTime(path, FileTime.fromMillis(10000));
        testing.setFolder(SCOPE, EPIC, dir.toString());
        testing.load(SCOPE, EPIC);
        assertThat(testing.toolData(SCOPE, EPIC, List.of("older/A.xlsx"), Operation.CREATE).getFirst().state()).isEqualTo(State.DONE);
        assertThat(testing.toolData(SCOPE, EPIC, List.of("old/A.xlsx"), Operation.UPDATE).getFirst().state()).isEqualTo(State.DONE);
        assertThat(rowOf("old/A.xlsx").blocks()).isEqualTo(2);
        assertThat(rowOf("older/A.xlsx").blocks()).isEqualTo(2);
        assertThat(testing.source(SCOPE, EPIC).files()).allMatch(f -> f.countedFile().equals("A.xlsx"));
        testing.upload(SCOPE, EPIC, List.of(), PIM);
        assertThat(rowOf("A.xlsx").id()).isNotNull();
    }

    @Test
    void untrackingIsPerPathAndRemoveRefusesEvenAnUntrackedCopy() throws IOException {
        long id = uploaded("A.xlsx", 1, 0);
        Files.createDirectory(dir.resolve("other"));
        file("other/a.xlsx", 2, 1);
        testing.load(SCOPE, EPIC);
        assertThatThrownBy(() -> testing.remove(SCOPE, EPIC, id)).isInstanceOf(Invalid.class);
        testing.untrack(SCOPE, EPIC, "A.xlsx", PIM);
        assertThat(rowOf("A.xlsx").id()).isNull();
        assertThat(rowOf("other/a.xlsx").id()).isEqualTo(id);
        testing.untrack(SCOPE, EPIC, "other/a.xlsx", PIM);
        Files.delete(dir.resolve("A.xlsx"));
        testing.load(SCOPE, EPIC);
        assertThat(rowOf("other/a.xlsx")).extracting(FileRow::state, FileRow::id).containsExactly("untracked", id);
        assertThatThrownBy(() -> testing.remove(SCOPE, EPIC, id)).isInstanceOf(Invalid.class);
        testing.upload(SCOPE, EPIC, List.of(), PIM);
        assertThat(repo.cases(EPIC, id)).hasSize(2);
        testing.track(SCOPE, EPIC, "other/a.xlsx");
        testing.upload(SCOPE, EPIC, List.of(), PIM);
        assertThat(repo.cases(EPIC, id)).hasSize(3);
    }

    @Test
    void noBlocksAndNoRowsCannotReplaceResultsButNysAndJpAreValid() {
        long id = uploaded("A.xlsx", 2, 1);
        var saved = repo.cases(EPIC, id);
        var block = row("Login", "Phone", 3, 3, "A", "B", "C", "D", "E", "F", "G");
        for (boolean noBlocks : List.of(true, false)) {
            workbook().sheet("Login", twoDeviceSheet(List.of(row(1, null))))
                    .toolData(noBlocks ? List.of() : List.of(block)).write(dir, "A.xlsx");
            testing.load(SCOPE, EPIC);
            assertThat(rowOf("A.xlsx").hasToolData()).isTrue();
            assertThat(rowOf("A.xlsx").error()).contains("Check TOOL_DATA");
            assertThatThrownBy(() -> testing.upload(SCOPE, EPIC, List.of("A.xlsx"), PIM)).isInstanceOf(Invalid.class);
            testing.upload(SCOPE, EPIC, List.of(), PIM);
            assertThat(repo.cases(EPIC, id)).isEqualTo(saved);
        }
        for (String scope : List.of("FPT", "JP")) {
            workbook().sheet("Login", twoDeviceSheet(List.of(row(1, scope))))
                    .toolData(List.of(block)).write(dir, "A.xlsx");
            testing.load(SCOPE, EPIC);
            testing.upload(SCOPE, EPIC, List.of("A.xlsx"), PIM);
            assertThat(repo.cases(EPIC, id)).singleElement().satisfies(tc -> {
                assertThat(tc.scope()).isEqualTo(scope);
                assertThat(tc.result()).isEmpty();
            });
        }
    }

    @Test
    void hiddenSubtreesDoNotCompeteWithVisibleFiles() throws IOException {
        Files.createDirectories(dir.resolve(".backup/archive"));
        file(".backup/archive/A.xlsx", 2, 1);
        file("A.xlsx", 1, 1);
        testing.setFolder(SCOPE, EPIC, dir.toString());
        assertThat(testing.load(SCOPE, EPIC).files()).singleElement().satisfies(row -> {
            assertThat(row.name()).isEqualTo("A.xlsx");
            assertThat(row.sameName()).isEmpty();
            assertThat(row.countedFile()).isNull();
        });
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
    void untrackingKeepsResultsAndLinkAndKeepsTheWorkbookOutOfBulkOperations() throws IOException {
        jiraPhases();
        String name = "ITA-Execute_Login.xlsx";
        long id = uploaded(name, 2, 1);
        long other = uploaded("ITB-Execute_Login.xlsx", 3, 1);
        testing.setPhase(SCOPE, EPIC, List.of(id), "ITA");
        testing.setTask(SCOPE, EPIC, List.of(id), ITA);
        testing.link(SCOPE, EPIC, id, "Login");
        testing.setPhase(SCOPE, EPIC, List.of(other), "ITB");
        testing.setTask(SCOPE, EPIC, List.of(other), ITB);
        testing.link(SCOPE, EPIC, other, "Login");
        Path path = dir.resolve(name);
        byte[] before = Files.readAllBytes(path);
        Files.write(path, Files.readAllBytes(dir.resolve("ITB-Execute_Login.xlsx")));
        before = Files.readAllBytes(path);
        testing.untrack(SCOPE, EPIC, name, PIM);
        assertThat(rowOf(name)).extracting(FileRow::id, FileRow::state, FileRow::taskKey, FileRow::function, FileRow::phase, FileRow::cases)
                .containsExactly(id, "untracked", ITA, "Login", "ITA", 2);
        workspace.drop(EPIC);
        testing.load(SCOPE, EPIC);
        testing.upload(SCOPE, EPIC, List.of(), PIM);
        assertThat(repo.cases(EPIC, id)).hasSize(3);
        assertThat(testing.summary(SCOPE, EPIC).files()).extracting(TestingService.FileInfo::id).containsExactlyInAnyOrder(id, other);
        assertThat(testing.cases(SCOPE, EPIC, List.of())).extracting(TestingService.CaseRow::fileId).contains(id, other);
        assertThat(testing.burndown(SCOPE, EPIC, null, null).linked()).extracting(FunctionOption::fileId).containsExactlyInAnyOrder(id, other);
        assertThat(testing.functions(SCOPE, EPIC)).extracting(FunctionOption::fileId).containsExactlyInAnyOrder(id, other);
        var plan = testing.clear(SCOPE, EPIC, List.of(), List.of(), false, Map.of()).getFirst();
        assertThat(plan.file()).isEqualTo("ITB-Execute_Login.xlsx");
        var applied = testing.clear(SCOPE, EPIC, List.of(), List.of(), true, Map.of(plan.file(), plan.token()));
        assertThat(applied).singleElement().satisfies(r -> {
            assertThat(r.file()).isEqualTo(plan.file());
            assertThat(r.error()).isNull();
        });
        assertThat(Files.readAllBytes(path)).isEqualTo(before);
        testing.track(SCOPE, EPIC, name);
        assertThat(rowOf(name)).extracting(FileRow::state, FileRow::id, FileRow::taskKey, FileRow::function)
                .containsExactly("changed", id, ITA, "Login");
        assertThat(repo.files(EPIC)).hasSize(2);
    }

    @Test
    void anUntrackedUploadOutOfTheFolderStaysListed() throws IOException {
        long id = uploaded("B.xlsx", 1, 1);
        Files.delete(dir.resolve("B.xlsx"));
        testing.untrack(SCOPE, EPIC, "B.xlsx", PIM);
        workspace.drop(EPIC);
        testing.load(SCOPE, EPIC);
        assertThat(rowOf("B.xlsx")).extracting(FileRow::id, FileRow::state).containsExactly(id, "untracked");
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
        assertThat(testing.untrack(SCOPE, EPIC, "B.xlsx", PIM).files()).extracting(FileRow::name, FileRow::state)
                .containsExactly(tuple("B.xlsx", "untracked"));
        Path a = file("A.xlsx", 2, 1);
        byte[] before = Files.readAllBytes(a);
        testing.load(SCOPE, EPIC);
        var mixed = List.of("A.xlsx", "B.xlsx");
        assertThatThrownBy(() -> testing.upload(SCOPE, EPIC, mixed, PIM)).hasMessageContaining("B.xlsx is not tracked");
        assertThat(repo.files(EPIC)).extracting(TestingRepository.TestFile::name).containsExactly("B.xlsx");
        assertThatThrownBy(() -> testing.clear(SCOPE, EPIC, mixed, List.of(), true, Map.of())).hasMessageContaining("B.xlsx is not tracked");
        assertThat(Files.readAllBytes(a)).isEqualTo(before);
    }

    @Test
    void aFileGoneFromTheFolderStaysUntilRemoved() throws IOException {
        Path a = file("TC_A.xlsx", 3, 1);
        testing.setFolder(SCOPE, EPIC, dir.toString());
        testing.load(SCOPE, EPIC);
        testing.upload(SCOPE, EPIC, List.of(), PIM);
        jiraPhases();
        testing.setPhase(SCOPE, EPIC, List.of(rowOf("TC_A.xlsx").id()), "ITA");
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
    void removalChecksDiskAgainEvenAfterAnEmptyLoad() throws IOException {
        testing.setFolder(SCOPE, EPIC, dir.toString());
        long a = repo.upload(EPIC, "A.xlsx", 1, List.of(), "Pia", "now");
        long b = repo.upload(EPIC, "B.xlsx", 1, List.of(), "Pia", "now");
        testing.load(SCOPE, EPIC);
        Path restored = Files.writeString(Files.createDirectory(dir.resolve("new")).resolve("b.xlsx"), "unreadable workbook");
        assertThatThrownBy(() -> testing.remove(SCOPE, EPIC, List.of(a, b))).isInstanceOf(Invalid.class).hasMessageContaining("B.xlsx");
        assertThat(repo.files(EPIC)).hasSize(2);
        Files.delete(restored);
        Files.delete(restored.getParent());
        Files.delete(dir);
        assertThatThrownBy(() -> testing.remove(SCOPE, EPIC, a)).isInstanceOf(Invalid.class).hasMessageContaining(dir.toString());
        assertThat(repo.files(EPIC)).hasSize(2);
    }

    @Test
    void hiddenUnreadableDirectoryDoesNotBlockRemovalButUnreadableWorkbookStillExists() throws IOException {
        testing.setFolder(SCOPE, EPIC, dir.toString());
        Path hidden = Files.createDirectory(dir.resolve(".Trashes"));
        Path workbook = file("Keep.xlsx", 1, 0);
        long gone = repo.upload(EPIC, "Gone.xlsx", 1, List.of(), "Pia", "now");
        long keep = repo.upload(EPIC, "Keep.xlsx", 1, List.of(), "Pia", "now");
        var permissions = Files.getPosixFilePermissions(hidden);
        var filePermissions = Files.getPosixFilePermissions(workbook);
        try {
            Files.setPosixFilePermissions(hidden, Set.of());
            Files.setPosixFilePermissions(workbook, Set.of());
            org.junit.jupiter.api.Assumptions.assumeFalse(Files.isReadable(hidden));
            assertThat(testing.load(SCOPE, EPIC).unreadableFolder()).isNull();
            testing.remove(SCOPE, EPIC, gone);
            assertThatThrownBy(() -> testing.remove(SCOPE, EPIC, keep)).isInstanceOf(Invalid.class).hasMessageContaining("Keep.xlsx");
        } finally {
            Files.setPosixFilePermissions(hidden, permissions);
            Files.setPosixFilePermissions(workbook, filePermissions);
        }
    }

    @Test
    void unreadableRootKeepsTheLastGoodLoadAndRefusesRemoval() throws IOException {
        long id = uploaded("Keep.xlsx", 1, 0);
        var good = workspace.get(EPIC);
        var permissions = Files.getPosixFilePermissions(dir);
        try {
            Files.setPosixFilePermissions(dir, Set.of());
            org.junit.jupiter.api.Assumptions.assumeFalse(Files.isReadable(dir));
            assertThatThrownBy(() -> testing.load(SCOPE, EPIC)).isInstanceOf(Invalid.class).hasMessageContaining(dir.toString());
            assertThat(workspace.get(EPIC)).isSameAs(good);
            assertThatThrownBy(() -> testing.remove(SCOPE, EPIC, id)).isInstanceOf(Invalid.class).hasMessageContaining(dir.toString());
        } finally {
            Files.setPosixFilePermissions(dir, permissions);
        }
    }

    @Test
    void unreadableSubfolderPreventsRemoval() throws IOException {
        testing.setFolder(SCOPE, EPIC, dir.toString());
        long id = repo.upload(EPIC, "A.xlsx", 1, List.of(), "Pia", "now");
        Path folder = Files.createDirectory(dir.resolve("private"));
        var permissions = Files.getPosixFilePermissions(folder);
        try {
            Files.setPosixFilePermissions(folder, Set.of());
            org.junit.jupiter.api.Assumptions.assumeFalse(Files.isReadable(folder));
            var source = testing.load(SCOPE, EPIC);
            assertThat(source.unreadableFolder()).isEqualTo(folder.toString());
            assertThatThrownBy(() -> testing.remove(SCOPE, EPIC, id)).isInstanceOf(Invalid.class).hasMessageContaining("private");
        } finally {
            Files.setPosixFilePermissions(folder, permissions);
        }
    }

    @Test
    void removalWithoutConfiguredFolderStillWorks() {
        long id = repo.upload(EPIC, "A.xlsx", 1, List.of(), "Pia", "now");
        assertThat(testing.remove(SCOPE, EPIC, id).files()).isEmpty();
    }

    @Test
    void removingSeveralFilesIsAllOrNothing() throws IOException {
        Path a = file("TC_A.xlsx", 3, 1);
        Path b = file("TC_B.xlsx", 2, 0);
        file("TC_C.xlsx", 1, 0);
        testing.setFolder(SCOPE, EPIC, dir.toString());
        testing.load(SCOPE, EPIC);
        testing.upload(SCOPE, EPIC, List.of(), PIM);
        long idA = rowOf("TC_A.xlsx").id();
        long idB = rowOf("TC_B.xlsx").id();
        long idC = rowOf("TC_C.xlsx").id();
        Files.delete(a);
        Files.delete(b);
        testing.load(SCOPE, EPIC);

        // one file still in the folder, or unknown, refuses the whole list
        assertThatThrownBy(() -> testing.remove(SCOPE, EPIC, List.of(idA, idC)))
                .isInstanceOf(Invalid.class).hasMessageContaining("TC_C.xlsx is still in the loaded folder");
        assertThatThrownBy(() -> testing.remove(SCOPE, EPIC, List.of(idA, 999_999L)))
                .isInstanceOf(tracker.application.AppError.NotFound.class);
        assertThatThrownBy(() -> testing.remove(SCOPE, EPIC, List.<Long>of())).isInstanceOf(Invalid.class);
        assertThat(repo.files(EPIC)).hasSize(3);

        assertThat(testing.remove(SCOPE, EPIC, List.of(idA, idB, idA)).files()).extracting(FileRow::name).containsExactly("TC_C.xlsx");
        assertThat(repo.cases(EPIC)).containsOnlyKeys(idC);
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
        assertThat(result.sheets()).singleElement().satisfies(sheet -> assertThat(sheet.sheet()).isEqualTo("Search"));
        assertThat(result.issues()).singleElement().satisfies(issue -> {
            assertThat(issue.code()).isEqualTo(Code.RESULT_COLUMNS_MISSING);
            assertThat(issue.sheet()).isEqualTo("Search");
            assertThat(issue.device()).isEqualTo("iPad");
            assertThat(issue.labels()).containsOnlyKeys("note_col");
        });
    }

    @Test
    void checkOffersUpdateForWrongOrderOnlyWhenMappingsDiffer() throws Exception {
        var names = List.of("order.xlsx");
        Path file = workbook().sheet("Login", List.of(row(null, null, "iPhone"),
                        row("No.", "担当者", "結果", "確認者", "確認日", "Ticket", "Note"),
                        row(1, "FPT", "OK", "an", "2026-12-20")))
                .toolData(List.of(row("Login", "iPhone", 3, 3, "A", "B", "C", "D", "E", "F", "G")))
                .write(dir, names.getFirst());
        testing.setFolder(SCOPE, EPIC, dir.toString());
        testing.load(SCOPE, EPIC);
        byte[] before = Files.readAllBytes(file);
        var check = testing.toolData(SCOPE, EPIC, names, Operation.CHECK, true).getFirst();
        assertThat(check.state()).isEqualTo(State.FAILED);
        assertThat(check.canUpdate()).isTrue();
        assertThat(check.issues()).extracting(ToolIssue::code).containsExactly(Code.RESULT_COLUMNS_ORDER);
        assertThat(check.sheets().getFirst().errors()).isEqualTo(3);
        assertThat(Files.readAllBytes(file)).isEqualTo(before);
        var normal = testing.toolData(SCOPE, EPIC, names, Operation.UPDATE).getFirst();
        assertThat(normal.state()).isEqualTo(State.FAILED);
        assertThat(Files.readAllBytes(file)).isEqualTo(before);

        var updated = testing.toolData(SCOPE, EPIC, names, Operation.UPDATE, true).getFirst();
        assertThat(updated.state()).isEqualTo(State.DONE);
        assertThat(updated.alreadyUpToDate()).isFalse();
        assertThat(workbooks.read(file).cases().getFirst().pic()).isEqualTo("an");
        byte[] after = Files.readAllBytes(file);
        var current = testing.toolData(SCOPE, EPIC, names, Operation.CHECK).getFirst();
        assertThat(current.state()).isEqualTo(State.FAILED);
        assertThat(current.canUpdate()).isFalse();
        assertThat(testing.toolData(SCOPE, EPIC, names, Operation.UPDATE, true).getFirst().alreadyUpToDate()).isTrue();
        assertThat(Files.readAllBytes(file)).isEqualTo(after);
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
        assertThat(changed.sheets()).hasSize(1);
        assertThat(result.sheets()).isEmpty();
        assertThat(check.sheets()).isEmpty();
        assertThat(exists.sheets()).isEmpty();
        assertThat(updated.sheets()).isEmpty();
        var current = testing.toolData(SCOPE, EPIC, List.of("TC_N.xlsx"), Operation.UPDATE).getFirst();
        assertThat(current.alreadyUpToDate()).isTrue();
    }

    @Test
    void clearPreviewsThenApplies() {
        Path f = file("TC_A.xlsx", 3, 2);
        testing.setFolder(SCOPE, EPIC, dir.toString());
        testing.load(SCOPE, EPIC);

        var plan = testing.clear(SCOPE, EPIC, List.of("TC_A.xlsx"), List.of("Cancel"), false, Map.of()).get(0);
        assertThat(plan.rows()).isEqualTo(3);
        assertThat(workbooks.read(f).cases()).filteredOn(c -> c.result().equals("OK")).hasSize(3);

        assertThat(testing.clear(SCOPE, EPIC, List.of("TC_A.xlsx"), List.of(), true,
                Map.of(plan.file(), plan.token())).getFirst().error()).containsIgnoringCase("preview");
        assertThat(testing.clear(SCOPE, EPIC, List.of("TC_A.xlsx"), List.of("Cancel"), true,
                Map.of()).getFirst().error()).containsIgnoringCase("preview");
        testing.clear(SCOPE, EPIC, List.of("TC_A.xlsx"), List.of("Cancel"), true, Map.of("TC_A.xlsx", plan.token()));
        assertThat(workbooks.read(f).cases()).filteredOn(c -> c.result().equals("OK")).isEmpty();
        assertThatThrownBy(() -> testing.clear(SCOPE, EPIC, List.of("TC_A.xlsx"), List.of("Nope"), false, Map.of())).isInstanceOf(Invalid.class);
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
        assertThatThrownBy(() -> testing.clear(SCOPE, EPIC, List.of("TC_Z.xlsx"), List.of(), true, Map.of())).isInstanceOf(Invalid.class);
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
        assertThat(testing.summary(SCOPE, EPIC, true).files()).extracting(TestingService.FileInfo::name).containsExactly("TC_A.xlsx");
    }

    static final String ITA = "PAY-9101";
    static final String ITA_CREATE = "PAY-9102";
    static final String ITB = "PAY-9103";
    static final String UAT = "PAY-9104";

    /**
     * Tasks in Jira as a test plan has them: ITA Execute (Login, Pay, Card-Pay), ITA Create test case (Login) and ITB Execute
     * (Login), whose phases ITA and ITB are declared in Phase & Task, and UAT Execute (Refund), whose phase is not. Each
     * function's Create sub-task is planned on 2026-10-12 and 13.
     */
    void jiraPhases() {
        if (issues.findByKey(ITA).isPresent()) return;
        DetailPlanningTest.declareItaAndItb(store, EPIC);
        jiraTask(ITA, "[PAY] ITA Execute");
        jiraTask(ITA_CREATE, "[PAY] ITA Create test case");
        jiraTask(ITB, "[PAY] ITB Execute");
        jiraTask(UAT, "[PAY] UAT Execute");
        subtask("PAY-9111", ITA, "Login", StepKind.CREATE, 16);
        subtask("PAY-9112", ITA, "Login", StepKind.BAL_REVIEW, 2);
        subtask("PAY-9113", ITA, "Pay", StepKind.CREATE, 8);
        subtask("PAY-9114", ITA, "Card-Pay", StepKind.CREATE, 8);
        subtask("PAY-9121", ITA_CREATE, "Login", StepKind.CREATE, 8);
        subtask("PAY-9131", ITB, "Login", StepKind.CREATE, 8);
        subtask("PAY-9141", UAT, "Refund", StepKind.CREATE, 16);
    }

    void jiraTask(String key, String summary) {
        issues.save(new Issue(key, "PAY", EPIC, null, IssueKind.PARENT, summary, "", Status.NYS, "an", null, null, 0, 0,
                "2026-10-01", "To Do", null, null, null, List.of(), List.of()));
    }

    void subtask(String key, String task, String function, StepKind step, double hours) {
        issues.save(new Issue(key, "PAY", EPIC, task, IssueKind.SUBTASK, "[PAY][LocalTask][X]_" + function + "_" + step, "",
                Status.NYS, "an", "2026-10-12", "2026-10-13", hours, hours, "2026-10-01", "To Do", task + ":" + function, function,
                step, List.of(), List.of()));
    }

    @Test
    void trackedTasksIncludeEmptyTasksAndOnlyTheirDistinctCreateFunctions() {
        jiraPhases();
        jiraTask("PAY-9150", "[PAY] ITA Prepare");
        subtask("PAY-9151", ITA, "Review only", StepKind.BAL_REVIEW, 2);
        subtask("PAY-9152", ITA, "Login", StepKind.CREATE, 2);
        assertThat(testing.tasks(SCOPE, EPIC)).noneMatch(task -> task.key().equals(UAT));
        assertThat(testing.tasks(SCOPE, EPIC)).filteredOn(task -> List.of(ITA, ITA_CREATE, ITB, "PAY-9150").contains(task.key()))
                .extracting(ExecuteTask::key, ExecuteTask::name, ExecuteTask::phase,
                        t -> t.functions().stream().map(ExecuteFunction::function).toList())
                .containsExactly(tuple(ITA_CREATE, "ITA Create test case", "ITA", List.of("Login")),
                        tuple(ITA, "ITA Execute", "ITA", List.of("Card-Pay", "Login", "Pay")),
                        tuple("PAY-9150", "ITA Prepare", "ITA", List.of()),
                        tuple(ITB, "ITB Execute", "ITB", List.of("Login")));
    }

    @Test
    void phaseOnlyFilesAppearInBothScopeGroupsUntilThePhaseGoesAway() {
        jiraPhases();
        long a = uploaded("A.xlsx", 3, 1);
        long b = uploaded("B.xlsx", 2, 1);
        uploaded("Other.xlsx", 4, 2);
        testing.setPhase(SCOPE, EPIC, List.of(a, b), "ITB");
        var summary = testing.summary(SCOPE, EPIC);
        assertThat(summary.phases()).containsExactly("ITB");
        assertThat(summary.files()).extracting(TestingService.FileInfo::id).containsExactly(a, b);
        assertThat(summary.rows()).extracting(r -> tuple(r.fileId(), r.scopeGroup(), r.total()))
                .containsExactlyInAnyOrder(tuple(a, "FPT", 3), tuple(a, "JP", 1), tuple(b, "FPT", 2), tuple(b, "JP", 1));
        assertThat(testing.burndown(SCOPE, EPIC, null, null).linked()).isEmpty();
        store.update(s -> s.anken.get(EPIC).structure = tracker.domain.WorkStructure.empty());
        assertThat(rowOf("A.xlsx").phase()).isNull();
        assertThat(testing.summary(SCOPE, EPIC).files()).isEmpty();
        assertThat(testing.summary(SCOPE, EPIC, true).files()).hasSize(3);
    }

    @Test
    void phaseAndTaskBatchesValidateBeforeWritingAndKeepUnchangedLinks() {
        jiraPhases();
        long a = uploaded("A.xlsx", 2, 0);
        long b = uploaded("B.xlsx", 2, 0);
        long foreign = repo.upload("PAY-1300", "Other.xlsx", 1, List.of(), "an", "now");
        assertThatThrownBy(() -> testing.setPhase(SCOPE, EPIC, List.of(), "ITA")).isInstanceOf(Invalid.class);
        assertThatThrownBy(() -> testing.setPhase(SCOPE, EPIC, List.of(a), "UAT")).isInstanceOf(Invalid.class);
        assertThatThrownBy(() -> testing.setPhase(SCOPE, EPIC, List.of(a, foreign), "ITA"))
                .isInstanceOf(tracker.application.AppError.NotFound.class);
        assertThat(rowOf("A.xlsx").phase()).isNull();
        assertThatThrownBy(() -> testing.setTask(SCOPE, EPIC, List.of(a), ITA)).isInstanceOf(Invalid.class);
        testing.setPhase(SCOPE, EPIC, List.of(a), "ITA");
        testing.setPhase(SCOPE, EPIC, List.of(b), "ITB");
        testing.setTask(SCOPE, EPIC, List.of(a), ITA_CREATE);
        testing.link(SCOPE, EPIC, a, "Login");
        assertThatThrownBy(() -> testing.setTask(SCOPE, EPIC, List.of(a, b), ITA)).isInstanceOf(Invalid.class);
        testing.setPhase(SCOPE, EPIC, List.of(a, b), "ITA");
        assertThat(rowOf("A.xlsx").function()).isEqualTo("Login");
        testing.setPhase(SCOPE, EPIC, List.of(a), "ITB");
        assertThat(rowOf("A.xlsx")).extracting(FileRow::phase, FileRow::task, FileRow::function).containsExactly("ITB", null, null);
        testing.setPhase(SCOPE, EPIC, List.of(a), null);
        assertThat(rowOf("A.xlsx").phase()).isNull();
    }

    @Test
    void reviewOnlyFunctionsCannotBeNewlyLinkedAndOldLinksCanBeCleared() {
        jiraPhases();
        subtask("PAY-9151", ITA, "Review", StepKind.BAL_REVIEW, 2);
        long id = uploaded("Review.xlsx", 1, 0);
        testing.setPhase(SCOPE, EPIC, List.of(id), "ITA");
        testing.setTask(SCOPE, EPIC, List.of(id), ITA);
        assertThat(rowOf("Review.xlsx").suggestion()).isNull();
        assertThat(testing.autoLink(SCOPE, EPIC, List.of(id)).results()).extracting(AutoLink::outcome).containsExactly("none");
        assertThatThrownBy(() -> testing.link(SCOPE, EPIC, id, "Review")).isInstanceOf(Invalid.class);
        repo.link(id, "Review");
        assertThat(rowOf("Review.xlsx").function()).isEqualTo("Review");
        testing.link(SCOPE, EPIC, id, null);
        assertThat(rowOf("Review.xlsx").function()).isNull();
        repo.setTask(id, UAT, "UAT Execute");
        assertThatThrownBy(() -> testing.link(SCOPE, EPIC, id, "Refund")).isInstanceOf(Invalid.class);
        repo.link(id, "Refund");
        testing.setPhase(SCOPE, EPIC, List.of(id), null);
        assertThat(rowOf("Review.xlsx")).extracting(FileRow::taskKey, FileRow::function).containsExactly(null, null);
    }

    @Test
    void theFilesUploadedTogetherGetOneTaskThenEachItsFunction() {
        jiraPhases();
        long a = uploaded("A.xlsx", 2, 0);
        long b = uploaded("B.xlsx", 2, 0);
        assertThatThrownBy(() -> testing.link(SCOPE, EPIC, a, "Login")).isInstanceOf(Invalid.class).hasMessageContaining("Task");
        testing.setPhase(SCOPE, EPIC, List.of(a, b), "ITA");
        testing.setTask(SCOPE, EPIC, List.of(a, b), ITA);
        assertThat(List.of(rowOf("A.xlsx"), rowOf("B.xlsx"))).extracting(FileRow::taskKey, FileRow::task, FileRow::function, FileRow::phase)
                .containsOnly(tuple(ITA, "ITA Execute", null, "ITA"));
        testing.link(SCOPE, EPIC, a, "Login");
        assertThatThrownBy(() -> testing.link(SCOPE, EPIC, b, "Login")).isInstanceOf(Invalid.class).hasMessageContaining("A.xlsx");
        assertThatThrownBy(() -> testing.link(SCOPE, EPIC, b, "Refund")).isInstanceOf(Invalid.class);
        assertThatThrownBy(() -> testing.setTask(SCOPE, EPIC, List.of(b), UAT)).isInstanceOf(Invalid.class);
        assertThatThrownBy(() -> testing.setTask(SCOPE, EPIC, List.of(b), "PAY-1301")).isInstanceOf(Invalid.class);

        testing.setTask(SCOPE, EPIC, List.of(a), ITA); // the same Task: its function stays
        assertThat(rowOf("A.xlsx").function()).isEqualTo("Login");
        testing.setTask(SCOPE, EPIC, List.of(a), ITA_CREATE); // another Task: the function goes with the old one
        assertThat(rowOf("A.xlsx")).extracting(FileRow::task, FileRow::function, FileRow::phase).containsExactly("ITA Create test case", null, "ITA");
        testing.link(SCOPE, EPIC, b, "Login");
        assertThat(rowOf("B.xlsx").function()).isEqualTo("Login");
        testing.link(SCOPE, EPIC, b, null);
        assertThat(rowOf("B.xlsx")).extracting(FileRow::taskKey, FileRow::function).containsExactly(ITA, null);
        testing.setTask(SCOPE, EPIC, List.of(b), null);
        assertThat(rowOf("B.xlsx")).extracting(FileRow::taskKey, FileRow::task, FileRow::phase).containsExactly(null, null, "ITA");
    }

    @Test
    void aFileIsSuggestedOnlyAFunctionOfItsOwnTask() {
        jiraPhases();
        long login = uploaded("ITA-Execute_Login.xlsx", 2, 0);
        long refund = uploaded("UAT-Execute_Refund.xlsx", 2, 0);
        long create = uploaded("ITA-Create_Login.xlsx", 2, 0);
        long pay = uploaded("ITA-Execute_Pay.xlsx", 2, 0);
        long again = uploaded("Copy of ITA-Execute_Login.xlsx", 2, 0);

        // no Task: no suggestion ("bắt buộc phải gắn Task trước rồi mới gắn function trong task đó")
        assertThat(rowOf("ITA-Execute_Login.xlsx").suggestion()).isNull();
        assertThat(rowOf("UAT-Execute_Refund.xlsx").suggestion()).isNull();

        testing.setPhase(SCOPE, EPIC, List.of(login, create, again), "ITA");
        testing.setTask(SCOPE, EPIC, List.of(login, create, again), ITA);
        repo.setTask(refund, UAT, "UAT Execute");
        testing.setPhase(SCOPE, EPIC, List.of(pay), "ITB");
        testing.setTask(SCOPE, EPIC, List.of(pay), ITB);
        assertThat(rowOf("ITA-Execute_Login.xlsx").suggestion()).isEqualTo(new Suggestion(ITA, "ITA Execute", "Login"));
        assertThat(rowOf("UAT-Execute_Refund.xlsx").suggestion()).isNull();
        assertThat(rowOf("ITA-Create_Login.xlsx").suggestion()).isNull();
        // Pay is a function of ITA Execute, not of the file's Task ITB Execute
        assertThat(rowOf("ITA-Execute_Pay.xlsx").suggestion()).isNull();

        testing.link(SCOPE, EPIC, login, "Login");
        assertThat(rowOf("ITA-Execute_Login.xlsx")).extracting(FileRow::function, FileRow::suggestion).containsExactly("Login", null);
        // the function is linked to another file
        assertThat(rowOf("Copy of ITA-Execute_Login.xlsx").suggestion()).isNull();
    }


    @Test
    void autoDetectLinksTheOneFunctionThatEndsTheFileName() {
        jiraPhases();
        long login = uploaded("ITA-Execute_Login.xlsx", 2, 0);
        long pay = uploaded("ITA-Execute_Pay.xlsx", 2, 0);
        long card = uploaded("ITA-Execute_Card-Pay.xlsx", 2, 0);
        long other = uploaded("TC_Other.xlsx", 2, 0);
        long alone = uploaded("Alone.xlsx", 2, 0);
        testing.setPhase(SCOPE, EPIC, List.of(login, pay, card, other), "ITA");
        testing.setTask(SCOPE, EPIC, List.of(login, pay, card, other), ITA);

        assertThat(testing.autoLink(SCOPE, EPIC, List.of()).results()).extracting(AutoLink::fileId, AutoLink::function, AutoLink::outcome)
                .containsExactly(tuple(card, null, "several"), tuple(login, "Login", "linked"), tuple(pay, "Pay", "linked"),
                        tuple(other, null, "none"));
        assertThat(rowOf("ITA-Execute_Login.xlsx").function()).isEqualTo("Login");
        assertThat(rowOf("ITA-Execute_Card-Pay.xlsx").function()).isNull();
        // one file; a file without a Task has nothing to compare with
        assertThat(testing.autoLink(SCOPE, EPIC, List.of(alone)).results()).extracting(AutoLink::outcome).containsExactly("no_task");
        // the one function that matches is linked to another file
        testing.link(SCOPE, EPIC, pay, null);
        testing.link(SCOPE, EPIC, card, "Pay");
        assertThat(testing.autoLink(SCOPE, EPIC, List.of(pay)).results()).extracting(AutoLink::function, AutoLink::outcome)
                .containsExactly(tuple("Pay", "taken"));
        assertThat(rowOf("ITA-Execute_Pay.xlsx").function()).isNull();
    }

    @Test
    void theBurndownTakesTheDetailPlanOrElseTheJiraCreateSubTask() {
        jiraPhases();
        long ita = uploaded("ITA-Execute_Login.xlsx", 10, 0);
        long uat = uploaded("UAT-Execute_Refund.xlsx", 6, 0);
        testing.setPhase(SCOPE, EPIC, List.of(ita), "ITA");
        testing.setTask(SCOPE, EPIC, List.of(ita), ITA);
        testing.link(SCOPE, EPIC, ita, "Login");
        repo.setTask(uat, UAT, "UAT Execute");
        repo.link(uat, "Refund");

        assertThat(testing.functions(SCOPE, EPIC)).extracting(FunctionOption::task, FunctionOption::function, FunctionOption::phase,
                        FunctionOption::createPlanEstimateH, FunctionOption::fileId)
                // an untracked Task plans nothing (CLAUDE.md, tracked tickets)
                .containsExactlyInAnyOrder(tuple("ITA Execute", "Login", "ITA", 16.0, ita), tuple("UAT Execute", "Refund", null, 0.0, uat));
        assertThat(testing.burndown(SCOPE, EPIC, null, null).chart().total()).isEqualTo(10);
        assertThat(testing.burndown(SCOPE, EPIC, uat, null).linked()).isEmpty();
        var one = testing.burndown(SCOPE, EPIC, null, "ITA");
        assertThat(one.chart().total()).isEqualTo(10);
        assertThat(one.linked()).extracting(FunctionOption::fileId).containsExactly(ita);
        // each plans its cases over its Create sub-task's two planned days
        assertThat(testing.daily(SCOPE, EPIC).plan()).extracting(PlanCell::fileId, PlanCell::date, PlanCell::cases)
                .containsExactlyInAnyOrder(tuple(ita, "2026-10-12", 5.0), tuple(ita, "2026-10-13", 5.0));
        assertThat(testing.source(SCOPE, EPIC).phases()).containsSubsequence("ITA", "ITB");
        assertThat(testing.summary(SCOPE, EPIC).phases()).containsExactly("ITA");
        assertThat(testing.summary(SCOPE, EPIC).files()).extracting(TestingService.FileInfo::id, TestingService.FileInfo::phase)
                .containsExactly(tuple(ita, "ITA"));
    }

    @Test
    void aFileKeepsThePhaseOfItsTaskWhenTheTaskIsNoLongerTracked() {
        jiraPhases();
        long ita = uploaded("ITA-Execute_Login.xlsx", 10, 0);
        long legacy = uploaded("ITB-Execute_Login.xlsx", 4, 0);
        testing.setPhase(SCOPE, EPIC, List.of(ita), "ITA");
        testing.setTask(SCOPE, EPIC, List.of(ita), ITA);
        testing.link(SCOPE, EPIC, ita, "Login");
        repo.setTask(legacy, ITB, "ITB Execute"); // stored before the phase was kept with the Task
        testing.summary(SCOPE, EPIC); // remembers the phase of the legacy link
        jiraTask(ITA, "[PAY] Retired Execute");
        jiraTask(ITB, "[PAY] Retired too");

        assertThat(testing.summary(SCOPE, EPIC).files()).extracting(TestingService.FileInfo::id, TestingService.FileInfo::phase)
                .containsExactly(tuple(ita, "ITA"), tuple(legacy, "ITB"));
        assertThat(testing.cases(SCOPE, EPIC, List.of())).isNotEmpty();
        // the Task is untracked: its Create sub-task plans nothing
        assertThat(testing.functions(SCOPE, EPIC)).extracting(FunctionOption::phase, FunctionOption::createPlanEstimateH)
                .containsExactly(tuple("ITA", 0.0));
        assertThat(testing.daily(SCOPE, EPIC).plan()).isEmpty();
    }

    @Test
    void unlinkedFilesAreNotOnTheBurndown() {
        jiraPhases();
        long a = uploaded("TC_A.xlsx", 10, 3);
        testing.setPhase(SCOPE, EPIC, List.of(a), "ITA");
        testing.setTask(SCOPE, EPIC, List.of(a), ITA); // a Task without a function is not enough
        var view = testing.burndown(SCOPE, EPIC, null, null);
        assertThat(view.chart().total()).isZero();
        assertThat(view.chart().days()).isEmpty();
        assertThat(testing.summary(SCOPE, EPIC).rows()).isNotEmpty();
        assertThat(testing.daily(SCOPE, EPIC).rows()).isNotEmpty();
        assertThat(testing.daily(SCOPE, EPIC).plan()).isEmpty();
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
        jiraPhases();
        testing.setPhase(SCOPE, EPIC, List.of(id), "ITA");
        testing.setTask(SCOPE, EPIC, List.of(id), ITA);
        testing.link(SCOPE, EPIC, id, "Login");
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
        jiraPhases();
        testing.setPhase(SCOPE, EPIC, List.of(rowOf("A.xlsx").id()), "ITA");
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
        var preview = testing.clear(SCOPE, EPIC, names, List.of(), false, Map.of()).getFirst();
        assertThat(preview.rows()).isOne();
        assertThat(testing.clear(SCOPE, EPIC, names, List.of(), true, Map.of(preview.file(), preview.token())).getFirst().error()).isNull();
        assertThat(rowOf(name).changed()).isOne();
        testing.setManageScope(SCOPE, EPIC, true);
        testing.load(SCOPE, EPIC);
        assertThat(rowOf(name).hasToolData()).isTrue();
        assertThat(rowOf(name).error()).contains("Check");
        assertThatThrownBy(() -> testing.upload(SCOPE, EPIC, names, PIM)).isInstanceOf(Invalid.class);
        testing.upload(SCOPE, EPIC, List.of(), PIM);
        assertThat(testing.cases(SCOPE, EPIC, List.of(), rowOf(name).id())).hasSize(2).allMatch(c -> c.scopeGroup().equals("Other"));
        var check = testing.toolData(SCOPE, EPIC, names, Operation.CHECK).getFirst();
        assertThat(check.canUpdate()).isTrue();
        assertThat(check.issues()).extracting(ToolIssue::field).containsExactly("scope_col", "scope_col");
        assertThat(testing.toolData(SCOPE, EPIC, names, Operation.UPDATE).getFirst().state()).isEqualTo(State.DONE);
        assertThat(rowOf(name).error()).isNull();
        assertThat(rowOf(name).cases()).isEqualTo(2);
        assertThat(testing.toolData(SCOPE, EPIC, names, Operation.CHECK).getFirst().state()).isEqualTo(State.DONE);
    }

    @Test
    void anInvalidConfigIsRefusedAndNothingIsSaved() {
        String before = configs.shared().get("result_status");
        assertThatThrownBy(() -> configs.saveShared("result_status", "{\"statuses\":[]}", PIM)).isInstanceOf(Invalid.class)
                .hasMessageContaining("statuses");
        assertThat(configs.shared().get("result_status")).isEqualTo(before);
        assertThat(configs.shared()).containsOnlyKeys("result_status", "scope_groups", "device_groups", "sheet_labels");
    }

    @Test
    void casesAreListedByStatus() {
        jiraPhases();
        testing.setPhase(SCOPE, EPIC, List.of(uploaded("TC_A.xlsx", 3, 1)), "ITA");
        assertThat(testing.cases(SCOPE, EPIC, List.of("OK"))).hasSize(2)
                .extracting(TestingService.CaseRow::scopeGroup).containsExactly("FPT", "JP");
        assertThat(testing.cases(SCOPE, EPIC, List.of())).hasSize(4);
    }

    @Test
    void dailyPreservesFractionalPlansUntilTheViewAddsThem() {
        jiraPhases();
        issues.save(new Issue("PAY-9142", "PAY", EPIC, ITB, IssueKind.SUBTASK, "Refund", "",
                Status.NYS, "an", "2026-10-12", "2026-10-14", 24, 24, "2026-10-01", "To Do", "Refund", "Refund",
                StepKind.CREATE, List.of(), List.of()));
        long id = uploaded("Refund.xlsx", 100, 0);
        repo.setTask(id, ITB, "ITB Execute");
        repo.link(id, "Refund");
        var plan = testing.daily(SCOPE, EPIC).plan();
        assertThat(plan).hasSize(3);
        assertThat(plan.stream().mapToDouble(PlanCell::cases).sum()).isCloseTo(100, org.assertj.core.data.Offset.offset(1e-9));
    }

    @Test
    void linkedFiguresAvoidReadingTheWholeEpic() {
        jiraPhases();
        long a = uploaded("Login.xlsx", 2, 1);
        long b = uploaded("Pay.xlsx", 3, 1);
        clearInvocations(repo);
        assertThat(testing.burndown(SCOPE, EPIC, null, null).linked()).isEmpty();
        assertThat(testing.functions(SCOPE, EPIC)).isEmpty();
        verify(repo, never()).cases(EPIC);
        testing.setPhase(SCOPE, EPIC, List.of(a, b), "ITA");
        testing.setTask(SCOPE, EPIC, List.of(a, b), ITA);
        testing.autoLink(SCOPE, EPIC, List.of());
        clearInvocations(repo);
        assertThat(testing.summary(SCOPE, EPIC, true).rows()).isEmpty();
        assertThat(testing.cases(SCOPE, EPIC, List.of("OK"), a)).hasSize(2);
        verify(repo).cases(EPIC, a);
        clearInvocations(allocations, context);
        var view = testing.burndown(SCOPE, EPIC, a, "ITA");
        verify(allocations, never()).counted(SCOPE);
        verify(context).load(SCOPE);
        assertThat(view.chart().total()).isEqualTo(2);
        assertThat(view.linked()).singleElement().satisfies(o -> assertThat(o.counts().worked()).isOne());
        verify(repo).casesForFiles(EPIC, List.of(a));
        assertThat(testing.functions(SCOPE, EPIC)).hasSize(2);
        verify(repo).casesForFiles(EPIC, List.of(a, b));
        verify(repo, never()).cases(EPIC);
    }

    @Test
    void batchLinksReadFilesOnceIncludingTheReturnedSource() {
        jiraPhases();
        var ids = List.of(uploaded("Login.xlsx", 2, 1), uploaded("Pay.xlsx", 3, 1), uploaded("copy_Pay.xlsx", 2, 0));
        clearInvocations(repo);
        testing.setPhase(SCOPE, EPIC, ids, "ITA");
        verify(repo).files(EPIC);
        clearInvocations(repo);
        testing.setTask(SCOPE, EPIC, ids, ITA);
        verify(repo).files(EPIC);
        clearInvocations(repo);
        assertThat(testing.autoLink(SCOPE, EPIC, ids).results()).extracting(AutoLink::outcome)
                .containsExactlyInAnyOrder("linked", "linked", "taken");
        verify(repo).files(EPIC);
    }

    @Test
    void incompleteOrDuplicateBlocksCannotReplaceAnUpload() {
        String name = "Login.xlsx";
        long id = uploaded(name, 3, 1);
        var saved = repo.cases(EPIC, id);
        var block = row("Login", "iPhone", 3, 3, "A", "B", "C", "D", "E", "F", "G");
        for (String sheet : List.of("Gone", "Login")) {
            var extra = row(sheet, "iPhone", 3, 3, "A", "B", "H", "I", "J", "K", "L");
            workbook().sheet("Login", twoDeviceSheet(List.of(row(1, "FPT", "NG"))))
                    .toolData(List.of(block, extra)).write(dir, name);
            var loaded = testing.load(SCOPE, EPIC).files().getFirst();
            assertThat(loaded.error()).contains(sheet.equals("Gone") ? "Gone" : "Duplicate");
            assertThat(loaded.hasToolData()).isTrue();
            assertThatThrownBy(() -> testing.upload(SCOPE, EPIC, List.of(name), PIM)).isInstanceOf(Invalid.class);
            testing.upload(SCOPE, EPIC, List.of(), PIM);
            assertThat(repo.cases(EPIC, id)).isEqualTo(saved);
            var check = testing.toolData(SCOPE, EPIC, List.of(name), Operation.CHECK).getFirst();
            assertThat(check.state()).isEqualTo(State.FAILED);
            if (sheet.equals("Gone")) {
                assertThat(check.canUpdate()).isTrue();
                testing.toolData(SCOPE, EPIC, List.of(name), Operation.UPDATE);
                assertThat(rowOf(name).error()).isNull();
            }
        }
    }

    @Test
    void sameNameTasksHaveIndependentOwnersAndPlans() {
        jiraPhases();
        jiraTask(ITB, "[PAY] ITA Execute");
        long a = uploaded("Login.xlsx", 2, 1);
        long b = uploaded("copy_Login.xlsx", 4, 2);
        testing.setPhase(SCOPE, EPIC, List.of(a), "ITA");
        testing.setTask(SCOPE, EPIC, List.of(a), ITA);
        testing.setPhase(SCOPE, EPIC, List.of(b), "ITA");
        testing.setTask(SCOPE, EPIC, List.of(b), ITB);
        testing.link(SCOPE, EPIC, a, "Login");
        assertThat(testing.autoLink(SCOPE, EPIC, List.of(b)).results().getFirst().outcome()).isEqualTo("linked");
        testing.link(SCOPE, EPIC, b, "Login");
        assertThat(testing.functions(SCOPE, EPIC)).extracting(FunctionOption::fileId, FunctionOption::createPlanEstimateH)
                .containsExactlyInAnyOrder(tuple(a, 16.0), tuple(b, 8.0));
        assertThat(testing.burndown(SCOPE, EPIC, null, null).chart().total()).isEqualTo(6);
    }

    @Test
    void taskRenameKeepsTheFunctionAndUsesItsCurrentPlan() {
        jiraPhases();
        long id = uploaded("Login.xlsx", 4, 2);
        testing.setPhase(SCOPE, EPIC, List.of(id), "ITA");
        testing.setTask(SCOPE, EPIC, List.of(id), ITA);
        testing.link(SCOPE, EPIC, id, "Login");
        jiraTask(ITA, "[PAY] ITB Execute");
        assertThat(rowOf("Login.xlsx").task()).isEqualTo("ITB Execute");
        assertThat(testing.file(SCOPE, EPIC, id).file().task()).isEqualTo("ITB Execute");
        assertThat(testing.summary(SCOPE, EPIC).files().getFirst().phase()).isEqualTo("ITB");
        assertThat(testing.functions(SCOPE, EPIC)).extracting(FunctionOption::task, FunctionOption::function, FunctionOption::createPlanEstimateH)
                .containsExactly(tuple("ITB Execute", "Login", 16.0));
        assertThat(testing.burndown(SCOPE, EPIC, id, "ITB").chart().total()).isEqualTo(4);
        jiraTask(ITA, "[PAY] ITB Run tests");
        assertThat(testing.tasks(SCOPE, EPIC)).anyMatch(task -> task.key().equals(ITA));
        assertThat(testing.burndown(SCOPE, EPIC, id, "ITB").chart().total()).isEqualTo(4);
        assertThat(testing.functions(SCOPE, EPIC).getFirst().task()).isEqualTo("ITB Run tests");
    }

    @Test
    void clearRejectsAnEditEvenWithTheSameRowCount() throws IOException {
        Path path = file("Edited.xlsx", 2, 1);
        testing.setFolder(SCOPE, EPIC, dir.toString());
        testing.load(SCOPE, EPIC);
        var names = List.of("Edited.xlsx");
        var preview = testing.clear(SCOPE, EPIC, names, List.of(), false, Map.of()).getFirst();
        assertThat(preview.rows()).isEqualTo(2);
        workbook().sheet("Login", twoDeviceSheet(List.of(row(1, "FPT", "NG"), row(2, "FPT"), row(3, "JP", "OK"))))
                .toolData(List.of(row("Login", "iPhone", 3, 5, "A", "B", "C", "D", "E", "F", "G"))).write(dir, "Edited.xlsx");
        byte[] changed = Files.readAllBytes(path);
        assertThat(testing.clear(SCOPE, EPIC, names, List.of(), true, Map.of(preview.file(), preview.token())).getFirst().error()).containsIgnoringCase("preview");
        assertThat(Files.readAllBytes(path)).isEqualTo(changed);
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void clearRejectsChangedConfiguration(boolean shared) throws IOException {
        Path path = file("Edited.xlsx", 2, 1);
        testing.setFolder(SCOPE, EPIC, dir.toString());
        testing.load(SCOPE, EPIC);
        var names = List.of("Edited.xlsx");
        var preview = testing.clear(SCOPE, EPIC, names, List.of(), false, Map.of()).getFirst();
        assertThat(preview.rows()).isEqualTo(2);
        var json = configs.shared().get("result_status").replace("Pending", "Waiting");
        if (shared) configs.saveShared("result_status", json, PIM);
        else configs.save(EPIC, "result_status", json, PIM);
        byte[] before = Files.readAllBytes(path);
        assertThat(testing.clear(SCOPE, EPIC, names, List.of(), true, Map.of(preview.file(), preview.token())).getFirst().error()).containsIgnoringCase("preview");
        assertThat(Files.readAllBytes(path)).isEqualTo(before);
    }

    @Test
    void clearTokensAreSpecificToTheFileAndSupportOneBatch() throws IOException {
        Path a = file("A.xlsx", 3, 2);
        Path b = file("B.xlsx", 3, 2);
        testing.setFolder(SCOPE, EPIC, dir.toString());
        testing.load(SCOPE, EPIC);
        var plans = testing.clear(SCOPE, EPIC, List.of(), List.of(), false, Map.of());
        var first = plans.getFirst();
        var second = plans.getLast();
        byte[] original = Files.readAllBytes(b);
        var refused = testing.clear(SCOPE, EPIC, List.of(second.file()), List.of(), true, Map.of(second.file(), first.token()));
        assertThat(refused.getFirst().error()).containsIgnoringCase("preview");
        assertThat(Files.readAllBytes(b)).isEqualTo(original);
        var applied = testing.clear(SCOPE, EPIC, List.of(), List.of(), true,
                Map.of(first.file(), first.token(), second.file(), second.token()));
        assertThat(applied).hasSize(2).allMatch(r -> r.rows() == 3 && r.error() == null);
        for (Path file : List.of(a, b)) assertThat(workbooks.read(file).cases()).allMatch(tc -> tc.result().isEmpty());
        // Clear changes no revision: Upload right after it is not refused.
        assertThat(testing.upload(SCOPE, EPIC, List.of(), PIM).files()).hasSize(2);
    }

    @Test
    void dateLimitsAffectOnlyDailyAndBurndown() {
        jiraPhases();
        var rows = List.of(row(1, "FPT", "OK", null, "an"), row(2, "FPT", "NG", "2026-10-08", "an"),
                row(3, "FPT", "NG", "2026-10-07", "an"), row(4, "FPT", "対象外", "2026-10-07", "an"),
                row(5, "FPT", "保留", "2026-10-07", "an"));
        workbook().sheet("Login", twoDeviceSheet(rows)).toolData(List.of(row("Login", "iPhone", 3, 7, "A", "B", "C", "D", "E", "F", "G")))
                .write(dir, "Login.xlsx");
        testing.setFolder(SCOPE, EPIC, dir.toString());
        testing.load(SCOPE, EPIC);
        long id = testing.upload(SCOPE, EPIC, List.of(), PIM).files().getFirst().id();
        testing.setPhase(SCOPE, EPIC, List.of(id), "ITA");
        testing.setTask(SCOPE, EPIC, List.of(id), ITA);
        testing.link(SCOPE, EPIC, id, "Login");
        assertThat(testing.daily(SCOPE, EPIC).rows()).singleElement().satisfies(day -> assertThat(day.executed()).isOne());
        var chart = testing.burndown(SCOPE, EPIC, id, null).chart();
        assertThat(chart.days()).filteredOn(p -> p.date().equals("2026-10-07")).singleElement()
                .satisfies(p -> assertThat(p.actualRemaining()).isEqualTo(3.0));
        var counts = testing.functions(SCOPE, EPIC).getFirst().counts();
        assertThat(counts.worked()).isEqualTo(4);
        assertThat(counts.issues()).isEqualTo(Map.of("NG", 2, "Pending", 1));
    }
}
