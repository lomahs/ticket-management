package tracker.adapters.web;

import java.util.List;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import tracker.adapters.web.auth.Open;
import tracker.adapters.web.auth.Open.Rule;
import tracker.adapters.web.auth.Requires;
import tracker.application.service.TestingConfigService.SettingsPreview;
import tracker.application.service.TestingGroupService;
import tracker.application.service.TestingGroupService.ReportGroup;
import tracker.application.service.TestingService.CaseRow;
import tracker.application.service.TestingService.SummaryView;
import tracker.application.service.TestingService.TestBurndownView;
import tracker.application.service.TestingService.TestDailyView;
import tracker.domain.Feature;
import tracker.domain.Level;
import tracker.domain.Viewer;
import tracker.domain.testing.TestingReportGroup;

@RestController
@RequestMapping("/api/v1/testing-groups")
public class TestingGroupApi {
    private final TestingGroupService groups;

    public TestingGroupApi(TestingGroupService groups) {
        this.groups = groups;
    }

    public record ReportGroupIn(@NotBlank String name, @NotNull List<@NotBlank String> epics) {}

    @Requires(feature = Feature.TESTING, level = Level.READ)
    @GetMapping
    public List<ReportGroup> reportGroups(Viewer viewer) {
        return groups.list(viewer);
    }

    @Open(Rule.ADMIN)
    @GetMapping("/settings-preview")
    public SettingsPreview settingsPreview(@RequestParam List<String> epics, @RequestParam(required = false) @Nullable Long id, Viewer viewer) {
        return groups.preview(viewer, id, epics);
    }

    @Open(Rule.ADMIN)
    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public TestingReportGroup createReportGroup(@Valid @RequestBody ReportGroupIn body, Viewer viewer) {
        return groups.save(viewer, null, body.name(), body.epics());
    }

    @Open(Rule.ADMIN)
    @PutMapping("/{id}")
    public TestingReportGroup updateReportGroup(@PathVariable long id, @Valid @RequestBody ReportGroupIn body, Viewer viewer) {
        return groups.save(viewer, id, body.name(), body.epics());
    }

    @Open(Rule.ADMIN)
    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void deleteReportGroup(@PathVariable long id) {
        groups.delete(id);
    }

    @Requires(feature = Feature.TESTING, level = Level.READ)
    @GetMapping("/{id}/summary")
    public SummaryView groupSummary(@PathVariable long id, @RequestParam(defaultValue = "false") boolean metadata, Viewer viewer) {
        return groups.summary(viewer, id, metadata);
    }

    @Requires(feature = Feature.TESTING, level = Level.READ)
    @GetMapping("/{id}/daily")
    public TestDailyView groupDaily(@PathVariable long id, Viewer viewer) {
        return groups.daily(viewer, id);
    }

    @Requires(feature = Feature.TESTING, level = Level.READ)
    @GetMapping("/{id}/burndown")
    public TestBurndownView groupBurndown(@PathVariable long id, @RequestParam(required = false) @Nullable String epic,
                                          @RequestParam(required = false) @Nullable Long file,
                                          @RequestParam(required = false) @Nullable String phase, Viewer viewer) {
        return groups.burndown(viewer, id, epic, file, phase);
    }

    @Requires(feature = Feature.TESTING, level = Level.READ)
    @GetMapping("/{id}/cases")
    public List<CaseRow> groupCases(@PathVariable long id, @RequestParam(required = false) @Nullable String epic,
                                    @RequestParam(required = false) @Nullable List<String> status,
                                    @RequestParam(required = false) @Nullable Long file, Viewer viewer) {
        return groups.cases(viewer, id, epic, status == null ? List.of() : status, file);
    }
}
