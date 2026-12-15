package tracker.adapters.persistence;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.Optional;

import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.jdbc.support.KeyHolder;
import org.springframework.stereotype.Repository;

import tracker.application.ports.JiraRequestStats;
import tracker.application.ports.SyncRunRepository;

/** Sync runs; timestamps are stored as ISO-8601 text. */
@Repository
class JdbcSyncRunRepository implements SyncRunRepository {
    private final JdbcClient jdbc;

    JdbcSyncRunRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    private static SyncRun run(ResultSet r, int row) throws SQLException {
        String finished = r.getString("finished_at");
        Long duration = r.getObject("duration_ms") == null ? null : r.getLong("duration_ms");
        JiraRequestStats.Snapshot stats = duration == null ? null : new JiraRequestStats.Snapshot(r.getLong("requests"),
                r.getLong("retries"), r.getLong("rate_limited"), r.getLong("server_errors"), r.getLong("timeouts"));
        return new SyncRun(r.getInt("id"), Instant.parse(r.getString("started_at")), finished != null ? Instant.parse(finished) : null,
                r.getBoolean("full"), r.getString("status"), r.getInt("issues"), r.getString("error"), duration, stats);
    }

    @Override
    public int start(boolean full, boolean global, Instant at) {
        KeyHolder id = new GeneratedKeyHolder();
        jdbc.sql("INSERT INTO sync_runs (started_at, \"full\", status, issues, global_scope) VALUES (:at, :full, 'running', 0, :global)")
                .param("at", at.toString()).param("full", full).param("global", global).update(id);
        return id.getKeyAs(Number.class).intValue();
    }

    @Override
    public void finish(int runId, Instant at, String status, int issues, @Nullable String error, long durationMs,
                       JiraRequestStats.Snapshot stats) {
        jdbc.sql("""
                UPDATE sync_runs SET finished_at = :at, status = :status, issues = :issues, error = :error,
                    duration_ms = :duration, requests = :requests, retries = :retries, rate_limited = :limited,
                    server_errors = :errors, timeouts = :timeouts WHERE id = :id
                """)
                .param("at", at.toString()).param("status", status).param("issues", issues).param("error", error).param("id", runId)
                .param("duration", durationMs).param("requests", stats.requests()).param("retries", stats.retries())
                .param("limited", stats.rateLimited()).param("errors", stats.serverErrors()).param("timeouts", stats.timeouts())
                .update();
    }

    @Override
    public Optional<SyncRun> findById(int id) {
        return jdbc.sql("SELECT * FROM sync_runs WHERE id = :id").param("id", id).query(JdbcSyncRunRepository::run).optional();
    }

    @Override
    public Optional<SyncRun> findLatest() {
        return jdbc.sql("SELECT * FROM sync_runs ORDER BY id DESC LIMIT 1").query(JdbcSyncRunRepository::run).optional();
    }

    @Override
    public void interruptRunning(Instant at) {
        jdbc.sql("UPDATE sync_runs SET status = 'failed', finished_at = :at, error = 'Sync interrupted by restart' WHERE status = 'running'")
                .param("at", at.toString()).update();
    }

    @Override
    public Optional<SyncRun> findLatestGlobal() {
        return jdbc.sql("SELECT * FROM sync_runs WHERE global_scope ORDER BY id DESC LIMIT 1")
                .query(JdbcSyncRunRepository::run).optional();
    }

    @Override
    public Optional<SyncRun> findLatestFullOk() {
        return jdbc.sql("SELECT * FROM sync_runs WHERE status = 'ok' AND global_scope AND full = 1 ORDER BY id DESC LIMIT 1")
                .query(JdbcSyncRunRepository::run).optional();
    }

    @Override
    public Optional<SyncRun> findLatestOk() {
        return jdbc.sql("SELECT * FROM sync_runs WHERE status = 'ok' AND global_scope ORDER BY id DESC LIMIT 1").query(JdbcSyncRunRepository::run)
                .optional();
    }
}
