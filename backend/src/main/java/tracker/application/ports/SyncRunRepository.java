package tracker.application.ports;

import java.time.Instant;
import java.util.Optional;

import org.jspecify.annotations.Nullable;

public interface SyncRunRepository {
    /** @param status running | ok | failed */
    record SyncRun(int id, Instant startedAt, @Nullable Instant finishedAt, boolean full, String status, int issues,
                   @Nullable String error, @Nullable Long durationMs, JiraRequestStats.@Nullable Snapshot stats) {
    }

    default int start(boolean full, Instant at) {
        return start(full, true, at);
    }

    int start(boolean full, boolean global, Instant at);

    void interruptRunning(Instant at);

    Optional<SyncRun> findLatestGlobal();

    Optional<SyncRun> findLatestFullOk();

    void finish(int runId, Instant at, String status, int issues, @Nullable String error, long durationMs, JiraRequestStats.Snapshot stats);

    Optional<SyncRun> findById(int id);

    Optional<SyncRun> findLatest();

    Optional<SyncRun> findLatestOk();
}
