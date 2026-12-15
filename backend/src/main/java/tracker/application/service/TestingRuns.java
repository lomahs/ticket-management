package tracker.application.service;

import java.util.ArrayList;
import java.util.Collections;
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
import tracker.application.service.TestingService.ToolDataResult;

/** A single operation per anken. Only the current or most recent parallel run is retained. */
@Service
public class TestingRuns {
    public record FileProgress(String file, String state, @Nullable String error) {}
    public record RunView(String runId, String kind, boolean running, int total, int completed, int failed,
                          List<FileProgress> files, List<ToolDataResult> results, @Nullable String error) {}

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

    record Outcome(@Nullable String error, @Nullable ToolDataResult result) {}
    record Batch(String kind, List<String> names, Function<String, Outcome> process, Runnable finish) {}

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
                run.files.set(index, new FileProgress(name, "working", null));
            }
            Outcome outcome;
            try {
                outcome = batch.process().apply(name);
            } catch (RuntimeException e) {
                outcome = new Outcome(e.toString(), null);
            }
            synchronized (run) {
                boolean bad = outcome.error() != null;
                run.files.set(index, new FileProgress(name, bad ? "failed" : "done", outcome.error()));
                run.results.set(index, outcome.result());
                run.completed++;
                if (bad) run.failed++;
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
        final String kind;
        final List<FileProgress> files;
        final List<ToolDataResult> results;
        int next;
        int active;
        int completed;
        int failed;
        boolean running = true;
        @Nullable String error;

        Run(String kind, List<String> names) {
            this.kind = kind;
            files = new ArrayList<>(names.size());
            names.forEach(name -> files.add(new FileProgress(name, "waiting", null)));
            results = new ArrayList<>(Collections.nCopies(names.size(), null));
        }

        synchronized RunView snapshot() {
            return new RunView(id, kind, running, files.size(), completed, failed, List.copyOf(files),
                    running ? List.of() : results.stream().filter(java.util.Objects::nonNull).toList(), error);
        }
    }
}
