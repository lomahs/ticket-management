package tracker.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.annotation.DirtiesContext;

import tracker.DemoTest;
import tracker.application.AppError.Conflict;
import tracker.application.AppError.NotFound;
import tracker.application.ports.AnkenMemberRepository;
import tracker.application.ports.OnboardingRepository;
import tracker.application.service.AccessService;
import tracker.application.service.DailyService;
import tracker.application.service.JiraSettingsService;
import tracker.application.service.JiraSettingsService.EpicView;
import tracker.application.service.OnboardingService;
import tracker.application.service.ScopeService;
import tracker.application.service.TestingGroupService;
import tracker.application.settings.SettingsStore;
import tracker.application.settings.TrackerSettings;
import tracker.domain.AccessStatus;
import tracker.domain.AnkenScope;
import tracker.domain.Onboarding;
import tracker.domain.Permissions;
import tracker.domain.Role;
import tracker.domain.Viewer;

/** Settings › Jira: an epic turned off is neither synced nor shown, and keeps everything stored for it. */
@DemoTest
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_EACH_TEST_METHOD)
class EpicOnOffTest {
    private static final Viewer ADMIN = new Viewer("minh@acme.vn", "Minh", "minh", Role.PIM, true, AccessStatus.ACTIVE,
            Permissions.defaults(Role.PIM), true, Set.of());
    private static final String EPIC = "PAY-1100";
    private static final List<String> JIRA_COPY = List.of("issues", "worklogs", "issue_events", "anken");

    @Autowired JiraSettingsService jira;
    @Autowired SettingsStore store;
    @Autowired SyncCoordinator coordinator;
    @Autowired ScopeService scopes;
    @Autowired TrackerContextLoader loader;
    @Autowired JdbcClient jdbc;

    private Map<String, Integer> rows() {
        Map<String, Integer> out = new TreeMap<>();
        jdbc.sql("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT IN ('sync_runs', 'sqlite_sequence')").query(String.class).list()
                .forEach(t -> out.put(t, jdbc.sql("SELECT count(*) FROM \"" + t + "\"").query(Integer.class).single()));
        return out;
    }

    private String summary() {
        return jdbc.sql("SELECT summary FROM issues WHERE \"key\" = 'PAY-1213'").query(String.class).single();
    }

    private void fullSync() throws Exception {
        assertThat(coordinator.request(true).get().status()).isEqualTo("ok");
    }

    @Test
    void anEpicTurnedOffIsNotSyncedOrShownAndKeepsItsData(@Autowired DailyService daily) throws Exception {
        fullSync();
        Map<String, Integer> before = rows();
        assertThat(before.get("issues")).isPositive();
        String read = summary();
        jdbc.sql("UPDATE issues SET summary = 'as stored' WHERE \"key\" = 'PAY-1213'").update();

        assertThat(jira.setEpicOn(EPIC, false).epics()).filteredOn(e -> !e.on()).extracting(EpicView::key).containsExactly(EPIC);
        fullSync();
        assertThat(coordinator.request(false).get().status()).isEqualTo("ok");

        assertThat(rows()).isEqualTo(before);
        assertThat(summary()).isEqualTo("as stored");
        assertThat(scopes.visible(ADMIN)).isNotEmpty().doesNotContain(EPIC);
        assertThatThrownBy(() -> scopes.scope(ADMIN, EPIC)).isInstanceOf(NotFound.class);
        TrackerContext ctx = loader.load(new AnkenScope(Set.copyOf(store.load().jira.listed())));
        assertThat(ctx.issues).isNotEmpty().noneMatch(i -> EPIC.equals(i.epicKey()));
        assertThat(ctx.anken).noneMatch(a -> EPIC.equals(a.key()));
        assertThat(daily.uncaptured()).doesNotContain(EPIC);

        jira.setEpicOn(EPIC, true);
        assertThat(scopes.visible(ADMIN)).contains(EPIC);
        assertThat(coordinator.request(false).get().status()).isEqualTo("ok"); // after the read the switch queued
        assertThat(summary()).isEqualTo(read); // that one is a full read, which an incremental sync would not be
        assertThat(store.load().pendingEpics).isEmpty();
        assertThat(rows()).isEqualTo(before);
    }

    @Test
    void epicsKeepTheirOrderAndAnEpicTurnedOffCanBeRemovedButNotAddedAgain() {
        List<String> order = List.copyOf(store.load().jira.epics);
        jira.setEpicOn(order.get(1), false);
        jira.setEpicOn(order.get(0), false);
        jira.setEpicOn(order.get(0), false); // twice changes nothing
        assertThat(jira.jiraSettings().epics()).extracting(EpicView::key).containsExactlyElementsOf(order);
        assertThat(jira.jiraSettings().epics()).allSatisfy(e -> assertThat(e.title()).isNotBlank());
        assertThatThrownBy(() -> jira.addEpic(order.get(0))).isInstanceOf(Conflict.class).hasMessageContaining("turned off");
        jira.removeEpic(order.get(2)); // leaves the data of those turned off
        assertThat(jira.jiraSettings().epics()).allSatisfy(e -> assertThat(e.title()).isNotBlank());
        jira.setEpicOn(order.get(0), true);
        jira.setEpicOn(order.get(1), true);
        assertThat(store.load().jira.epics).startsWith(order.get(0), order.get(1)).doesNotContain(order.get(2));
        jira.setEpicOn(order.get(0), false);
        jira.removeEpic(order.get(0));
        assertThat(jira.jiraSettings().epics()).extracting(EpicView::key).doesNotContain(order.get(0));
        assertThatThrownBy(() -> jira.setEpicOn(order.get(0), true)).isInstanceOf(NotFound.class);
    }

    @Test
    void everyEpicCanBeTurnedOff() throws Exception {
        List<String> order = List.copyOf(store.load().jira.epics);
        Map<String, Integer> before = rows();
        order.forEach(k -> jira.setEpicOn(k, false));
        fullSync();
        assertThat(scopes.visible(ADMIN)).isEmpty();
        assertThat(rows()).isEqualTo(before);
    }

    /** What the app holds besides Jira stays when an epic is removed; its Jira copy goes and is read again when it is added back. */
    @Test
    void removingAnEpicClearsOnlyItsJiraCopy() throws Exception {
        fullSync();
        Map<String, Integer> before = rows();
        TrackerSettings settings = store.load();
        jira.removeEpic(EPIC);
        Map<String, Integer> after = rows();
        assertThat(after.keySet().stream().filter(t -> !after.get(t).equals(before.get(t)))).containsExactlyInAnyOrderElementsOf(JIRA_COPY);
        assertThat(store.load().anken).containsOnlyKeys(settings.anken.keySet());
        jira.addEpic(EPIC);
        assertThat(coordinator.request(false).get().status()).isEqualTo("ok");
        assertThat(rows()).isEqualTo(before);
    }

    @Test
    void editingAUserOrAReportGroupKeepsTheEpicTurnedOff(@Autowired AccessService access, @Autowired AnkenMemberRepository members,
                                                        @Autowired TestingGroupService groups) {
        members.add(EPIC, "an", "minh@acme.vn", "2026-10-07T00:00:00Z");
        long group = groups.save(ADMIN, null, "Release", List.of(EPIC, "PAY-1300")).id();
        jira.setEpicOn(EPIC, false);

        assertThat(access.users()).filteredOn(u -> u.member().id().equals("an")).allSatisfy(u -> assertThat(u.anken()).doesNotContain(EPIC));
        access.patchUser(ADMIN, "an", new AccessService.UserPatch(null, null, null, false, null, null, null, Map.of(), null, List.of("PAY-1300")));
        groups.save(ADMIN, group, "Release 2", List.of("PAY-1300"));
        assertThat(groups.list(ADMIN).getFirst().members()).extracting(TestingGroupService.ReportGroupMember::key).containsExactly("PAY-1300");

        jira.setEpicOn(EPIC, true);
        assertThat(members.findEpicsOf("an")).containsExactlyInAnyOrder(EPIC, "PAY-1300");
        assertThat(groups.list(ADMIN).getFirst().members()).extracting(TestingGroupService.ReportGroupMember::key)
                .containsExactlyInAnyOrder(EPIC, "PAY-1300");
    }

    @Test
    void onboardingLeavesOutAnEpicTurnedOff(@Autowired OnboardingService onboarding, @Autowired OnboardingRepository repo) {
        repo.save(new Onboarding(EPIC, "", List.of(), 2, "2026-10-01T00:00:00Z", "minh", "2026-10-01T00:00:00Z", "minh", null));
        jira.setEpicOn(EPIC, false);
        assertThat(onboarding.list()).noneMatch(o -> o.epicKey().equals(EPIC));
        assertThatThrownBy(() -> onboarding.get(EPIC)).isInstanceOf(NotFound.class);
        assertThatThrownBy(() -> onboarding.start(ADMIN, EPIC)).isInstanceOf(Conflict.class);
        jira.setEpicOn(EPIC, true);
        assertThat(onboarding.get(EPIC).step()).isEqualTo(2);
    }
}
