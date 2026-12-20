package tracker.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.awaitility.Awaitility.await;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import tracker.application.AppError.Conflict;
import tracker.application.ports.TestWorkbooks;
import tracker.application.ports.TestWorkbooks.Operation;
import tracker.domain.testing.ToolIssue;
import tracker.domain.testing.ToolIssue.Code;
import tracker.application.ports.TestWorkbooks.Read;
import tracker.application.ports.TestingRepository;
import tracker.application.service.TestingRuns;
import tracker.application.service.TestingRuns.State;
import tracker.application.service.TestingService;
import tracker.application.service.TestingWorkspace;
import tracker.application.service.TestingWorkspace.Preview;
import tracker.application.service.TestingWorkspace.Loaded;
import tracker.domain.testing.SheetConfig;

class TestingRunsTest {
    private static final String EPIC = "PAY-1100";
    private final TestingRepository repo = mock(TestingRepository.class);
    private final TestWorkbooks books = mock(TestWorkbooks.class);
    private final TestingWorkspace workspace = spy(new TestingWorkspace());
    private final TestingRuns runs = new TestingRuns(2);
    private final TestingService service = new TestingService(repo, books, workspace, null, null, null, Clock.systemUTC(), runs, null, null);
    private final Read empty = new Read(false, List.of(), List.of());

    @TempDir Path dir;

    private String revision() {
        var p = workspace.get(EPIC);
        return p == null ? null : p.revision();
    }

    @BeforeEach
    void defaultScope() {
        when(repo.manageScope(any())).thenReturn(true);
    }

    @AfterEach
    void close() {
        runs.close();
    }

    @Test
    void reportsBWhileABlockedAndPublishesOnceInNameOrder() throws Exception {
        Path a = Files.createFile(dir.resolve("A.xlsx"));
        Path b = Files.createFile(dir.resolve("B.xlsx"));
        when(repo.folder(EPIC)).thenReturn(dir.toString());
        Preview previous = new Preview(dir.toString(), "before", Map.of());
        workspace.publish(EPIC, null, previous);
        clearInvocations(workspace);
        CountDownLatch release = new CountDownLatch(1);
        when(books.read(a, true)).thenAnswer(call -> {
            if (!release.await(5, TimeUnit.SECONDS)) throw new IllegalStateException("A timed out");
            return empty;
        });
        when(books.read(b, true)).thenReturn(empty);
        try {
            var started = service.startLoad(EPIC);
            await().atMost(3, TimeUnit.SECONDS).untilAsserted(() -> {
                var current = runs.current(EPIC);
                assertThat(current.runId()).isEqualTo(started.runId());
                assertThat(current.completed()).isEqualTo(1);
                assertThat(current.files()).extracting(TestingRuns.FileProgress::state).containsExactly(State.WORKING, State.DONE);
                assertThat(workspace.get(EPIC)).isSameAs(previous);
            });
            assertThatThrownBy(() -> service.startLoad(EPIC)).isInstanceOf(Conflict.class);
            assertThatThrownBy(() -> service.setManageScope(null, EPIC, false)).isInstanceOf(Conflict.class);
            assertThatThrownBy(() -> service.setFolder(null, EPIC, dir.toString())).isInstanceOf(Conflict.class);
            assertThatThrownBy(() -> service.upload(null, EPIC, List.of(), null, revision())).isInstanceOf(Conflict.class);
            assertThatThrownBy(() -> service.untrack(null, EPIC, "A.xlsx", null, revision())).isInstanceOf(Conflict.class);
            assertThatThrownBy(() -> service.track(null, EPIC, "A.xlsx", revision())).isInstanceOf(Conflict.class);
            assertThatThrownBy(() -> service.clear(null, EPIC, List.of(), List.of(), false, revision(), Map.of())).isInstanceOf(Conflict.class);
            assertThatThrownBy(() -> service.load(null, EPIC)).isInstanceOf(Conflict.class);
            assertThatThrownBy(() -> service.toolData(null, EPIC, List.of(), Operation.CREATE, revision())).isInstanceOf(Conflict.class);
            assertThatThrownBy(() -> service.startToolData(EPIC, List.of(), Operation.CHECK, revision())).isInstanceOf(Conflict.class);
            assertThat(runs.current(EPIC).runId()).isEqualTo(started.runId());
        } finally {
            release.countDown();
        }
        await().until(() -> !runs.current(EPIC).running());
        assertThat(runs.current(EPIC).completed()).isEqualTo(2);
        assertThat(workspace.get(EPIC).files().keySet()).containsExactly("A.xlsx", "B.xlsx");
        verify(workspace).publish(eq(EPIC), same(previous), any());
    }

    @Test
    void simultaneousStartsAdmitExactlyOneRun() throws Exception {
        Files.createFile(dir.resolve("one.xlsx"));
        when(repo.folder(EPIC)).thenReturn(dir.toString());
        CountDownLatch release = new CountDownLatch(1);
        when(books.read(any(), eq(true))).thenAnswer(call -> {
            release.await(5, TimeUnit.SECONDS);
            return empty;
        });
        CyclicBarrier start = new CyclicBarrier(2);
        Callable<String> attempt = () -> {
            start.await(3, TimeUnit.SECONDS);
            try {
                return service.startLoad(EPIC).runId();
            } catch (Conflict e) {
                return "conflict";
            }
        };
        try (var callers = Executors.newFixedThreadPool(2)) {
            var a = callers.submit(attempt);
            var b = callers.submit(attempt);
            var results = List.of(a.get(), b.get());
            assertThat(results).containsExactlyInAnyOrder("conflict", service.currentRun(EPIC).runId());
        } finally {
            release.countDown();
        }
    }

    @Test
    void limitsWorkAcrossAnkensAndKeepsBadFilesInThePreview() throws Exception {
        Path other = Files.createDirectory(dir.resolve("second"));
        Path first = Files.createDirectory(dir.resolve("first"));
        for (Path folder : List.of(first, other)) {
            for (String file : List.of("a.xlsx", "b.xlsx", "bad.xlsx")) Files.createFile(folder.resolve(file));
        }
        when(repo.folder(EPIC)).thenReturn(first.toString());
        when(repo.folder("other")).thenReturn(other.toString());
        var active = new AtomicInteger();
        var peak = new AtomicInteger();
        var entered = new CountDownLatch(2);
        var release = new CountDownLatch(1);
        when(books.read(any(), eq(true))).thenAnswer(call -> {
            peak.accumulateAndGet(active.incrementAndGet(), Math::max);
            entered.countDown();
            try {
                release.await(5, TimeUnit.SECONDS);
                if (call.getArgument(0, Path.class).endsWith("bad.xlsx")) throw new TestWorkbooks.Failed("corrupt");
                return empty;
            } finally {
                active.decrementAndGet();
            }
        });
        try {
            service.startLoad(EPIC);
            assertThat(entered.await(3, TimeUnit.SECONDS)).isTrue();
            service.startLoad("other");
        } finally {
            release.countDown();
        }
        for (String epic : List.of(EPIC, "other")) {
            await().until(() -> !runs.current(epic).running());
            assertThat(runs.current(epic).completed()).isEqualTo(3);
            assertThat(runs.current(epic).failed()).isOne();
            assertThat(workspace.get(epic).files().get("bad.xlsx").error()).isEqualTo("corrupt");
        }
        assertThat(peak.get()).isEqualTo(2);
    }

    @Test
    void anotherAnkenGetsATurnBeforeTheFirstFolderFinishes() throws Exception {
        Path first = Files.createDirectory(dir.resolve("first"));
        Path other = Files.createDirectory(dir.resolve("second"));
        for (String file : List.of("A.xlsx", "B.xlsx", "C.xlsx", "D.xlsx")) Files.createFile(first.resolve(file));
        Path next = Files.createFile(other.resolve("next.xlsx"));
        when(repo.folder(EPIC)).thenReturn(first.toString());
        when(repo.folder("other")).thenReturn(other.toString());
        var entered = new CountDownLatch(2);
        var releaseFirst = new CountDownLatch(1);
        var releaseRest = new CountDownLatch(1);
        var otherRead = new CountDownLatch(1);
        when(books.read(any(), eq(true))).thenAnswer(call -> {
            Path file = call.getArgument(0);
            if (file.equals(next)) {
                otherRead.countDown();
            } else if (file.endsWith("A.xlsx") || file.endsWith("B.xlsx")) {
                entered.countDown();
                releaseFirst.await(8, TimeUnit.SECONDS);
            } else {
                releaseRest.await(8, TimeUnit.SECONDS);
            }
            return empty;
        });
        try {
            service.startLoad(EPIC);
            assertThat(entered.await(3, TimeUnit.SECONDS)).isTrue();
            service.startLoad("other");
            releaseFirst.countDown();
            assertThat(otherRead.await(3, TimeUnit.SECONDS)).isTrue();
            assertThat(service.currentRun(EPIC).running()).isTrue();
        } finally {
            releaseFirst.countDown();
            releaseRest.countDown();
        }
        await().until(() -> !runs.current(EPIC).running() && !runs.current("other").running());
        assertThat(runs.current(EPIC).completed()).isEqualTo(4);
    }

    @Test
    void fatalWorkerFailureDoesNotPublishOrKeepTheAnkenBusy() throws Exception {
        Path file = Files.createFile(dir.resolve("broken.xlsx"));
        when(repo.folder(EPIC)).thenReturn(dir.toString());
        when(books.read(file, true)).thenThrow(new OutOfMemoryError("simulated")).thenReturn(empty);
        service.startLoad(EPIC);
        await().until(() -> !runs.current(EPIC).running());
        assertThat(runs.current(EPIC).error()).contains("simulated");
        assertThat(workspace.get(EPIC)).isNull();
        service.startLoad(EPIC);
        await().until(() -> !runs.current(EPIC).running());
        assertThat(workspace.get(EPIC).files()).containsKey("broken.xlsx");
    }

    @Test
    void clearReportsACompletedWriteWhoseRereadFailed() {
        String name = "test.xlsx";
        Path file = dir.resolve(name);
        when(repo.folder(EPIC)).thenReturn(dir.toString());
        var before = new Loaded(new Read(true, List.of(), List.of()), null);
        workspace.publish(EPIC, null, new Preview(dir.toString(), "before", Map.of(name, before)));
        var plan = new TestWorkbooks.ClearPlan(List.of(new TestWorkbooks.ClearBlock("Login", "Phone", 2)), "token");
        String revision = revision();
        when(books.applyClear(eq(file), any(), any(), eq(revision), eq("token"))).thenReturn(plan);
        when(books.read(file, true)).thenThrow(new TestWorkbooks.Failed("unreadable"));
        var result = service.clear(null, EPIC, List.of(name), List.of(), true, revision(), Map.of(name, "token")).getFirst();
        assertThat(result.error()).isEqualTo("Results cleared but reread failed: unreadable");
        assertThat(result.rows()).isEqualTo(2);
        assertThat(workspace.get(EPIC).files().get(name).error()).isEqualTo("unreadable");
    }

    @Test
    void createRereadsOnlySuccessfulWritesAndDistinguishesRereadFailure() {
        var blocks = List.of(new SheetConfig("Cases", "Phone", 2, 4, "A", "B", "C", "D", "E", "F", "G"));
        Read read = new Read(true, blocks, List.of());
        Loaded missing = new Loaded(empty, null);
        when(repo.folder(EPIC)).thenReturn(dir.toString());
        workspace.publish(EPIC, null, new Preview(dir.toString(), "before", Map.of(
                "ok.xlsx", missing, "locked.xlsx", missing, "bad.xlsx", missing, "unchanged.xlsx", new Loaded(read, null))));
        when(books.toolData(any(), any(), eq(Operation.CREATE), eq(true)))
                .thenReturn(new TestWorkbooks.Detection(blocks, List.of(), List.of()));
        when(books.toolData(eq(dir.resolve("locked.xlsx")), any(), eq(Operation.CREATE), eq(true)))
                .thenThrow(new TestWorkbooks.Failed("locked"));
        when(books.read(dir.resolve("ok.xlsx"), true)).thenReturn(read);
        when(books.read(dir.resolve("bad.xlsx"), true)).thenThrow(new TestWorkbooks.Failed("bad.xlsx"));
        String initial = revision();
        service.startToolData(EPIC, List.of("locked.xlsx", "ok.xlsx", "bad.xlsx", "ok.xlsx"), Operation.CREATE, revision());
        await().until(() -> !runs.current(EPIC).running());
        var run = runs.current(EPIC);
        assertThat(run.failed()).isEqualTo(2);
        assertThat(run.files()).extracting(TestingRuns.FileProgress::state).containsExactly(State.FAILED, State.DONE, State.FAILED);
        assertThat(run.files().getFirst().issues()).containsExactly(ToolIssue.failure(Code.FILE_ERROR, "locked"));
        assertThat(run.files().getLast().issues()).containsExactly(ToolIssue.failure(Code.REREAD_FAILED, "bad.xlsx"));
        verify(books, times(2)).read(any(), eq(true));
        assertThat(revision()).isNotEqualTo(initial);
        assertThat(workspace.get(EPIC).files().get("ok.xlsx").read()).isEqualTo(read);
        assertThat(workspace.get(EPIC).files().get("bad.xlsx").error()).isEqualTo("bad.xlsx");
    }

    @Test
    void checkPublishesDifferencesBeforeTheOtherFileFinishes() throws Exception {
        when(repo.folder(EPIC)).thenReturn(dir.toString());
        var loaded = new Loaded(empty, null);
        workspace.publish(EPIC, null, new Preview(dir.toString(), "before", Map.of("a.xlsx", loaded, "b.xlsx", loaded)));
        var release = new CountDownLatch(1);
        var issue = ToolIssue.block(Code.BLOCK_ADDED, "Login", "iPad");
        when(books.toolData(eq(dir.resolve("a.xlsx")), any(), eq(Operation.CHECK), eq(true))).thenAnswer(call -> {
            release.await(5, TimeUnit.SECONDS);
            return new TestWorkbooks.Detection(List.of(), List.of(), List.of());
        });
        when(books.toolData(eq(dir.resolve("b.xlsx")), any(), eq(Operation.CHECK), eq(true)))
                .thenReturn(new TestWorkbooks.Detection(List.of(), List.of(), List.of(issue)));
        try {
            service.startToolData(EPIC, List.of("a.xlsx", "b.xlsx"), Operation.CHECK, revision());
            await().until(() -> runs.current(EPIC).completed() == 1);
            var run = runs.current(EPIC);
            assertThat(run.running()).isTrue();
            assertThat(run.failed()).isOne();
            assertThat(run.files().getLast().issues()).containsExactly(issue);
            assertThat(run.files().getLast().canUpdate()).isTrue();
        } finally {
            release.countDown();
        }
        await().until(() -> !runs.current(EPIC).running());
        verify(books, never()).read(any(), eq(true));
    }
}
