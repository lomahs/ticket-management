package tracker.application.service;

import java.time.Clock;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import tracker.application.AppError.Conflict;
import tracker.application.AppError.Invalid;
import tracker.application.AppError.NotFound;
import tracker.application.ports.TestingGroupRepository;
import tracker.application.ports.TestingRepository;
import tracker.application.settings.SettingsStore;
import tracker.application.settings.TrackerSettings.JiraConnection;
import tracker.domain.RuleError;
import tracker.domain.Viewer;
import tracker.domain.testing.TestingConfig;
import tracker.domain.testing.TestingReportGroup;

@Service
public class TestingConfigService {
    private final TestingRepository repo;
    private final TestingGroupRepository groups;
    private final SettingsStore settings;
    private final Clock clock;

    public TestingConfigService(TestingRepository repo, TestingGroupRepository groups, SettingsStore settings, Clock clock) {
        this.repo = repo;
        this.groups = groups;
        this.settings = settings;
        this.clock = clock;
    }

    public record ConfigGroup(String name, List<String> members, int off, @Nullable String conflict) {}
    public record AnkenConfig(Map<String, String> settings, List<String> own, @Nullable ConfigGroup group) {}
    public record SettingsPreview(String source, List<String> changed, int off) {}

    public Map<String, String> shared() {
        Map<String, String> stored = repo.configs();
        Map<String, String> out = new LinkedHashMap<>();
        for (String name : TestingConfig.NAMES) {
            out.put(name, TestingConfig.value(stored, name));
        }
        return out;
    }

    Map<String, String> effective(String epic) {
        return resolve(repo.ownConfigs(epic));
    }

    private Map<String, String> resolve(Map<String, String> own) {
        var settings = shared();
        settings.putAll(own);
        return settings;
    }

    @Transactional
    public Map<String, String> saveShared(String name, String json, Viewer by) {
        validate(name, json);
        repo.saveConfig(name, json, by.name(), Instant.now(clock).toString());
        return shared();
    }

    private static void validate(String name, @Nullable String json) {
        if (!TestingConfig.NAMES.contains(name)) throw new NotFound("No testing config " + name, "name");
        if (json == null) return;
        try {
            TestingConfig.validate(name, json);
        } catch (RuleError e) {
            throw new Invalid(e.getMessage(), "json");
        }
    }

    public AnkenConfig read(String epic, Viewer viewer) {
        var own = repo.ownConfigs(epic);
        ConfigGroup info = null;
        if (viewer.admin()) {
            var all = groups.list();
            var group = all.stream().filter(g -> g.epics().contains(epic)).findFirst();
            if (group.isPresent()) {
                var g = group.get();
                var jira = settings.load().jira;
                var members = g.epics().stream().filter(jira.epics::contains).toList();
                int off = (int) g.epics().stream().filter(jira::off).count();
                info = new ConfigGroup(g.name(), members, off, conflict(g, all, jira));
            }
        }
        return new AnkenConfig(resolve(own), List.copyOf(own.keySet()), info);
    }

    // A legacy overlap anywhere in this group would leave another group's settings inconsistent.
    private static @Nullable String conflict(TestingReportGroup group, List<TestingReportGroup> all, JiraConnection jira) {
        for (String key : group.epics()) {
            var names = all.stream().filter(g -> g.epics().contains(key)).map(TestingReportGroup::name).toList();
            if (names.size() > 1) {
                String label = jira.off(key) ? key + " (turned off)" : key;
                return label + " is in multiple report groups: " + String.join(", ", names)
                        + ". To change these settings, leave it in one group in Settings › Jira.";
            }
        }
        return null;
    }

    @Transactional
    public AnkenConfig save(String epic, String name, @Nullable String json, Viewer by) {
        validate(name, json);
        var all = groups.list();
        var members = List.of(epic);
        for (var group : all) {
            if (!group.epics().contains(epic)) continue;
            String problem = conflict(group, all, settings.load().jira);
            if (problem != null) throw new Conflict(problem, "epics");
            members = group.epics();
            break;
        }
        String at = Instant.now(clock).toString();
        for (String member : members) write(member, name, json, by.name(), at);
        return read(epic, by);
    }

    private void write(String epic, String name, @Nullable String json, String by, String at) {
        if (json == null) repo.deleteOwnConfig(epic, name);
        else repo.saveOwnConfig(epic, name, json, by, at);
    }

    // Absence means following shared edits, even if the current values look identical.
    private Map<String, List<String>> changes(List<String> members, Map<String, String> source) {
        Map<String, List<String>> changed = new LinkedHashMap<>();
        for (String key : members.subList(1, members.size())) {
            var own = repo.ownConfigs(key);
            var names = TestingConfig.NAMES.stream()
                    .filter(name -> !TestingConfig.sameSetting(name, source.get(name), own.get(name))).toList();
            if (!names.isEmpty()) changed.put(key, names);
        }
        return changed;
    }

    SettingsPreview preview(List<String> members, Set<String> visible) {
        String source = members.getFirst();
        var changed = changes(members, repo.ownConfigs(source)).keySet();
        var shown = changed.stream().filter(visible::contains).toList();
        int off = (int) changed.stream().filter(settings.load().jira::off).count();
        return new SettingsPreview(source, shown, off);
    }

    @Transactional
    public void copy(List<String> members, String by, String at) {
        var source = repo.ownConfigs(members.getFirst());
        changes(members, source).forEach((key, names) -> {
            for (String name : names) write(key, name, source.get(name), by, at);
        });
    }
}
