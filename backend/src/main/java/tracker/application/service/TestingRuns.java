package tracker.application.service;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Function;
import java.util.function.Supplier;

import jakarta.annotation.PreDestroy;
import org.jspecify.annotations.Nullable;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import tracker.application.AppError.Conflict;
import tracker.domain.testing.SheetReport;
import tracker.domain.testing.ToolIssue;
import tracker.domain.testing.ToolIssue.Code;

/** A single operation per anken. Only the current or most recent parallel run is retained. */
@Service
public class TestingRuns {
    public enum Kind {
        LOAD, CREATE, CHECK, UPDATE;

        @Override
        public String toString() {
            return name().toLowerCase(java.util.Locale.ROOT);
        }
    }

    public enum State {
        WAITING, WORKING, DONE, FAILED;

        @Override
        public String toString() {
            return name().toLowerCase(java.util.Locale.ROOT);
        }
    }

    /** @param sheets for a failed Create, Check or Update: what was read on each sheet with an error, item by item */
    public record FileProgress(String file, State state, List<ToolIssue> issues, boolean canUpdate, boolean alreadyUpToDate,
                               List<SheetReport> sheets) {
        public FileProgress {
            issues = List.copyOf(issues);
            sheets = List.copyOf(sheets);
        }

        public FileProgress(String file, State state, List<ToolIssue> issues, boolean canUpdate, boolean alreadyUpToDate) {
            this(file, state, issues, canUpdate, alreadyUpToDate, List.of());
        }

        static FileProgress state(String file, State state) {
            return new FileProgress(file, state, List.of(), false, false);
        }

        static FileProgress failed(String file, ToolIssue issue) {
            return new FileProgress(file, State.FAILED, List.of(issue), false, false);
        }
    }

    public record RunView(String runId, Kind kind, boolean running, int total, int completed, int failed,
                          List<FileProgress> files, @Nullable String error) {}

    private final Set<String> busy = ConcurrentHashMap.newKeySet();
    private final Map<String, Run> current = new ConcurrentHashMap<>();
    private final int parallelism;
    private final ExecutorService workers;

    public TestingRuns(@Value("${tracker.testing.parallelism:2}") int parallelism) {
        this.parallelism = parallelism;
        workers = Executors.newFixedThreadPool(parallelism, Thread.ofPlatform().name("testing-workbook-", 0).factory());
    }

    @PreDestroy
    public void close() {
        workers.close();
    }

    public @Nullable RunView current(String epic) {
        Run run = current.get(epic);
        return run == null ? null : run.snapshot();
    }

    private void reserve(String epic) {
        if (!busy.add(epic)) {
            throw new Conflict("Another workbook operation is in progress for " + epic + ". Try again when it finishes.", null);
        }
    }

    <T> T exclusive(String epic, Supplier<T> action) {
        reserve(epic);
        try {
            return action.get();
        } finally {
            busy.remove(epic);
        }
    }

    /** Legacy synchronous workbook calls use the same worker budget. */
    <T> T workbook(Supplier<T> action) {
        try {
            return CompletableFuture.supplyAsync(action, workers).join();
        } catch (CompletionException e) {
            if (e.getCause() instanceof RuntimeException cause) throw cause;
            throw e;
        }
    }

    record Batch(Kind kind, List<String> names, Function<String, FileProgress> process, Runnable finish) {}

    RunView start(String epic, Supplier<Batch> prepare) {
        reserve(epic);
        Batch batch;
        Run run;
        RunView initial;
        try {
            batch = prepare.get();
            run = new Run(batch.kind(), batch.names());
            initial = run.snapshot();
            current.put(epic, run);
        } catch (RuntimeException | Error e) {
            busy.remove(epic);
            throw e;
        }
        synchronized (run) {
            dispatch(epic, run, batch);
        }
        return initial;
    }

    /** Called under the run monitor. Each new file goes to the back of the shared FIFO queue. */
    private void dispatch(String epic, Run run, Batch batch) {
        try {
            while (run.error == null && run.active < parallelism && run.next < run.files.size()) {
                int index = run.next++;
                workers.execute(() -> process(epic, run, batch, index));
                run.active++;
            }
        } catch (RuntimeException | Error failure) {
            run.error = failure.toString();
        }
        // On a fatal failure, drain already submitted work before releasing the anken.
        if (run.active != 0) return;
        try {
            if (run.error == null) batch.finish().run();
        } catch (RuntimeException | Error failure) {
            run.error = failure.toString();
        } finally {
            run.running = false;
            busy.remove(epic);
        }
    }

    private void process(String epic, Run run, Batch batch, int index) {
        try {
            String name = batch.names().get(index);
            synchronized (run) {
                if (run.error != null) return;
                run.files.set(index, FileProgress.state(name, State.WORKING));
            }
            FileProgress outcome;
            try {
                outcome = batch.process().apply(name);
            } catch (RuntimeException e) {
                outcome = FileProgress.failed(name, ToolIssue.failure(Code.FILE_ERROR, e.toString()));
            }
            synchronized (run) {
                run.files.set(index, outcome);
                run.completed++;
                if (outcome.state() == State.FAILED) run.failed++;
            }
        } catch (RuntimeException | Error failure) {
            synchronized (run) {
                run.error = failure.toString();
            }
        } finally {
            synchronized (run) {
                run.active--;
                dispatch(epic, run, batch);
            }
        }
    }

    private static final class Run {
        final String id = UUID.randomUUID().toString();
        final Kind kind;
        final List<FileProgress> files;
        int next;
        int active;
        int completed;
        int failed;
        boolean running = true;
        @Nullable String error;

        Run(Kind kind, List<String> names) {
            this.kind = kind;
            files = new ArrayList<>(names.size());
            names.forEach(name -> files.add(FileProgress.state(name, State.WAITING)));
        }

        synchronized RunView snapshot() {
            return new RunView(id, kind, running, files.size(), completed, failed, List.copyOf(files), error);
        }
    }
}
