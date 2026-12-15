package tracker.adapters.scheduling;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;

import org.springframework.context.annotation.Profile;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import tracker.application.SyncCoordinator;
import tracker.application.ports.SettingsRepository;
import tracker.application.ports.SyncRunRepository.SyncRun;
import tracker.application.ports.SyncRunRepository;

/** Runs an incremental sync when the interval set in Settings → Jira has passed since the last sync ("manual": never). */
@Component
@Profile("!demo")
class SyncScheduler {

    private final SettingsRepository settings;
    private final SyncRunRepository runs;
    private final SyncCoordinator sync;
    private final Clock clock;

    SyncScheduler(SettingsRepository settings, SyncRunRepository runs, SyncCoordinator sync, Clock clock) {
        this.settings = settings;
        this.runs = runs;
        this.sync = sync;
        this.clock = clock;
    }

    @Scheduled(initialDelayString = "${tracker.sync.check-every:PT1M}", fixedDelayString = "${tracker.sync.check-every:PT1M}")
    void syncWhenDue() {
        String interval = settings.load().jira.interval;
        if (interval.equals("manual") || settings.load().jira.epics.isEmpty()) {
            return;
        }
        Instant last = runs.findLatestGlobal().map(SyncRun::startedAt).orElse(Instant.EPOCH);
        if (Instant.now(clock).isBefore(last.plus(Duration.ofMinutes(Long.parseLong(interval))))) {
            return;
        }
        sync.request(false);
    }
}
