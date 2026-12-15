package tracker.application;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.ApplicationContext;
import org.springframework.core.annotation.Order;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.annotation.DirtiesContext;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;

import tracker.DemoTest;
import tracker.application.service.AnkenSettingsInitializer;
import tracker.application.service.JiraSettingsService;
import tracker.application.settings.SettingsStore;
import tracker.application.settings.TrackerSettings;
import tracker.domain.WorkStructure;

@DemoTest
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_EACH_TEST_METHOD)
class AnkenSettingsTest {
    @Autowired
    SettingsStore store;
    @Autowired
    AnkenSettingsInitializer initializer;
    @Autowired
    JiraSettingsService jiraSettings;
    @Autowired
    JdbcClient jdbc;
    @Autowired
    ObjectMapper json;
    @Autowired
    ApplicationContext context;

    private static final WorkStructure CUSTOM = new WorkStructure(List.of("Alpha", "Beta"), List.of());

    @Test
    void oldDocumentIsInitialized() throws Exception {
        store.update(s -> s.structure = CUSTOM);
        // an old database: the stored document has no "anken" key
        ObjectNode doc = (ObjectNode) json.readTree(jdbc.sql("SELECT value FROM settings WHERE id = 1").query(String.class).single());
        assertThat(doc.remove("anken")).isNotNull();
        jdbc.sql("UPDATE settings SET value = :v WHERE id = 1").param("v", json.writeValueAsString(doc)).update();
        assertThat(jdbc.sql("SELECT value FROM settings WHERE id = 1").query(String.class).single()).doesNotContain("\"anken\"");
        assertThat(store.load().anken).isEmpty();

        // start-up: the runner bean initializes every tracked epic, and runs before the member seeder
        ApplicationRunner init = context.getBean("ankenSettingsInit", ApplicationRunner.class);
        init.run(null);
        TrackerSettings s = store.load();
        assertThat(s.jira.epics).isNotEmpty();
        for (String e : s.jira.epics) {
            assertThat(s.structureOf(e)).isEqualTo(CUSTOM);
            assertThat(s.anken.get(e).nameRules.rule).isEqualTo(s.nameRules.rule);
        }
        assertThat(s.anken.keySet()).containsExactlyInAnyOrderElementsOf(s.jira.epics);
        assertThat(context.findAnnotationOnBean("ankenSettingsInit", Order.class).value())
                .isLessThan(context.findAnnotationOnBean("ankenMemberSeed", Order.class).value());
        assertThat(initializer.ensureAll()).isZero();
    }

    @Test
    void editingTheDefaultLeavesExistingAnkenAlone() {
        store.update(s -> s.anken.clear());
        initializer.ensureAll();
        List<String> before = store.load().structureOf("PAY-1100").phases();
        store.update(s -> s.structure = CUSTOM);
        TrackerSettings s = store.load();
        assertThat(s.structureOf("PAY-1100").phases()).isEqualTo(before).isNotEqualTo(CUSTOM.phases());
        assertThat(s.structureOf("NOPE-1")).isSameAs(s.structure);
    }

    @Test
    void addEpicCopiesTheDefault() {
        store.update(s -> s.structure = CUSTOM);
        jiraSettings.addEpic("PAY-1500");
        TrackerSettings s = store.load();
        assertThat(s.anken).containsKey("PAY-1500");
        assertThat(s.structureOf("PAY-1500")).isEqualTo(s.structure);
        assertThat(s.nameRulesOf("PAY-1500").rule).isEqualTo(s.nameRules.rule);
        assertThat(s.nameRulesOf("PAY-1500").aliases).isEqualTo(s.nameRules.aliases).isNotSameAs(s.nameRules.aliases);
    }

    @Test
    void reclassifiesLocallyWithoutRewritingHistory(@Autowired tracker.application.ports.IssueRepository issues,
            @Autowired tracker.application.ports.SyncRunRepository runs, @Autowired SyncService sync) {
        var before = runs.findLatest();
        String epic = "PAY-1100";
        var old = issues.findByKey("PAY-1213").orElseThrow();
        var worklogIds = jdbc.sql("SELECT id FROM worklogs ORDER BY id").query(Long.class).list();
        var eventIds = jdbc.sql("SELECT id FROM issue_events ORDER BY id").query(Long.class).list();
        var custom = new WorkStructure(List.of("Test"), List.of(new tracker.domain.TaskTemplate("*", "Test", "", false)));
        jiraSettings.saveStructure(epic, custom);
        var child = issues.findByKey(old.key()).orElseThrow();
        assertThat(child.phase()).isEqualTo("Test");
        assertThat(child.step()).isNull();
        assertThat(child.worklogs()).isEqualTo(old.worklogs());
        assertThat(child.events()).isEqualTo(old.events());
        jiraSettings.saveStructure(null, CUSTOM);
        assertThat(store.load().structureOf(epic)).isEqualTo(custom);
        jiraSettings.copySettings("PAY-1300", epic);
        jiraSettings.saveNameRules(epic, "", java.util.Map.of(), null);
        jiraSettings.saveDraftStructure("draft-99", custom);
        jiraSettings.moveStructure("draft-99", epic);
        assertThat(runs.findLatest()).isEqualTo(before);
        assertThat(jdbc.sql("SELECT id FROM worklogs ORDER BY id").query(Long.class).list()).isEqualTo(worklogIds);
        assertThat(jdbc.sql("SELECT id FROM issue_events ORDER BY id").query(Long.class).list()).isEqualTo(eventIds);
        var local = issues.findByEpics(List.of(epic));
        assertThat(sync.run(true).status()).isEqualTo("ok");
        assertThat(issues.findByEpics(List.of(epic))).isEqualTo(local);
    }

    @Test
    void removingLastEpicClearsCacheAndKeepsSettings(@Autowired tracker.application.ports.SyncRunRepository runs) {
        var before = runs.findLatest();
        var keys = store.load().jira.epics;
        keys.forEach(jiraSettings::removeEpic);
        assertThat(jdbc.sql("SELECT count(*) FROM issues").query(Integer.class).single()).isZero();
        assertThat(jdbc.sql("SELECT count(*) FROM anken").query(Integer.class).single()).isZero();
        assertThat(store.load().anken.keySet()).containsAll(keys);
        assertThat(runs.findLatest()).isEqualTo(before);
    }

    @Test
    void unknownEpicFallsBackToTheDefault() {
        TrackerSettings s = store.load();
        assertThat(s.structureOf("NOPE-1")).isSameAs(s.structure);
        assertThat(s.structureOf(null)).isSameAs(s.structure);
        assertThat(s.structureOf(" ")).isSameAs(s.structure);
        assertThat(s.nameRulesOf("NOPE-1")).isSameAs(s.nameRules);
    }
}
