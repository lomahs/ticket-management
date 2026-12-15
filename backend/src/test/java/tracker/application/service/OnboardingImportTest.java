package tracker.application.service;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import org.junit.jupiter.api.Test;

import tracker.application.SyncCoordinator;
import tracker.application.SyncService;
import tracker.application.ports.JiraError;
import tracker.application.settings.SettingsStore;
import tracker.application.settings.TrackerSettings;

class OnboardingImportTest {
    @Test
    void failedImportQueuesBackgroundRetryAndReportsOriginalError() {
        var settings = mock(SettingsStore.class);
        var sync = mock(SyncService.class);
        var coordinator = mock(SyncCoordinator.class);
        var jira = new JiraSettingsService(settings, null, null, null, null, null, null, sync, null, coordinator);
        var epic = new JiraSettingsService.EpicLookup("PAY-1500", "Refund automation", "PAY", true);
        var pending = new TrackerSettings();
        pending.jira.interval = "manual";
        pending.jira.epics.add(epic.key());
        pending.pendingEpics.add(epic.key());
        when(settings.load()).thenReturn(pending);
        JiraError error = new JiraError("offline");
        doThrow(error).when(sync).importEpic(epic.key());

        assertThatThrownBy(() -> jira.importForOnboarding(epic)).isSameAs(error);
        verify(coordinator).settingsChanged(pending);
    }
}
