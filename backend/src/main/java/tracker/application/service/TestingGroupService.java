package tracker.application.service;

import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import tracker.application.AppError.Conflict;
import tracker.application.AppError.Invalid;
import tracker.application.AppError.NotFound;
import tracker.application.ports.OnboardingRepository;
import tracker.application.ports.TestingGroupRepository;
import tracker.application.service.TestingService.CaseRow;
import tracker.application.service.TestingService.SummaryView;
import tracker.application.service.TestingService.TestBurndownView;
import tracker.application.service.TestingService.TestDailyView;
import tracker.application.settings.SettingsStore;
import tracker.domain.DraftAnken;
import tracker.domain.RuleError;
import tracker.domain.Viewer;
import tracker.domain.testing.TestingReportGroup;

@Service
public class TestingGroupService {
    private final TestingGroupRepository groups;
    private final ScopeService scopes;
    private final TestingService testing;
    private final SettingsStore settings;
    private final OnboardingRepository onboarding;
    private final Clock clock;
    private final TestingConfigService configs;

    public TestingGroupService(TestingGroupRepository groups, ScopeService scopes, TestingService testing,
                               SettingsStore settings, OnboardingRepository onboarding, Clock clock, TestingConfigService configs) {
        this.configs = configs;
        this.groups = groups;
        this.scopes = scopes;
        this.testing = testing;
        this.settings = settings;
        this.onboarding = onboarding;
        this.clock = clock;
    }

    public record ReportGroupMember(String key, String title, @Nullable String prefix) {}
    public record ReportGroup(long id, String name, List<ReportGroupMember> members) {}

    public List<ReportGroup> list(Viewer viewer) {
        Set<String> visible = scopes.visible(viewer);
        var definitions = groups.list();
        Set<String> keys = new HashSet<>();
        definitions.forEach(g -> g.epics().stream().filter(visible::contains).forEach(keys::add));
        Map<String, String> titles = groups.titles(keys);
        var s = settings.load();
        return definitions.stream().map(g -> new ReportGroup(g.id(), g.name(), g.epics().stream()
                .filter(visible::contains).map(k -> new ReportGroupMember(k, titles.getOrDefault(k, ""),
                        JiraSettingsService.ankenPrefixOf(s, onboarding, k))).toList()))
                .filter(g -> viewer.admin() || !g.members().isEmpty()).toList();
    }

    /** Empty groups are for Settings only, even for admins. */
    public List<ReportGroup> availableGroups(Viewer viewer) {
        return list(viewer).stream().filter(g -> !g.members().isEmpty()).toList();
    }

    public ReportGroup requireAvailableGroup(Viewer viewer, long id) {
        return availableGroups(viewer).stream().filter(g -> g.id() == id).findFirst().orElseThrow(TestingGroupService::unavailable);
    }

    public TestingConfigService.SettingsPreview preview(Viewer viewer, @Nullable Long id, List<String> epics) {
        Set<String> visible = scopes.visible(viewer);
        if (epics.isEmpty()) throw new Invalid("Choose tracked anken only", "epics");
        var group = definition(id, "Preview", epics, visible);
        return configs.preview(group.epics(), visible);
    }

    @Transactional
    public TestingReportGroup save(Viewer viewer, @Nullable Long id, String name, List<String> epics) {
        var group = definition(id, name, epics, scopes.visible(viewer));
        String at = Instant.now(clock).toString();
        var saved = groups.save(group, viewer.name(), at);
        configs.copy(saved.epics(), viewer.name(), at);
        return saved;
    }

    private TestingReportGroup definition(@Nullable Long id, String name, List<String> epics, Set<String> visible) {
        if (id != null && id <= 0) throw unavailable();
        if (epics.stream().anyMatch(k -> DraftAnken.isKey(k) || !visible.contains(k))) {
            throw new Invalid("Choose tracked anken only", "epics");
        }
        List<String> members = new ArrayList<>(epics);
        if (id != null) { // the anken turned off are not offered, so the group keeps them
            var s = settings.load();
            groups.find(id).orElseThrow(TestingGroupService::unavailable).epics().stream().filter(s.jira::off).forEach(members::add);
        }
        for (var other : groups.list()) {
            if (id != null && id == other.id()) continue;
            for (String key : members) {
                if (other.epics().contains(key)) {
                    String label = visible.contains(key) ? key : key + " (turned off)";
                    throw new Conflict(label + " is already in the report group " + other.name() + ".", "epics");
                }
            }
        }
        try {
            return new TestingReportGroup(id == null ? 0 : id, name, members);
        } catch (RuleError e) {
            throw new Invalid(e.getMessage(), name.isBlank() ? "name" : "epics");
        }
    }

    @Transactional
    public void delete(long id) {
        if (!groups.delete(id)) throw unavailable();
    }

    private static NotFound unavailable() {
        return new NotFound("Report group unavailable", "group");
    }

    private List<String> members(Viewer viewer, long id, @Nullable String epic) {
        Set<String> visible = scopes.visible(viewer);
        var selected = groups.find(id).orElseThrow(TestingGroupService::unavailable).epics().stream()
                .filter(visible::contains).filter(k -> epic == null || k.equals(epic)).toList();
        if (selected.isEmpty()) throw unavailable();
        return selected;
    }

    public SummaryView summary(Viewer viewer, long id, boolean metadata) {
        return testing.groupSummary(members(viewer, id, null), metadata);
    }

    public TestDailyView daily(Viewer viewer, long id) {
        return testing.groupDaily(members(viewer, id, null));
    }

    public TestBurndownView burndown(Viewer viewer, long id, @Nullable String epic, @Nullable Long file, @Nullable String phase) {
        return testing.groupBurndown(members(viewer, id, epic), file, phase);
    }

    public List<CaseRow> cases(Viewer viewer, long id, @Nullable String epic, List<String> statuses, @Nullable Long file) {
        return testing.groupCases(members(viewer, id, epic), statuses, file);
    }
}
