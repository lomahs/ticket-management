package tracker.application;

import java.time.Clock;
import java.time.Instant;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;

import org.jspecify.annotations.Nullable;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.stereotype.Service;

import jakarta.annotation.PostConstruct;
import tracker.application.SyncService.SyncResult;
import tracker.application.ports.SettingsRepository;
import tracker.application.ports.SyncRunRepository;
import tracker.application.settings.TrackerSettings;

/** One worker drains one mergeable pending request. No database or Jira work under the monitor. */
@Service
public class SyncCoordinator {
    private final SyncService sync;
    private final SettingsRepository settings;
    private final SyncRunRepository runs;
    private final ExecutorService worker;
    private final Clock clock;
    private @Nullable Batch active;
    private @Nullable Batch pending;

    private static final class Batch {
        final CompletableFuture<SyncResult> done = new CompletableFuture<>();
        boolean global;
        boolean full;
        final Set<String> epics = new LinkedHashSet<>();
    }

    public SyncCoordinator(SyncService sync, SettingsRepository settings, SyncRunRepository runs,
                           @Qualifier("syncWorker") ExecutorService worker, Clock clock) {
        this.sync = sync;
        this.settings = settings;
        this.runs = runs;
        this.worker = worker;
        this.clock = clock;
    }

    @PostConstruct
    void recover() {
        runs.interruptRunning(Instant.now(clock));
        TrackerSettings s = settings.load();
        if (s.pendingFull || !s.pendingEpics.isEmpty()) {
            settingsChanged(s);
        }
    }

    public synchronized boolean busy() {
        return active != null || pending != null;
    }

    /** Manual and scheduled reads can share a compatible active run. Retry outstanding settings work too. */
    public CompletableFuture<SyncResult> request(boolean full) {
        TrackerSettings s = settings.load();
        return enqueue(true, full, s);
    }

    /** Called after the transaction that recorded this requirement has committed. */
    public CompletableFuture<SyncResult> settingsChanged(TrackerSettings s) {
        return enqueue(false, false, s);
    }

    private synchronized CompletableFuture<SyncResult> enqueue(boolean global, boolean full, TrackerSettings s) {
        if (global && active != null && !active.done.isDone() && active.global
                && (active.full || (!full && !s.pendingFull && active.epics.containsAll(s.pendingEpics)))) {
            return active.done;
        }
        boolean start = active == null && pending == null;
        if (pending == null) {
            pending = new Batch();
        }
        pending.global |= global;
        pending.full |= full;
        pending.epics.addAll(s.pendingEpics);
        var done = pending.done;
        if (start) {
            worker.execute(this::drain);
        }
        return done;
    }

    private void drain() {
        while (true) {
            Batch batch;
            synchronized (this) {
                active = pending;
                pending = null;
                if (active == null) {
                    return;
                }
                batch = active;
            }
            try {
                // A previous run may already have covered part or all of the queued settings work.
                TrackerSettings latest = settings.load();
                boolean full = batch.full || latest.pendingFull;
                boolean global = batch.global || full;
                Set<String> epics = new LinkedHashSet<>(batch.epics);
                epics.retainAll(latest.pendingEpics);
                synchronized (this) {
                    batch.global = global;
                    batch.full = full;
                }
                if (!global && epics.isEmpty()) {
                    batch.done.complete(new SyncResult(0, "ok", 0, null));
                } else {
                    batch.done.complete(sync.run(global, full, epics));
                }
            } catch (Throwable failure) {
                batch.done.completeExceptionally(failure);
            } finally {
                synchronized (this) {
                    active = null;
                }
            }
        }
    }
}
