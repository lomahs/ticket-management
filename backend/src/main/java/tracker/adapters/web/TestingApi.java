package tracker.adapters.web;

import java.util.List;
import java.util.Map;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import com.fasterxml.jackson.databind.JsonNode;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.responses.ApiResponse;

import tracker.adapters.web.auth.Open;
import tracker.adapters.web.auth.Open.Rule;
import tracker.adapters.web.auth.Requires;
import tracker.application.service.ScopeService;
import tracker.application.service.TestingConfigService;
import tracker.application.service.TestingConfigService.AnkenConfig;
import tracker.application.service.TestingService;
import tracker.application.service.TestingRuns.RunView;
import tracker.application.service.TestingService.AutoLinkView;
import tracker.application.service.TestingService.ExecuteTask;
import tracker.application.service.TestingService.TestBurndownView;
import tracker.application.service.TestingService.CaseRow;
import tracker.application.service.TestingService.ClearResult;
import tracker.application.service.TestingService.TestDailyView;
import tracker.application.service.TestingService.FileView;
import tracker.application.service.TestingService.FunctionOption;
import tracker.application.service.TestingService.SourceView;
import tracker.application.service.TestingService.SummaryView;
import tracker.application.ports.TestWorkbooks.Operation;
import tracker.application.service.TestingRuns.FileProgress;
import tracker.domain.AnkenScope;
import tracker.domain.Feature;
import tracker.domain.Level;
import tracker.domain.Viewer;

/** Testing: the test case files of an anken (Tool), their figures (Summary, Daily, Detail, Burndown) and the config. */
@RestController
@RequestMapping("/api/v1/testing")
public class TestingApi {
    private final TestingService testing;
    private final ScopeService scopes;
    private final TestingConfigService configs;

    public TestingApi(TestingService testing, ScopeService scopes, TestingConfigService configs) {
        this.configs = configs;
        this.testing = testing;
        this.scopes = scopes;
    }

    public record PathIn(@Nullable String path) {
    }

    public record PathOut(@Nullable String path) {
    }

    public record ScopeIn(@NotNull Boolean manage) {
    }

    public record TrackingIn(@NotEmpty String name) {
    }

    /** @param files names as Tool lists them; none: every tracked file loaded */
    public record FilesIn(@Nullable List<String> files) {
    }

    public record ToolDataIn(@NotNull Operation operation, @NotEmpty List<@NotEmpty String> files, @Nullable Boolean force) {
    }

    /** @param keep the statuses whose rows keep their results */
    public record ClearIn(@Nullable List<String> files, @Nullable List<String> keep, boolean apply,
                          @Nullable Map<String, String> tokens) {
    }

    /** @param function a function of the file's Task; null to unlink the function */
    public record LinkIn(@Nullable String function) {
    }

    public record RemoveIn(@NotEmpty List<@NotNull Long> files) {
    }

    public record PhaseIn(@NotEmpty List<@NotNull Long> files,
                          @com.fasterxml.jackson.annotation.JsonProperty(required = true) @Nullable String phase) {
    }

    /** @param task the Jira Task key; null keeps the phase and clears the Task and function */
    public record TaskIn(@NotEmpty List<@NotNull Long> files, @Nullable String task) {
    }

    /** @param files the files to detect; none: every file with a Task and no function */
    public record AutoLinkIn(@Nullable List<Long> files) {
    }

    private AnkenScope scope(Viewer v, String epic) {
        return scopes.scope(v, epic);
    }

    /** The four configs, each as its JSON text. */
    @Requires(feature = Feature.TESTING, level = Level.READ)
    @GetMapping("/config")
    public Map<String, String> config() {
        return configs.shared();
    }

    @Open(Rule.ADMIN)
    @PutMapping("/config/{name}")
    public Map<String, String> saveConfig(@PathVariable String name, @RequestBody JsonNode body, Viewer viewer) {
        return configs.saveShared(name, body.toString(), viewer);
    }

    @Requires(feature = Feature.TESTING, level = Level.READ)
    @GetMapping("/{epic}/config")
    public AnkenConfig ankenConfig(@PathVariable String epic, Viewer viewer) {
        scope(viewer, epic);
        return configs.read(epic, viewer);
    }

    @Open(Rule.ADMIN)
    @PutMapping("/{epic}/config/{name}")
    public AnkenConfig saveAnkenConfig(@PathVariable String epic, @PathVariable String name, @RequestBody JsonNode body, Viewer viewer) {
        scope(viewer, epic);
        return configs.save(epic, name, body.toString(), viewer);
    }

    @Open(Rule.ADMIN)
    @DeleteMapping("/{epic}/config/{name}")
    public AnkenConfig resetAnkenConfig(@PathVariable String epic, @PathVariable String name, Viewer viewer) {
        scope(viewer, epic);
        return configs.save(epic, name, null, viewer);
    }

    /** Opens the folder dialog on the machine that runs Team Tracker. */
    @Requires(feature = Feature.TESTING, level = Level.WRITE)
    @PostMapping("/browse")
    public PathOut browse(@RequestBody PathIn body) {
        return new PathOut(testing.browse(body.path()));
    }

    @Requires(feature = Feature.TESTING, level = Level.READ)
    @GetMapping("/{epic}/source")
    public SourceView source(@PathVariable String epic, Viewer viewer) {
        return testing.source(scope(viewer, epic), epic);
    }

    @Requires(feature = Feature.TESTING, level = Level.WRITE)
    @PutMapping("/{epic}/scope")
    public SourceView setScope(@PathVariable String epic, @Valid @RequestBody ScopeIn body, Viewer viewer) {
        return testing.setManageScope(scope(viewer, epic), epic, body.manage());
    }

    @Requires(feature = Feature.TESTING, level = Level.WRITE)
    @PutMapping("/{epic}/source")
    public SourceView setFolder(@PathVariable String epic, @RequestBody PathIn body, Viewer viewer) {
        return testing.setFolder(scope(viewer, epic), epic, body.path());
    }

    @Requires(feature = Feature.TESTING, level = Level.WRITE)
    @PostMapping("/{epic}/runs/load")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public RunView startLoad(@PathVariable String epic, Viewer viewer) {
        scope(viewer, epic);
        return testing.startLoad(epic);
    }

    @Requires(feature = Feature.TESTING, level = Level.WRITE)
    @PostMapping("/{epic}/runs/tool-data")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public RunView startToolData(@PathVariable String epic, @Valid @RequestBody ToolDataIn body, Viewer viewer) {
        scope(viewer, epic);
        return testing.startToolData(epic, body.files(), body.operation(), Boolean.TRUE.equals(body.force()));
    }

    @Requires(feature = Feature.TESTING, level = Level.WRITE)
    @GetMapping("/{epic}/runs/current")
    @ApiResponse(responseCode = "200", useReturnTypeSchema = true)
    @ApiResponse(responseCode = "204", description = "No run yet", content = @Content)
    public ResponseEntity<RunView> current(@PathVariable String epic, Viewer viewer) {
        scope(viewer, epic);
        RunView run = testing.currentRun(epic);
        return run == null ? ResponseEntity.noContent().build() : ResponseEntity.ok(run);
    }

    @Requires(feature = Feature.TESTING, level = Level.WRITE)
    @PostMapping("/{epic}/load")
    public SourceView load(@PathVariable String epic, Viewer viewer) {
        return testing.load(scope(viewer, epic), epic);
    }

    @Requires(feature = Feature.TESTING, level = Level.WRITE)
    @PostMapping("/{epic}/tool-data")
    public List<FileProgress> toolData(@PathVariable String epic, @Valid @RequestBody ToolDataIn body, Viewer viewer) {
        return testing.toolData(scope(viewer, epic), epic, body.files(), body.operation(), Boolean.TRUE.equals(body.force()));
    }

    @Requires(feature = Feature.TESTING, level = Level.WRITE)
    @PostMapping("/{epic}/clear")
    public List<ClearResult> clear(@PathVariable String epic, @RequestBody ClearIn body, Viewer viewer) {
        return testing.clear(scope(viewer, epic), epic, orEmpty(body.files()), orEmpty(body.keep()), body.apply(),
                body.tokens() == null ? Map.of() : body.tokens());
    }

    @Requires(feature = Feature.TESTING, level = Level.WRITE)
    @PostMapping("/{epic}/upload")
    public SourceView upload(@PathVariable String epic, @RequestBody FilesIn body, Viewer viewer) {
        return testing.upload(scope(viewer, epic), epic, orEmpty(body.files()), viewer);
    }

    @Requires(feature = Feature.TESTING, level = Level.WRITE)
    @PostMapping("/{epic}/untrack")
    public SourceView untrack(@PathVariable String epic, @Valid @RequestBody TrackingIn body, Viewer viewer) {
        return testing.untrack(scope(viewer, epic), epic, body.name(), viewer);
    }

    @Requires(feature = Feature.TESTING, level = Level.WRITE)
    @PostMapping("/{epic}/track")
    public SourceView track(@PathVariable String epic, @Valid @RequestBody TrackingIn body, Viewer viewer) {
        return testing.track(scope(viewer, epic), epic, body.name());
    }

    @Requires(feature = Feature.TESTING, level = Level.READ)
    @GetMapping("/{epic}/files/{id}")
    public FileView file(@PathVariable String epic, @PathVariable long id, Viewer viewer) {
        return testing.file(scope(viewer, epic), epic, id);
    }

    @Requires(feature = Feature.TESTING, level = Level.WRITE)
    @DeleteMapping("/{epic}/files/{id}")
    public SourceView remove(@PathVariable String epic, @PathVariable long id, Viewer viewer) {
        return testing.remove(scope(viewer, epic), epic, id);
    }

    @Requires(feature = Feature.TESTING, level = Level.WRITE)
    @PostMapping("/{epic}/files/remove")
    public SourceView removeFiles(@PathVariable String epic, @Valid @RequestBody RemoveIn body, Viewer viewer) {
        return testing.remove(scope(viewer, epic), epic, body.files());
    }

    @Requires(feature = Feature.TESTING, level = Level.WRITE)
    @PutMapping("/{epic}/files/phase")
    public SourceView setPhase(@PathVariable String epic, @Valid @RequestBody PhaseIn body, Viewer viewer) {
        return testing.setPhase(scope(viewer, epic), epic, body.files(), body.phase());
    }

    @Requires(feature = Feature.TESTING, level = Level.WRITE)
    @PutMapping("/{epic}/files/task")
    public SourceView setTask(@PathVariable String epic, @Valid @RequestBody TaskIn body, Viewer viewer) {
        return testing.setTask(scope(viewer, epic), epic, body.files(), body.task());
    }

    @Requires(feature = Feature.TESTING, level = Level.WRITE)
    @PutMapping("/{epic}/files/{id}/function")
    public SourceView link(@PathVariable String epic, @PathVariable long id, @RequestBody LinkIn body, Viewer viewer) {
        return testing.link(scope(viewer, epic), epic, id, body.function());
    }

    /** Links each file to the one function of its Task that ends its name (spec 2026-12-18, rules 5–7). */
    @Requires(feature = Feature.TESTING, level = Level.WRITE)
    @PostMapping("/{epic}/auto-link")
    public AutoLinkView autoLink(@PathVariable String epic, @RequestBody AutoLinkIn body, Viewer viewer) {
        return testing.autoLink(scope(viewer, epic), epic, body.files() == null ? List.of() : body.files());
    }

    /** The tracked Jira Tasks and their Create functions. */
    @Requires(feature = Feature.TESTING, level = Level.READ)
    @GetMapping("/{epic}/tasks")
    public List<ExecuteTask> tasks(@PathVariable String epic, Viewer viewer) {
        return testing.tasks(scope(viewer, epic), epic);
    }

    @Requires(feature = Feature.TESTING, level = Level.READ)
    @GetMapping("/{epic}/functions")
    public List<FunctionOption> functions(@PathVariable String epic, Viewer viewer) {
        return testing.functions(scope(viewer, epic), epic);
    }

    @Requires(feature = Feature.TESTING, level = Level.READ)
    @GetMapping("/{epic}/summary")
    public SummaryView summary(@PathVariable String epic, @RequestParam(defaultValue = "false") boolean metadata, Viewer viewer) {
        return testing.summary(scope(viewer, epic), epic, metadata);
    }

    @Requires(feature = Feature.TESTING, level = Level.READ)
    @GetMapping("/{epic}/daily")
    public TestDailyView daily(@PathVariable String epic, Viewer viewer) {
        return testing.daily(scope(viewer, epic), epic);
    }

    /** @param file one linked file; none: every linked file; @param phase only the files of that phase */
    @Requires(feature = Feature.TESTING, level = Level.READ)
    @GetMapping("/{epic}/burndown")
    public TestBurndownView burndown(@PathVariable String epic, @RequestParam(required = false) @Nullable Long file,
                                     @RequestParam(required = false) @Nullable String phase, Viewer viewer) {
        return testing.burndown(scope(viewer, epic), epic, file, phase);
    }

    /** @param status the statuses wanted; none: every case */
    @Requires(feature = Feature.TESTING, level = Level.READ)
    @GetMapping("/{epic}/cases")
    public List<CaseRow> cases(@PathVariable String epic, @RequestParam(required = false) @Nullable List<String> status,
                               @RequestParam(required = false) @Nullable Long file, Viewer viewer) {
        return testing.cases(scope(viewer, epic), epic, orEmpty(status), file);
    }

    private static List<String> orEmpty(@Nullable List<String> l) {
        return l == null ? List.of() : l;
    }
}
