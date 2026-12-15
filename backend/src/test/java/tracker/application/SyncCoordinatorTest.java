package tracker.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;

import java.time.Instant;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.Test;

import tracker.application.SyncService.SyncResult;
import tracker.application.ports.SettingsRepository;
import tracker.application.ports.SyncRunRepository;
import tracker.application.settings.TrackerSettings;

class SyncCoordinatorTest {
    final SyncService sync = mock(SyncService.class);
    final SettingsRepository settings = mock(SettingsRepository.class);
    final SyncRunRepository runs = mock(SyncRunRepository.class);
    final TrackerSettings s = new TrackerSettings();
    final SyncResult ok = new SyncResult(1, "ok", 0, null);

    @Test
    void errorReleasesWaitersAndWorkerCanRunAgain() throws Exception {
        when(settings.load()).thenReturn(s);
        var error = new NoClassDefFoundError("missing dependency");
        when(sync.run(true, false, Set.of())).thenThrow(error).thenReturn(ok);
        try (var worker = Executors.newSingleThreadExecutor()) {
            var coordinator = new SyncCoordinator(sync, settings, runs, worker, SyncTest.CLOCK);
            var first = coordinator.request(false);
            worker.submit(() -> {}).get(3, TimeUnit.SECONDS);
            assertThat(first).isCompletedExceptionally();
            assertThat(first.handle((result, failure) -> failure).join()).isSameAs(error);
            assertThat(coordinator.busy()).isFalse();
            assertThat(coordinator.request(false).get(3, TimeUnit.SECONDS)).isEqualTo(ok);
        }
    }

    @Test
    void onePendingFullAbsorbsOtherRequestsEvenAfterFailure() throws Exception {
        when(settings.load()).thenReturn(s);
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        when(sync.run(true, false, Set.of())).thenAnswer(call -> {
            entered.countDown();
            release.await(5, TimeUnit.SECONDS);
            return new SyncResult(1, "failed", 0, "offline");
        });
        when(sync.run(eq(true), eq(true), anySet())).thenReturn(ok);
        try (var worker = Executors.newSingleThreadExecutor()) {
            var coordinator = new SyncCoordinator(sync, settings, runs, worker, SyncTest.CLOCK);
            var first = coordinator.request(false);
            assertThat(entered.await(2, TimeUnit.SECONDS)).isTrue();
            assertThat(coordinator.request(false)).isSameAs(first);
            s.pendingEpics.add("A");
            var pending = coordinator.settingsChanged(s);
            s.pendingFull = true;
            assertThat(coordinator.settingsChanged(s)).isSameAs(pending);
            assertThat(coordinator.request(true)).isSameAs(pending);
            assertThat(coordinator.busy()).isTrue();
            release.countDown();
            assertThat(first.get().status()).isEqualTo("failed");
            assertThat(pending.get()).isEqualTo(ok);
        }
        verify(sync).run(true, false, Set.of());
        verify(sync).run(true, true, Set.of("A"));
        verifyNoMoreInteractions(sync);
    }

    @Test
    void addingEpicDuringFullOnlyNeedsTheNewEpicAfterSuccess() throws Exception {
        s.pendingFull = true;
        when(settings.load()).thenReturn(s);
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        when(sync.run(true, true, Set.of())).thenAnswer(call -> {
            entered.countDown();
            release.await(5, TimeUnit.SECONDS);
            s.pendingFull = false;
            return ok;
        });
        when(sync.run(false, false, Set.of("B"))).thenReturn(ok);
        try (var worker = Executors.newSingleThreadExecutor()) {
            var coordinator = new SyncCoordinator(sync, settings, runs, worker, SyncTest.CLOCK);
            coordinator.settingsChanged(s);
            assertThat(entered.await(2, TimeUnit.SECONDS)).isTrue();
            s.pendingEpics.add("B");
            var second = coordinator.settingsChanged(s);
            release.countDown();
            assertThat(second.get()).isEqualTo(ok);
        }
        verify(sync).run(true, true, Set.of());
        verify(sync).run(false, false, Set.of("B"));
        verifyNoMoreInteractions(sync);
    }

    @Test
    void restartResumesPendingEpicsAndCoalescesBeforeWorkerStarts() throws Exception {
        s.pendingEpics.add("A");
        when(settings.load()).thenReturn(s);
        when(sync.run(false, false, Set.of("A", "B"))).thenReturn(ok);
        var gate = new CountDownLatch(1);
        try (var worker = Executors.newSingleThreadExecutor()) {
            worker.submit(() -> gate.await(5, TimeUnit.SECONDS));
            var coordinator = new SyncCoordinator(sync, settings, runs, worker, SyncTest.CLOCK);
            coordinator.recover();
            verify(runs).interruptRunning(Instant.now(SyncTest.CLOCK));
            assertThat(coordinator.busy()).isTrue();
            s.pendingEpics.add("B");
            var second = coordinator.settingsChanged(s);
            gate.countDown();
            assertThat(second.get()).isEqualTo(ok);
        }
        verify(sync).run(false, false, Set.of("A", "B"));
        verifyNoMoreInteractions(sync);
    }
}
