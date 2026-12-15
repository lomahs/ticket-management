package tracker.adapters.scheduling;

import static org.assertj.core.api.Assertions.assertThat;

import static org.mockito.Mockito.*;

import java.time.Clock;
import java.util.List;
import java.util.concurrent.CompletableFuture;

import tracker.application.SyncCoordinator;
import tracker.application.SyncService;
import tracker.application.TrackerContextLoader;
import tracker.application.ports.SettingsRepository;
import tracker.application.service.DailyService;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import tracker.TrackerTest;
import tracker.application.ports.SyncRunRepository;
import tracker.application.settings.SettingsStore;

/** The scheduled check syncs when the interval set in Settings → Jira has passed, and never when it is "manual". */
@TrackerTest
class SyncSchedulerTest {
    @Autowired
    SyncScheduler scheduler;
    @Autowired
    SettingsStore settings;
    @Autowired
    SyncRunRepository runs;

    @Test
    void captureWaitsForSyncAndFallsBackOnlyOnce(@Autowired SettingsRepository repository,
            @Autowired TrackerContextLoader context) {
        settings.update(s -> {
            s.dailyCapture = "00:00";
            s.jira.epics.add("PAY-1");
            s.workingHours = new tracker.domain.WorkingHours(8, List.of(1, 2, 3, 4, 5, 6, 7), 0);
        });
        var daily = mock(DailyService.class);
        var sync = mock(SyncCoordinator.class);
        var pending = new CompletableFuture<SyncService.SyncResult>();
        when(sync.request(false)).thenReturn(pending);
        when(daily.uncaptured()).thenReturn(List.of("PAY-1"));
        var capture = new DailyCaptureScheduler(repository, sync, daily, context, Clock.systemUTC());
        capture.captureWhenDue();
        capture.captureWhenDue();
        verify(sync).request(false);
        verify(daily, never()).capture(any(), any(), any());
        pending.complete(new SyncService.SyncResult(1, "failed", 0, "offline"));
        verify(daily).capture(any(), eq("PAY-1"), eq("auto"));
    }

    @Test
    void syncsWhenDueOnly() {
        settings.update(s -> {
            s.jira.epics = new java.util.ArrayList<>(List.of("PAY-1"));
            s.jira.interval = "manual";
        });
        scheduler.syncWhenDue();
        assertThat(runs.findLatest()).isEmpty();

        settings.update(s -> s.jira.interval = "15");
        scheduler.syncWhenDue(); // never synced: due now (no site is configured, so the run fails and is recorded)
        org.awaitility.Awaitility.await().until(() -> runs.findLatest().isPresent());
        int first = runs.findLatest().orElseThrow().id();
        scheduler.syncWhenDue(); // the last run started less than 15 minutes ago
        assertThat(runs.findLatest().orElseThrow().id()).isEqualTo(first);
    }
}
