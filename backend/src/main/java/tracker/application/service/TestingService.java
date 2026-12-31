package tracker.application.service;

import java.io.IOException;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.InvalidPathException;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.attribute.BasicFileAttributes;
import java.nio.file.attribute.FileTime;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.Collectors;

import tracker.application.service.TestingRuns.Batch;
import tracker.application.service.TestingRuns.FileProgress;
import tracker.application.service.TestingRuns.Kind;
import tracker.application.service.TestingRuns.State;
import tracker.application.service.TestingRuns.RunView;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import tracker.application.AppError.Invalid;
import tracker.application.AppError.NotFound;
import tracker.application.TrackerContextLoader;
import tracker.application.ports.FolderDialog;
import tracker.application.ports.TestWorkbooks;
import tracker.application.ports.TestWorkbooks.ClearBlock;
import tracker.application.ports.TestWorkbooks.Operation;
import tracker.application.ports.TestWorkbooks.Read;
import tracker.application.ports.IssueRepository;
import tracker.application.ports.TestingRepository;
import tracker.application.settings.SettingsStore;
import tracker.domain.Issue;
import tracker.domain.IssueKind;
import tracker.domain.PhaseGroups;
import tracker.domain.PlanDays;
import tracker.domain.StepKind;
import tracker.domain.Text;
import tracker.domain.WorkCalendar;
import tracker.domain.WorkStructure;
import tracker.application.ports.TestingRepository.TestFile;
import tracker.application.service.DetailPlanService.DayHours;
import tracker.application.service.DetailPlanService.MatrixLine;
import tracker.application.service.TestingWorkspace.Loaded;
import tracker.application.service.TestingWorkspace.Preview;
import tracker.domain.AnkenScope;
import tracker.domain.RuleError;
import tracker.domain.Viewer;
import tracker.domain.testing.ResultStatuses.Status;
import tracker.domain.testing.TestFileNames;
import tracker.domain.testing.TestLinks;
import tracker.domain.testing.ScopeGroups.Group;
import tracker.domain.testing.TestCase;
import tracker.domain.testing.TestFigures;
import tracker.domain.testing.TestFigures.DailyRow;
import tracker.domain.testing.TestFigures.FileCounts;
import tracker.domain.testing.TestFigures.FileSheetRow;
import tracker.domain.testing.TestFigures.SummaryRow;
import tracker.domain.testing.TestPlan;
import tracker.domain.testing.TestPlan.Burndown;
import tracker.domain.testing.TestPlan.FunctionTests;
import tracker.domain.testing.TestingConfig;
import tracker.domain.testing.ToolIssue;
import tracker.domain.testing.ToolIssue.Code;

/**
 * Test case management (spec 2026-12-12): the anken's folder of Excel test case files is loaded into a preview (R3, R4),
 * uploaded to the database, linked one file per function (R13), and counted for Summary, Daily, Detail and the burndown,
 * whose plan line comes from the linked function's Create step (R14–R17).
 */
@Service
public class TestingService {
    private static final String CREATE = "create";

    private final TestingRepository repo;
    private final TestWorkbooks workbooks;
    private final TestingWorkspace workspace;
    private final FolderDialog dialog;
    private final DetailPlanService details;
    private final TrackerContextLoader context;
    private final Clock clock;
    private final TestingRuns runs;
    private final IssueRepository issues;
    private final SettingsStore settings;

    public TestingService(TestingRepository repo, TestWorkbooks workbooks, TestingWorkspace workspace, FolderDialog dialog,
                          DetailPlanService details, TrackerContextLoader context, Clock clock, TestingRuns runs, IssueRepository issues,
                          SettingsStore settings) {
        this.issues = issues;
        this.settings = settings;
        this.repo = repo;
        this.workbooks = workbooks;
        this.workspace = workspace;
        this.dialog = dialog;
        this.details = details;
        this.context = context;
        this.clock = clock;
        this.runs = runs;
    }

    /**
     * A file of the Tool screen.
     *
     * @param id      the uploaded file; null before its first upload
     * @param state   new (not uploaded), duplicate (another copy counts), changed (differs from the upload), same, missing (uploaded, not in the folder any
     *                more: R5), error (cannot be read), uploaded (on the server before Load), untracked (excluded from operations)
     * @param cases   In Scope cases (R16), of the loaded file or else of the upload
     * @param changed cases whose result, test date or PIC differ from the upload, rows added or gone included
     * @param taskKey the Jira Task the file is linked to, {@code task} its name; @param function the function of its sub-tasks
     * @param phase   the file's declared phase, from its Task when linked
     */
    public record FileRow(@Nullable Long id, String name, String state, boolean hasToolData, int blocks, int cases, int changed,
                          @Nullable String error, @Nullable String taskKey, @Nullable String task, @Nullable String function,
                          @Nullable String uploadedAt, @Nullable String uploadedBy, @Nullable String phase,
                          @Nullable Suggestion suggestion, List<String> sameName, @Nullable String countedFile) {
    }

    /**
     * The function of its Task that a file's name suggests, for a file with a Task and no function (spec 2026-12-13, rule 6;
     * kept by spec 2026-12-18, rules 12 and 15): a file with no Task is suggested nothing.
     */
    public record Suggestion(String taskKey, String task, String function) {
    }

    /**
     * A tracked Jira Task and its selectable Create functions.
     *
     * @param name      as the Detail plan names it (the Summary without its leading {@code [...]} groups)
     * @param phase     the declared phase of the matching template
     * @param functions the functions of its sub-tasks, by name
     */
    public record ExecuteTask(String key, String name, String summary, String phase, List<ExecuteFunction> functions) {
    }

    /** @param fileId the file linked to the function; null when none is */
    public record ExecuteFunction(String function, @Nullable Long fileId) {
    }

    /**
     * What Auto-detect did with a file (spec 2026-12-18, rules 5–7).
     *
     * @param function the function linked, or the one that matched but is linked to another file
     * @param outcome  linked; none (no function matches); several (more than one does); taken (the one that matches is
     *                 linked to another file); no_task (the file has no Task); already (it has a function)
     */
    public record AutoLink(long fileId, String file, @Nullable String function, String outcome) {
    }

    public record AutoLinkView(List<AutoLink> results, SourceView source) {
    }

    /** @param loadedAt when the folder was last loaded; null when it was not since the app started */
    public record SourceView(boolean manageScope, @Nullable String path, @Nullable String loadedAt, List<FileRow> files, List<String> phases,
                             @Nullable String unreadableFolder) {
    }

    public record ClearResult(String file, List<ClearBlock> blocks, int rows, @Nullable String error, @Nullable String token) {
    }

    /**
     * A function a file is linked to (spec 2026-12-18, rule 3).
     *
     * @param task                the Task it goes under, by name
     * @param phase               the Task's phase; null when it is in none
     * @param createPlanEstimateH the Plan Estimation of its Create step: the Detail plan's, else its Create sub-task's Original
     *                            Estimate (rule 10); 0 without one
     * @param fileId              the file linked to it
     * @param counts              that file's In Scope counts
     */
    public record FunctionOption(String taskKey, String task, String function, @Nullable String phase, double createPlanEstimateH, @Nullable Long fileId,
                                 @Nullable FileCounts counts) {
    }

    /** @param phase the file's effective phase, if any */
    public record FileInfo(long id, String epic, String name, @Nullable String task, @Nullable String function, @Nullable String phase,
                           String uploadedAt, String uploadedBy) {
    }

    /**
     * @param phases        the anken's declared phases that have a linked file, in their order (spec 2026-12-13, rule 12)
     * @param showTotalItem Summary shows the Total Item column (config Result statuses)
     */
    public record SummaryView(boolean manageScope, boolean showTotalItem, List<Status> statuses, List<Group> scopes, List<FileInfo> files,
                              List<SummaryRow> rows, List<String> phases, List<String> needsReason) {
    }

    public record FileView(FileInfo file, boolean manageScope, List<Status> statuses, List<Group> scopes,
                           List<String> needsReason, List<FileSheetRow> rows, List<CaseRow> cases) {
    }

    /** The cases a linked file plans for a day (R14, R19). */
    public record PlanCell(long fileId, String date, double cases) {
    }

    public record TestDailyView(List<DailyRow> rows, List<PlanCell> plan) {
    }

    /** @param linked the linked functions the chart is drawn for */
    public record TestBurndownView(Burndown chart, List<FunctionOption> linked) {
    }

    /**
     * @param status      the case's status by the config now
     * @param scopeGroup  its scope group
     * @param family      its device family
     * @param inScope     In Scope: a counted status in a scope group that is not excluded (Missing reason counts only these)
     * @param missingData a Test date, PIC, Ticket ID or Note the case's status needs is missing (2026-12-20)
     */
    public record CaseRow(long fileId, String sheet, String device, int row, String caseNo, String scope, String scopeGroup,
                          String family, String status, String result, @Nullable String testDate, String pic, String ticketId,
                          String note, boolean inScope, boolean missingData) {
    }

    // ---- Source: folder, Load, Upload ----

    public SourceView source(AnkenScope scope, String epic) {
        return source(epic, repo.files(epic), jira(epic));
    }

    /** Stores the phase of each file's tracked Task, so the file keeps it when the Task is no longer tracked. */
    private void rememberPhases(List<TestFile> files, Jira j) {
        for (TestFile f : files) {
            String phase = f.taskKey() == null ? null : j.phases().get(f.taskKey());
            if (phase != null && !phase.equals(f.phase())) repo.rememberPhase(f.id(), f.taskKey(), phase);
        }
    }

    private SourceView source(String epic, List<TestFile> files, Jira j) {
        rememberPhases(files, j);
        String path = repo.folder(epic);
        Preview p = preview(epic, path);
        TestingConfig c = config(epic);
        Map<String, TestFile> stored = new TreeMap<>(TestingWorkspace.NAME_ORDER);
        Map<Long, List<TestCase>> storedCases = repo.cases(epic);
        Set<String> untracked = repo.untracked(epic);
        TestingCopies copies = new TestingCopies(p, files, untracked);
        files.forEach(f -> stored.put(copies.primary(f.name()), f));
        Map<String, String> phases = j.phases();
        Set<List<String>> held = new HashSet<>();
        stored.values().forEach(f -> {
            if (f.taskKey() != null && f.functionName() != null) held.add(List.of(f.taskKey(), f.functionName()));
        });
        List<TestLinks.Candidate> free = new ArrayList<>();
        j.tasks().forEach(t -> j.functionsOf(t.key()).stream().filter(fn -> !held.contains(List.of(t.key(), fn)))
                .forEach(fn -> free.add(new TestLinks.Candidate(t.key(), PhaseGroups.taskName(t.summary()), fn, phases.get(t.key())))));
        Set<String> names = new java.util.TreeSet<>(TestingWorkspace.NAME_ORDER);
        names.addAll(stored.keySet());
        if (p != null) names.addAll(p.files().keySet());
        List<FileRow> rows = new ArrayList<>();
        for (String name : names) {
            TestFile f = stored.get(name);
            List<String> others = copies.others(name);
            String counted = others.isEmpty() ? null : copies.primary(name);
            Loaded l = p == null ? null : p.files().get(name);
            List<TestCase> up = f == null ? List.of() : storedCases.getOrDefault(f.id(), List.of());
            if (untracked.contains(name)) {
                // Left out of workbook actions; its last upload and link still count (2026-12-22).
                if (l != null || f != null) rows.add(f == null
                        ? new FileRow(null, name, "untracked", false, 0, 0, 0, null, null, null, null, null, null, null, null, others, counted)
                        : new FileRow(f.id(), name, "untracked", false, 0, TestFigures.functionCounts(up, c).total(), 0, null,
                                f.taskKey(), j.taskName(f), f.functionName(), f.uploadedAt(), f.uploadedBy(), j.phaseOf(f), null, others, counted));
                continue;
            }
            String state;
            int changed = 0;
            int cases;
            boolean tool;
            int blocks;
            if (l == null) {
                state = p == null ? "uploaded" : "missing";
                cases = TestFigures.functionCounts(up, c).total();
                tool = f != null && f.blocks() > 0;
                blocks = f == null ? 0 : f.blocks();
            } else if (l.error() != null) {
                state = "error";
                cases = 0;
                tool = l.read() != null && l.read().hasToolData();
                blocks = tool ? l.read().blocks().size() : 0;
            } else {
                Read r = l.read();
                changed = f == null ? 0 : changes(up, r.cases(), c.manageScope());
                if (counted != null && !name.equals(counted)) state = "duplicate";
                else if (f == null) state = "new";
                else state = changed > 0 || f.blocks() != r.blocks().size() ? "changed" : "same";
                cases = TestFigures.functionCounts(r.cases(), c).total();
                tool = r.hasToolData();
                blocks = r.blocks().size();
            }
            rows.add(new FileRow(f == null ? null : f.id(), name, state, tool, blocks, cases, changed, l == null ? null : l.error(),
                    f == null ? null : f.taskKey(), f == null ? null : j.taskName(f), f == null ? null : f.functionName(),
                    f == null ? null : f.uploadedAt(), f == null ? null : f.uploadedBy(), f == null ? null : j.phaseOf(f),
                    suggestion(name, f, free), others, counted));
        }
        return new SourceView(c.manageScope(), path, p == null ? null : p.loadedAt(), rows, j.phaseOrder(), p == null ? null : p.unreadableFolder());
    }

    private static @Nullable Suggestion suggestion(String name, @Nullable TestFile f, List<TestLinks.Candidate> free) {
        if (f == null || f.taskKey() == null || f.functionName() != null) return null;
        List<TestLinks.Candidate> mine = free.stream().filter(c -> c.taskKey().equals(f.taskKey())).toList();
        TestLinks.Candidate c = TestLinks.suggest(name, mine);
        return c == null ? null : new Suggestion(c.taskKey(), c.task(), c.function());
    }

    public SourceView setManageScope(AnkenScope scope, String epic, boolean manage) {
        return runs.exclusive(epic, () -> {
            if (repo.manageScope(epic) != manage) {
                repo.saveManageScope(epic, manage);
                workspace.drop(epic);
            }
            return source(scope, epic);
        });
    }

    /** The folder of the anken's test case files: an existing directory on this machine (R1, R6). */
    public SourceView setFolder(AnkenScope scope, String epic, String path) {
        return runs.exclusive(epic, () -> setFolderReserved(scope, epic, path));
    }

    private SourceView setFolderReserved(AnkenScope scope, String epic, String path) {
        Path dir = directory(path);
        String kept = dir.toString();
        if (!kept.equals(repo.folder(epic))) {
            workspace.drop(epic);
        }
        repo.saveFolder(epic, kept);
        return source(scope, epic);
    }

    public @Nullable String browse(@Nullable String initial) {
        return dialog.choose(initial);
    }

    /** Reads every .xlsx of the folder and its subfolders into the preview (R3, R4); a file that fails is reported alone. */
    public SourceView load(AnkenScope scope, String epic) {
        return runs.exclusive(epic, () -> {
            Batch batch = loadBatch(epic);
            for (String name : batch.names()) runs.workbook(() -> batch.process().apply(name));
            batch.finish().run();
            return source(scope, epic);
        });
    }

    public RunView startLoad(String epic) {
        return runs.start(epic, () -> loadBatch(epic));
    }

    public @Nullable RunView currentRun(String epic) {
        return runs.current(epic);
    }

    private Batch loadBatch(String epic) {
        String path = repo.folder(epic);
        if (path == null) throw new Invalid("Set the folder of the test case files first", "path");
        Path dir = directory(path);
        boolean manageScope = repo.manageScope(epic);
        Preview previous = workspace.get(epic);
        Map<String, Path> paths = new TreeMap<>(TestingWorkspace.NAME_ORDER);
        Map<String, FileTime> modified = new HashMap<>();
        String unreadable = list(dir, paths, modified);
        Map<String, Loaded> files = new ConcurrentHashMap<>();
        return new Batch(Kind.LOAD, List.copyOf(paths.keySet()), name -> {
            Loaded loaded = read(paths.get(name), manageScope);
            files.put(name, loaded);
            return loaded.error() == null ? FileProgress.state(name, State.DONE)
                    : FileProgress.failed(name, ToolIssue.failure(Code.FILE_ERROR, loaded.error()));
        }, () -> workspace.publish(epic, previous, new Preview(path, Instant.now(clock).toString(), files, modified, UUID.randomUUID(), unreadable)));
    }

    /** Stores the loaded files named, every loaded one with TOOL_DATA when none is named (R3), all or none; a file's link is kept. */
    @Transactional
    public SourceView upload(AnkenScope scope, String epic, List<String> files, Viewer by) {
        return runs.exclusive(epic, () -> uploadReserved(scope, epic, files, by));
    }

    private SourceView uploadReserved(AnkenScope scope, String epic, List<String> files, Viewer by) {
        Selection selection = select(epic, files);
        boolean named = files != null && !files.isEmpty();
        String at = Instant.now(clock).toString();
        Map<String, Read> chosen = new LinkedHashMap<>();
        TestingCopies copies = new TestingCopies(selection.preview(), repo.files(epic), repo.untracked(epic));
        for (String name : copies.uploads(selection.names())) {
            Loaded loaded = selection.preview().files().get(name);
            Read r = loaded.read();
            if (loaded.error() != null || r == null || !r.hasToolData()) {
                if (named) {
                    throw new Invalid(name + " has no results to upload: "
                            + (loaded.error() != null ? loaded.error() : "it has no TOOL_DATA sheet"), "files");
                }
                continue;
            }
            chosen.put(name, r);
        }
        chosen.forEach((name, r) -> repo.upload(epic, name, r.blocks().size(), r.cases(), by.name(), at));
        return source(scope, epic);
    }

    public SourceView untrack(AnkenScope scope, String epic, String name, Viewer by) {
        return runs.exclusive(epic, () -> {
            requireKnown(epic, name);
            repo.untrack(epic, name, by.name(), Instant.now(clock).toString());
            return source(scope, epic);
        });
    }

    public SourceView track(AnkenScope scope, String epic, String name) {
        return runs.exclusive(epic, () -> {
            requireKnown(epic, name);
            repo.track(epic, name);
            return source(scope, epic);
        });
    }

    private void requireKnown(String epic, String name) {
        Preview p = preview(epic, repo.folder(epic));
        if (p != null && p.files().containsKey(name)) return;
        if (repo.files(epic).stream().noneMatch(f -> f.name().equals(name))) {
            throw new Invalid(name + " is not a known file of the anken", "name");
        }
    }

    /** Removes an uploaded file, its cases and its link (R5). */
    public SourceView remove(AnkenScope scope, String epic, long fileId) {
        return remove(scope, epic, List.of(fileId));
    }

    /** Removes the uploaded files, their cases and their links; one file that cannot be removed refuses them all. */
    public SourceView remove(AnkenScope scope, String epic, List<Long> fileIds) {
        return runs.exclusive(epic, () -> {
            List<TestFile> targets = selectedFiles(repo.files(epic), fileIds);
            // A workbook can return between Load and Remove. Check all names once, without reading Excel.
            String path = repo.folder(epic);
            Map<String, Path> paths = new HashMap<>();
            if (path != null) {
                String unreadable = list(directory(path), paths, null);
                if (unreadable != null) throw new Invalid("Cannot remove files. Could not read " + unreadable, "path");
            }
            Set<String> present = paths.keySet().stream().map(TestFileNames::key).collect(Collectors.toSet());
            for (TestFile file : targets) {
                if (present.contains(TestFileNames.key(file.name()))) {
                    throw new Invalid(file.name() + " is still in the loaded folder", "files");
                }
            }
            repo.remove(targets.stream().map(TestFile::id).toList());
            return source(scope, epic);
        });
    }

    /** The tracked Tasks of the anken and their Create functions. */
    public List<ExecuteTask> tasks(AnkenScope scope, String epic) {
        Jira j = jira(epic);
        Map<List<String>, Long> linked = new HashMap<>();
        repo.files(epic).stream().filter(f -> f.taskKey() != null && f.functionName() != null)
                .forEach(f -> linked.put(List.of(f.taskKey(), f.functionName()), f.id()));
        return j.tasks().stream().map(t -> new ExecuteTask(t.key(), PhaseGroups.taskName(t.summary()), t.summary(), j.phases().get(t.key()),
                j.functionsOf(t.key()).stream().map(fn -> new ExecuteFunction(fn, linked.get(List.of(t.key(), fn)))).toList())).toList();
    }

    /** A change of phase clears both lower levels. Explicit removal also clears untracked historical links. */
    @Transactional
    public SourceView setPhase(AnkenScope scope, String epic, List<Long> fileIds, @Nullable String phase) {
        List<TestFile> files = repo.files(epic);
        List<TestFile> targets = selectedFiles(files, fileIds);
        Jira jira = jira(epic);
        if (phase != null && !jira.phaseOrder().contains(phase)) throw new Invalid("Choose a declared phase", "phase");
        Map<Long, TestFile> changed = new HashMap<>();
        for (TestFile f : targets) {
            if (phase != null && phase.equals(jira.phaseOf(f))) continue;
            repo.setPhase(f.id(), phase);
            changed.put(f.id(), f.withPhase(phase));
        }
        return updatedSource(epic, files, jira, changed);
    }

    @Transactional
    public SourceView setTask(AnkenScope scope, String epic, List<Long> fileIds, @Nullable String taskKey) {
        List<TestFile> files = repo.files(epic);
        List<TestFile> targets = selectedFiles(files, fileIds);
        Jira jira = jira(epic);
        String key = blank(taskKey) ? null : taskKey;
        String name = null;
        if (key != null) {
            String phase = jira.phases().get(key);
            if (phase == null) throw new Invalid("Choose a tracked Task of this anken", "task");
            if (targets.stream().anyMatch(f -> !phase.equals(jira.phaseOf(f)))) {
                throw new Invalid("Every selected file must belong to phase " + phase, "task");
            }
            name = PhaseGroups.taskName(jira.parents().get(key).summary());
        }
        Map<Long, TestFile> changed = new HashMap<>();
        for (TestFile f : targets) {
            if (Objects.equals(f.taskKey(), key)) continue;
            if (key == null) {
                String phase = jira.phaseOf(f);
                repo.setPhase(f.id(), phase);
                changed.put(f.id(), f.withPhase(phase));
            } else {
                String phase = jira.phases().get(key);
                repo.setTask(f.id(), phase, key, name);
                changed.put(f.id(), f.withPhase(phase).withLink(key, name, null));
            }
        }
        return updatedSource(epic, files, jira, changed);
    }

    private SourceView updatedSource(String epic, List<TestFile> files, Jira jira, Map<Long, TestFile> changed) {
        return source(epic, files.stream().map(f -> changed.getOrDefault(f.id(), f)).toList(), jira);
    }

    /** Links a file to a function of its Task (spec 2026-12-18, rules 3, 4); null unlinks it. */
    @Transactional
    public SourceView link(AnkenScope scope, String epic, long fileId, @Nullable String function) {
        TestFile file = fileOf(epic, fileId);
        if (blank(function)) {
            repo.link(fileId, null);
            return source(scope, epic);
        }
        if (file.taskKey() == null) throw new Invalid("Link the file to a Task first", "function");
        Jira jira = jira(epic);
        if (!jira.functionsOf(file.taskKey()).contains(function)) {
            throw new Invalid(function + " is not a function of " + jira.taskName(file), "function");
        }
        TestFile other = holder(epic, file, function);
        if (other != null) throw new Invalid(jira.taskName(file) + " › " + function + " is already linked to " + other.name(), "function");
        repo.link(fileId, function);
        return source(scope, epic);
    }

    /**
     * Links each file to the one function of its Task that ends its name (spec 2026-12-18, rules 5–7): the files named, or
     * every file with a Task and no function. Several matches or none: the file is left for the user.
     */
    @Transactional
    public AutoLinkView autoLink(AnkenScope scope, String epic, List<Long> fileIds) {
        List<TestFile> files = repo.files(epic);
        List<TestFile> targets = fileIds == null || fileIds.isEmpty()
                ? files.stream().filter(f -> f.taskKey() != null && f.functionName() == null).toList()
                : selectedFiles(files, fileIds);
        Set<List<String>> held = new HashSet<>();
        for (TestFile file : files) {
            if (file.taskKey() != null && file.functionName() != null) held.add(List.of(file.taskKey(), file.functionName()));
        }
        Jira j = jira(epic);
        Map<Long, TestFile> changed = new HashMap<>();
        List<AutoLink> out = new ArrayList<>();
        for (TestFile f : targets.stream().sorted(java.util.Comparator.comparing(TestFile::name, TestingWorkspace.NAME_ORDER)).toList()) {
            if (f.taskKey() == null) {
                out.add(new AutoLink(f.id(), f.name(), null, "no_task"));
                continue;
            }
            if (f.functionName() != null) {
                out.add(new AutoLink(f.id(), f.name(), f.functionName(), "already"));
                continue;
            }
            List<String> found = TestLinks.detect(f.name(), j.functionsOf(f.taskKey()));
            if (found.size() != 1) {
                out.add(new AutoLink(f.id(), f.name(), null, found.isEmpty() ? "none" : "several"));
                continue;
            }
            String fn = found.get(0);
            if (!held.add(List.of(f.taskKey(), fn))) {
                out.add(new AutoLink(f.id(), f.name(), fn, "taken"));
                continue;
            }
            repo.link(f.id(), fn);
            changed.put(f.id(), f.withLink(f.taskKey(), f.taskName(), fn));
            out.add(new AutoLink(f.id(), f.name(), fn, "linked"));
        }
        return new AutoLinkView(out, updatedSource(epic, files, j, changed));
    }

    /** The other file linked to the function of {@code file}'s Task; null when none is. */
    private @Nullable TestFile holder(String epic, TestFile file, String function) {
        return repo.files(epic).stream().filter(o -> o.id() != file.id() && Objects.equals(o.taskKey(), file.taskKey())
                && function.equals(o.functionName())).findFirst().orElse(null);
    }

    /** All parents name existing links; only tracked Tasks are selectable and plan a file's Create step (CLAUDE.md, tracked tickets). */
    private record Jira(Map<String, Issue> parents, List<Issue> tasks, Map<String, List<String>> functions,
                        Map<List<String>, Issue> creates, Map<String, String> phases, List<String> phaseOrder) {
        @Nullable String taskName(TestFile f) {
            Issue task = f.taskKey() == null ? null : parents.get(f.taskKey());
            return task == null ? f.taskName() : PhaseGroups.taskName(task.summary());
        }

        /** The phase of the file's tracked Task, else the phase it was linked to while still declared. */
        @Nullable String phaseOf(TestFile f) {
            String tracked = f.taskKey() == null ? null : phases.get(f.taskKey());
            if (tracked != null) return tracked;
            return f.phase() != null && phaseOrder.contains(f.phase()) ? f.phase() : null;
        }

        List<String> functionsOf(String taskKey) {
            return functions.getOrDefault(taskKey, List.of());
        }
    }

    private Jira jira(String epic) {
        List<Issue> all = issues.findByEpics(List.of(epic));
        Map<String, Issue> parents = new LinkedHashMap<>();
        all.stream().filter(i -> i.kind() == IssueKind.PARENT).forEach(i -> parents.put(i.key(), i));
        WorkStructure st = settings.load().structureOf(epic);
        Map<String, String> phases = new HashMap<>();
        parents.values().forEach(t -> {
            String phase = st.trackedPhase(t.summary());
            if (phase != null) phases.put(t.key(), phase);
        });
        List<Issue> tasks = parents.values().stream().filter(t -> phases.containsKey(t.key()))
                .sorted(java.util.Comparator.comparing((Issue t) -> PhaseGroups.taskName(t.summary()), TestingWorkspace.NAME_ORDER)).toList();
        Map<String, Set<String>> fns = new HashMap<>();
        Map<List<String>, Issue> creates = new HashMap<>();
        for (Issue i : all) {
            if (i.kind() != IssueKind.SUBTASK || !parents.containsKey(i.parentKey()) || blank(i.functionName())) continue;
            if (i.step() == StepKind.CREATE && phases.containsKey(i.parentKey())) {
                fns.computeIfAbsent(i.parentKey(), k -> new java.util.TreeSet<>(TestingWorkspace.NAME_ORDER)).add(i.functionName());
                creates.putIfAbsent(List.of(i.parentKey(), i.functionName()), i);
            }
        }
        Map<String, List<String>> functions = new HashMap<>();
        fns.forEach((k, v) -> functions.put(k, List.copyOf(v)));
        return new Jira(parents, tasks, functions, creates, phases, st.phases());
    }

    // ---- Tool: TOOL_DATA and Clear results ----

    public List<FileProgress> toolData(AnkenScope scope, String epic, List<String> files, Operation operation) {
        return toolData(scope, epic, files, operation, false);
    }

    public List<FileProgress> toolData(AnkenScope scope, String epic, List<String> files, Operation operation, boolean force) {
        return runs.exclusive(epic, () -> {
            Batch batch = toolBatch(epic, files, operation, force);
            return batch.names().stream().map(name -> runs.workbook(() -> batch.process().apply(name))).toList();
        });
    }

    public RunView startToolData(String epic, List<String> files, Operation operation) {
        return startToolData(epic, files, operation, false);
    }

    public RunView startToolData(String epic, List<String> files, Operation operation, boolean force) {
        return runs.start(epic, () -> toolBatch(epic, files, operation, force));
    }

    private Batch toolBatch(String epic, List<String> files, Operation operation, boolean force) {
        if (operation == null) throw new Invalid("Choose create, check or update", "operation");
        if (files == null || files.isEmpty()) throw new Invalid("Choose at least one file", "files");
        Selection selection = select(epic, files);
        Preview p = selection.preview();
        List<String> selected = selection.names().stream().distinct().toList();
        TestingConfig config = config(epic);
        return new Batch(Kind.valueOf(operation.name()), selected, name -> toolDataOne(epic, p, config, name, operation, force), () -> {});
    }

    private FileProgress toolDataOne(String epic, Preview p, TestingConfig config, String name, Operation operation, boolean force) {
        Path file = resolve(p, name);
        try {
            var report = workbooks.toolData(file, config.labels(), operation, config.manageScope(), force);
            if (!report.validFor(operation, force)) {
                boolean canUpdate = operation == Operation.CHECK && report.needsWrite(Operation.UPDATE, true);
                return new FileProgress(name, State.FAILED, report.issues(), canUpdate, false, report.sheets());
            }
            if (operation == Operation.CHECK && !report.differences().isEmpty()) {
                return new FileProgress(name, State.FAILED, report.differences(), true, false, report.sheets());
            }
            if (report.needsWrite(operation, force)) {
                Loaded loaded = read(file, config.manageScope());
                workspace.update(epic, p, name, loaded);
                if (loaded.error() != null) {
                    return FileProgress.failed(name, ToolIssue.failure(Code.REREAD_FAILED, loaded.error()));
                }
            }
            boolean alreadyCurrent = operation == Operation.UPDATE && report.differences().isEmpty();
            return new FileProgress(name, State.DONE, List.of(), false, alreadyCurrent);
        } catch (TestWorkbooks.Failed e) {
            return FileProgress.failed(name, ToolIssue.failure(Code.FILE_ERROR, e.getMessage()));
        }
    }

    /** Empties the result cells of the rows whose status is not kept; written only on {@code apply} (R7). */
    public List<ClearResult> clear(AnkenScope scope, String epic, List<String> files, List<String> keep, boolean apply,
                                   Map<String, String> tokens) {
        return runs.exclusive(epic, () -> clearReserved(epic, files, keep, apply, tokens));
    }

    private List<ClearResult> clearReserved(String epic, List<String> files, List<String> keep, boolean apply,
                                           Map<String, String> tokens) {
        Selection selection = select(epic, files);
        Preview p = selection.preview();
        TestingConfig c = config(epic);
        Set<String> kept = new LinkedHashSet<>(keep == null ? List.of() : keep);
        for (String k : kept) {
            if (!apply && !c.statuses().known(k)) throw new Invalid("Unknown status " + k, "keep");
        }
        List<ClearResult> out = new ArrayList<>();
        for (String name : selection.names()) {
            Path file = resolve(p, name);
            Loaded loaded = p.files().get(name);
            if (loaded.error() != null || loaded.read() == null || !loaded.read().hasToolData()) {
                out.add(new ClearResult(name, List.of(), 0, loaded.error() != null ? loaded.error() : "No TOOL_DATA sheet", null));
                continue;
            }
            out.add(runs.workbook(() -> clearOne(epic, p, name, file, c, kept, apply, tokens.get(name))));
        }
        return out;
    }

    private ClearResult clearOne(String epic, Preview p, String name, Path file, TestingConfig config, Set<String> kept, boolean apply,
                                 @Nullable String token) {
        try {
            if (apply && blank(token)) throw new TestWorkbooks.Failed(name + ": Preview Clear results again before applying.");
            TestWorkbooks.ClearPlan plan = apply
                    ? workbooks.applyClear(file, config, kept, token)
                    : workbooks.planClear(file, config, kept);
            String error = null;
            if (apply && plan.rows() > 0) {
                Loaded loaded = read(file, config.manageScope());
                workspace.update(epic, p, name, loaded);
                if (loaded.error() != null) error = "Results cleared but reread failed: " + loaded.error();
            }
            return new ClearResult(name, plan.blocks(), plan.rows(), error, apply ? null : plan.token());
        } catch (TestWorkbooks.Failed e) {
            return new ClearResult(name, List.of(), 0, e.getMessage(), null);
        }
    }

    // ---- Figures ----

    /** The functions files are linked to, with their Create Plan Estimation and the file's counts (spec 2026-12-18, rule 10). */
    public List<FunctionOption> functions(AnkenScope scope, String epic) {
        List<TestFile> linked = linkedFiles(epic);
        if (linked.isEmpty()) return List.of();
        Jira j = jira(epic);
        TestingConfig c = config(epic);
        Map<Long, List<TestCase>> cases = linkedCases(epic, linked);
        Map<List<String>, List<MatrixLine>> lines = functionLines(details.readLines(scope, epic).lines(), j);
        return linked.stream().map(f -> {
            var fn = createLines(lines, f);
            Issue create = j.creates().get(List.of(f.taskKey(), f.functionName()));
            double estimate = !fn.isEmpty() ? createEstimate(fn) : create == null ? 0 : create.estimateH();
            return new FunctionOption(f.taskKey(), j.taskName(f), f.functionName(), j.phaseOf(f), estimate, f.id(),
                    TestFigures.functionCounts(cases.getOrDefault(f.id(), List.of()), c));
        }).toList();
    }

    private Map<Long, List<TestCase>> linkedCases(String epic, List<TestFile> files) {
        return repo.casesForFiles(epic, files.stream().map(TestFile::id).toList());
    }

    /** The files linked to a function of a Task. */
    private List<TestFile> linkedFiles(String epic) {
        return repo.files(epic).stream().filter(f -> f.taskKey() != null && f.functionName() != null).toList();
    }

    /** @param hours the Create hours planned per day */
    private record CreatePlan(double estimateH, Map<String, Double> hours) {
    }

    /**
     * The Create step of a linked file's function (spec 2026-12-18, rule 10): its Detail plan Create lines when the function has
     * any, else its Create sub-task in Jira: its Original Estimate, spread over its planned dates as any sub-task's.
     */
    private static CreatePlan createPlan(TestFile f, Map<List<String>, List<MatrixLine>> lines, Jira j, WorkCalendar cal) {
        List<MatrixLine> fn = createLines(lines, f);
        if (!fn.isEmpty()) {
            Map<String, Double> hours = new TreeMap<>();
            fn.stream().flatMap(l -> l.cells().stream())
                    .forEach((DayHours d) -> hours.merge(d.day(), d.hours(), Double::sum));
            return new CreatePlan(createEstimate(fn), hours);
        }
        Issue create = j.creates().get(List.of(f.taskKey(), f.functionName()));
        if (create == null) return new CreatePlan(0, Map.of());
        return new CreatePlan(create.estimateH(), PlanDays.of(create, Text.orElse(create.assigneeId(), ""), null, cal));
    }

    public FileView file(AnkenScope scope, String epic, long id) {
        TestFile f = fileOf(epic, id);
        TestingConfig c = config(epic);
        List<TestCase> cases = repo.cases(epic, id);
        String today = context.today();
        return new FileView(fileInfo(f, jira(epic)), c.manageScope(), c.statuses().statuses(), c.scopes().groups(),
                c.statuses().needsReason(), TestFigures.fileRows(cases, c),
                cases.stream().map(tc -> caseRow(id, tc, c, c.statuses().classify(tc.result(), tc.pic()), today)).toList());
    }

    public SummaryView summary(AnkenScope scope, String epic) {
        return summary(scope, epic, false);
    }

    public SummaryView summary(AnkenScope scope, String epic, boolean metadata) {
        return summary(List.of(epic), metadata, metadata);
    }

    SummaryView groupSummary(List<String> epics, boolean metadata) {
        return summary(epics, metadata, false);
    }

    private SummaryView summary(List<String> epics, boolean metadata, boolean includeUnphased) {
        var storedConfig = repo.configs();
        List<FileInfo> files = new ArrayList<>();
        List<SummaryRow> rows = new ArrayList<>();
        Set<String> declared = new LinkedHashSet<>();
        Set<String> used = new HashSet<>();
        Map<Boolean, TestingConfig> modes = new HashMap<>();
        for (String epic : epics) {
            TestingConfig c = modes.computeIfAbsent(repo.manageScope(epic), mode -> TestingConfig.of(storedConfig, mode));
            Jira j = jira(epic);
            declared.addAll(j.phaseOrder());
            List<TestFile> stored = repo.files(epic);
            rememberPhases(stored, j);
            List<Long> ids = new ArrayList<>();
            for (TestFile f : stored) {
                FileInfo info = fileInfo(f, j);
                if (info.phase() != null) used.add(info.phase());
                else if (!includeUnphased) continue;
                files.add(info);
                ids.add(info.id());
            }
            if (!metadata) rows.addAll(TestFigures.summary(repo.casesForFiles(epic, ids), c));
        }
        boolean managed = modes.containsKey(true);
        TestingConfig config = modes.get(managed);
        Map<String, Group> groups = new LinkedHashMap<>();
        config.scopes().groups().forEach(g -> groups.put(g.key(), g));
        if (modes.size() > 1) modes.get(false).scopes().groups().forEach(g -> groups.putIfAbsent(g.key(), g));
        return new SummaryView(managed, config.statuses().showTotalItem(), config.statuses().statuses(), List.copyOf(groups.values()),
                files, rows, declared.stream().filter(used::contains).toList(), config.statuses().needsReason());
    }

    /** The cases of the files with a Phase: "every phase" on Summary, Daily and Detail counts the same files. */
    private Map<Long, List<TestCase>> phasedCases(String epic, Jira j) {
        List<Long> ids = repo.files(epic).stream().filter(f -> j.phaseOf(f) != null).map(TestFile::id).toList();
        return ids.isEmpty() ? Map.of() : repo.casesForFiles(epic, ids);
    }

    /** Executed cases per file, device, day and PIC, with each linked file's plan of the day (R19). */
    public TestDailyView daily(AnkenScope scope, String epic) {
        TestingConfig c = config(epic);
        Jira jira = jira(epic);
        Map<Long, List<TestCase>> cases = phasedCases(epic, jira);
        List<PlanCell> plan = new ArrayList<>();
        for (FunctionTests f : functionTests(scope, epic, c, cases, jira, (j, f) -> j.phaseOf(f) != null).tests()) {
            f.planPerDay().forEach((d, n) -> plan.add(new PlanCell(f.fileId(), d, n)));
        }
        return new TestDailyView(TestFigures.daily(cases, c, context.today()), plan);
    }

    /** The burndown in cases of every linked file, of one, or of one phase's (R14–R17; spec 2026-12-13, rule 11). */
    public TestBurndownView burndown(AnkenScope scope, String epic, @Nullable Long fileId, @Nullable String phase) {
        return burndown(List.of(burndownData(scope, epic, fileId, phase)));
    }

    TestDailyView groupDaily(List<String> epics) {
        List<DailyRow> rows = new ArrayList<>();
        List<PlanCell> plan = new ArrayList<>();
        for (String epic : epics) {
            var view = daily(new AnkenScope(Set.of(epic)), epic);
            rows.addAll(view.rows());
            plan.addAll(view.plan());
        }
        return new TestDailyView(rows, plan);
    }

    TestBurndownView groupBurndown(List<String> epics, @Nullable Long file, @Nullable String phase) {
        return burndown(epics.stream().map(e -> burndownData(new AnkenScope(Set.of(e)), e, file, phase)).toList());
    }

    private LinkedFigures burndownData(AnkenScope scope, String epic, @Nullable Long fileId, @Nullable String phase) {
        return functionTests(scope, epic, config(epic), null, null, (j, f) -> (fileId == null || f.id() == fileId)
                && j.phaseOf(f) != null && (blank(phase) || phase.equals(j.phaseOf(f))));
    }

    private TestBurndownView burndown(List<LinkedFigures> members) {
        // Only a nonempty selection loaded the shared working-day calendar.
        var visible = members.stream().filter(m -> !m.tests().isEmpty()).map(LinkedFigures::visible).findFirst().orElse(d -> true);
        var tests = members.stream().flatMap(m -> m.tests().stream()).toList();
        var linked = members.stream().flatMap(m -> m.options().stream()).toList();
        return new TestBurndownView(TestPlan.burndown(tests, context.today(), visible), linked);
    }

    /** The cases whose status is one of {@code statuses} (all when none is given), classified by the config now. */
    public List<CaseRow> cases(AnkenScope scope, String epic, List<String> statuses) {
        return cases(scope, epic, statuses, null);
    }

    public List<CaseRow> cases(AnkenScope scope, String epic, List<String> statuses, @Nullable Long file) {
        return cases(epic, statuses, file, false);
    }

    List<CaseRow> groupCases(List<String> epics, List<String> statuses, @Nullable Long file) {
        return epics.stream().flatMap(e -> cases(e, statuses, file, true).stream()).toList();
    }

    private List<CaseRow> cases(String epic, List<String> statuses, @Nullable Long file, boolean phasedOnly) {
        if (phasedOnly && file != null) {
            Jira j = jira(epic);
            if (repo.files(epic).stream().noneMatch(f -> f.id() == file && j.phaseOf(f) != null)) return List.of();
        }
        TestingConfig c = config(epic);
        Set<String> wanted = statuses == null ? Set.of() : new HashSet<>(statuses);
        List<CaseRow> out = new ArrayList<>();
        Map<Long, List<TestCase>> cases = file == null ? phasedCases(epic, jira(epic)) : Map.of(file, repo.cases(epic, file));
        String today = context.today();
        cases.forEach((id, list) -> {
            for (TestCase tc : list) {
                String status = c.statuses().classify(tc.result(), tc.pic());
                if (!wanted.isEmpty() && !wanted.contains(status)) continue;
                out.add(caseRow(id, tc, c, status, today));
            }
        });
        return out;
    }

    /** @param today for Missing data: a Test date after it is missing */
    private static CaseRow caseRow(long id, TestCase tc, TestingConfig c, String status, String today) {
        return new CaseRow(id, tc.sheet(), tc.device(), tc.row(), tc.caseNo(), c.manageScope() ? tc.scope() : "",
                c.scopes().groupOf(tc.scope()), c.devices().familyOf(tc.device()), status, tc.result(), tc.testDate(),
                tc.pic(), tc.ticketId(), tc.note(), c.inScope(status, tc.scope()), TestFigures.missingData(tc, status, c.statuses(), today));
    }

    // ---- Config (R8, R9) ----

    /** The four configs by name: the saved one, else the shipped default. */
    public Map<String, String> config() {
        Map<String, String> stored = repo.configs();
        Map<String, String> out = new LinkedHashMap<>();
        for (String name : TestingConfig.NAMES) {
            out.put(name, stored.getOrDefault(name, TestingConfig.defaultJson(name)));
        }
        return out;
    }

    /** Saves a config after checking it as {@code test-management} did; an invalid one is refused with the reason. */
    public Map<String, String> saveConfig(String name, String json, Viewer by) {
        if (!TestingConfig.NAMES.contains(name)) {
            throw new NotFound("No testing config " + name, "name");
        }
        try {
            TestingConfig.validate(name, json);
        } catch (RuleError e) {
            throw new Invalid(e.getMessage(), "json");
        }
        repo.saveConfig(name, json, by.name(), Instant.now(clock).toString());
        return config();
    }

    // ---- helpers ----

    private TestingConfig config(String epic) {
        return TestingConfig.of(repo.configs(), repo.manageScope(epic));
    }

    private @Nullable Preview preview(String epic, @Nullable String path) {
        Preview p = workspace.get(epic);
        return p != null && Objects.equals(p.path(), path) ? p : null;
    }

    private record Selection(Preview preview, List<String> names) {}

    /** Validate the entire request before any workbook is processed. Empty means every tracked file. */
    private Selection select(String epic, List<String> files) {
        Preview p = preview(epic, repo.folder(epic));
        Set<String> untracked = repo.untracked(epic);
        if (files != null) {
            for (String n : files) {
                if (n == null) throw new Invalid("Choose a file name", "files");
                if (untracked.contains(n)) throw new Invalid(n + " is not tracked", "files");
            }
        }
        if (p == null) {
            throw new Invalid("Load the folder first", "files");
        }
        if (files == null || files.isEmpty()) {
            return new Selection(p, p.files().keySet().stream().filter(n -> !untracked.contains(n)).toList());
        }
        for (String n : files) {
            if (!p.files().containsKey(n)) {
                throw new Invalid(n + " is not in the folder loaded", "files");
            }
        }
        return new Selection(p, files);
    }

    /** The path of a file of the preview, which must be inside the folder (Review Focus 4). */
    private static Path resolve(Preview p, String name) {
        Path dir = Path.of(p.path()).toAbsolutePath().normalize();
        Path file;
        try {
            file = dir.resolve(name).normalize();
        } catch (InvalidPathException e) {
            throw new Invalid(name + " is not in the folder loaded", "files");
        }
        if (!file.startsWith(dir) || file.equals(dir)) {
            throw new Invalid(name + " is not in the folder loaded", "files");
        }
        return file;
    }

    private static Path directory(String path) {
        if (path == null || path.isBlank()) {
            throw new Invalid("Type the folder path", "path");
        }
        Path dir;
        try {
            dir = Path.of(path.strip()).toAbsolutePath().normalize();
        } catch (InvalidPathException e) {
            throw new Invalid("Not a folder path: " + path, "path");
        }
        if (!Files.isDirectory(dir)) {
            throw new Invalid("No folder at " + dir, "path");
        }
        return dir;
    }

    /** The .xlsx files of the folder and its subfolders, as {@code test-management} found them: lock files (~$) and hidden ones left out. */
    private static @Nullable String list(Path dir, Map<String, Path> paths, @Nullable Map<String, FileTime> modified) {
        var visitor = new SimpleFileVisitor<Path>() {
            @Nullable String unreadable;

            @Override
            public FileVisitResult preVisitDirectory(Path folder, BasicFileAttributes attrs) throws IOException {
                if (!folder.equals(dir) && (folder.getFileName().toString().startsWith(".") || Files.isHidden(folder))) {
                    return FileVisitResult.SKIP_SUBTREE;
                }
                return FileVisitResult.CONTINUE;
            }

            @Override
            public FileVisitResult visitFile(Path f, BasicFileAttributes attrs) throws IOException {
                String n = f.getFileName().toString();
                if (attrs.isRegularFile() && n.toLowerCase(java.util.Locale.ROOT).endsWith(".xlsx")
                        && !n.startsWith("~$") && !n.startsWith(".") && !Files.isHidden(f)) {
                    String name = nameOf(dir, f);
                    paths.put(name, f);
                    if (modified != null) modified.put(name, attrs.lastModifiedTime());
                }
                return FileVisitResult.CONTINUE;
            }

            @Override
            public FileVisitResult visitFileFailed(Path f, IOException e) throws IOException {
                if (f.equals(dir)) throw e;
                String name = f.getFileName().toString();
                if (name.startsWith(".") || Files.isHidden(f)) return FileVisitResult.CONTINUE;
                // A failed workbook read does not establish absence. An unknown path may hide a whole subtree.
                if (Files.isRegularFile(f, java.nio.file.LinkOption.NOFOLLOW_LINKS)) {
                    if (!name.startsWith("~$") && name.toLowerCase(java.util.Locale.ROOT).endsWith(".xlsx")) {
                        paths.put(nameOf(dir, f), f);
                    }
                    return FileVisitResult.CONTINUE;
                }
                if (unreadable == null) unreadable = f.toString();
                return FileVisitResult.CONTINUE;
            }

            @Override
            public FileVisitResult postVisitDirectory(Path folder, IOException e) throws IOException {
                return e == null ? FileVisitResult.CONTINUE : visitFileFailed(folder, e);
            }
        };
        try {
            Files.walkFileTree(dir, visitor);
            return visitor.unreadable;
        } catch (IOException e) {
            throw new Invalid("Cannot read " + dir + ": " + e.getMessage(), "path");
        }
    }

    private static String nameOf(Path dir, Path file) {
        return dir.relativize(file).toString().replace('\\', '/');
    }

    private Loaded read(Path file, boolean manageScope) {
        try {
            Read result = workbooks.read(file, manageScope);
            if (result.error() != null) return new Loaded(result, result.error());
            if (manageScope && result.blocks().stream().anyMatch(block -> block.scopeCol().isEmpty())) {
                // Keep the file checkable, but never upload a partial set of cases.
                return new Loaded(result, "Missing Scope mapping. Run Check TOOL_DATA, then Update.");
            }
            if (result.hasToolData() && (result.blocks().isEmpty() || result.cases().isEmpty())) {
                String reason = result.blocks().isEmpty() ? "TOOL_DATA has no blocks" : "No test case rows found";
                return new Loaded(result, reason + ". Run Check TOOL_DATA, then Update.");
            }
            return new Loaded(result, null);
        } catch (TestWorkbooks.Failed e) {
            return new Loaded(null, e.getMessage());
        }
    }

    private static List<TestFile> selectedFiles(List<TestFile> files, List<Long> ids) {
        if (ids == null || ids.isEmpty()) throw new Invalid("Choose at least one file", "files");
        Map<Long, TestFile> byId = new HashMap<>();
        files.forEach(f -> byId.put(f.id(), f));
        return ids.stream().distinct().map(id -> {
            TestFile file = byId.get(id);
            if (file == null) throw new NotFound("Test case file " + id + " is not in the anken", "id");
            return file;
        }).toList();
    }

    private TestFile fileOf(String epic, long fileId) {
        return repo.files(epic).stream().filter(f -> f.id() == fileId).findFirst()
                .orElseThrow(() -> new NotFound("Test case file " + fileId + " is not in the anken", "id"));
    }

    private static FileInfo fileInfo(TestFile f, Jira jira) {
        return new FileInfo(f.id(), f.epic(), f.name(), jira.taskName(f), f.functionName(), jira.phaseOf(f), f.uploadedAt(), f.uploadedBy());
    }

    /** Cases with any cell different between the upload and the file (result, date, PIC, scope, ticket, note…), rows added or gone included. */
    private static int changes(List<TestCase> before, List<TestCase> now, boolean manageScope) {
        Map<List<Object>, TestCase> was = new HashMap<>();
        before.forEach(c -> was.put(List.of(c.sheet(), c.device(), c.row()), c));
        int n = 0;
        for (TestCase c : now) {
            TestCase old = was.remove(List.of(c.sheet(), c.device(), c.row()));
            if (!c.equals(old) && (manageScope || old == null || !c.withoutScope().equals(old.withoutScope()))) {
                n++;
            }
        }
        return n + was.size();
    }

    /** Resolve both local and Jira lines by their actual parent, even when Task names coincide. */
    private static Map<List<String>, List<MatrixLine>> functionLines(List<MatrixLine> lines, Jira jira) {
        Map<List<String>, List<MatrixLine>> out = new LinkedHashMap<>();
        for (MatrixLine l : lines) {
            if (l.step() == null || l.removed() || blank(l.function())) continue;
            String key = l.taskKey();
            // only a tracked Task plans a file's Create step (CLAUDE.md, tracked tickets)
            if (key != null && jira.phases().containsKey(key)) out.computeIfAbsent(List.of(key, l.function()), k -> new ArrayList<>()).add(l);
        }
        return out;
    }

    /** The Detail plan's Create lines of the file's function. */
    static List<MatrixLine> createLines(Map<List<String>, List<MatrixLine>> lines, TestFile f) {
        return lines.getOrDefault(List.of(f.taskKey(), f.functionName()), List.of()).stream().filter(l -> CREATE.equals(l.step())).toList();
    }

    private static double createEstimate(List<MatrixLine> lines) {
        return lines.stream().filter(l -> CREATE.equals(l.step())).mapToDouble(MatrixLine::planEstimateH).sum();
    }

    private record LinkedFigures(List<FunctionTests> tests, List<FunctionOption> options, java.util.function.Predicate<String> visible) {}

    /** Daily already has all cases. Burndown needs only the selected linked files. */
    private LinkedFigures functionTests(AnkenScope scope, String epic, TestingConfig c, @Nullable Map<Long, List<TestCase>> all,
                                        @Nullable Jira known, java.util.function.BiPredicate<Jira, TestFile> include) {
        List<TestFile> candidates = linkedFiles(epic);
        if (candidates.isEmpty()) return new LinkedFigures(List.of(), List.of(), d -> true);
        Jira j = known != null ? known : jira(epic);
        List<TestFile> linked = candidates.stream().filter(f -> include.test(j, f)).toList();
        if (linked.isEmpty()) return new LinkedFigures(List.of(), List.of(), d -> true);
        var read = details.readLines(scope, epic);
        WorkCalendar cal = read.calendar();
        var cases = all == null ? linkedCases(epic, linked) : all;
        Map<List<String>, List<MatrixLine>> lines = functionLines(read.lines(), j);
        List<FunctionTests> out = new ArrayList<>();
        List<FunctionOption> options = new ArrayList<>();
        for (TestFile f : linked) {
            CreatePlan plan = createPlan(f, lines, j, cal);
            int total = 0;
            int done = 0;
            Map<String, Integer> issues = new HashMap<>();
            Map<String, Integer> worked = new TreeMap<>();
            for (TestCase tc : cases.getOrDefault(f.id(), List.of())) {
                String key = c.statuses().classify(tc.result(), tc.pic());
                if (!c.inScope(key, tc.scope())) continue;
                total++;
                if (c.statuses().openIssue(key)) issues.merge(key, 1, Integer::sum);
                if (!c.statuses().worked(key)) continue;
                done++;
                if (tc.testDate() != null) worked.merge(tc.testDate(), 1, Integer::sum);
            }
            out.add(new FunctionTests(j.taskName(f), f.functionName(), f.id(), total, TestPlan.casesPerDay(total, plan.estimateH(), plan.hours()),
                    worked));
            options.add(new FunctionOption(f.taskKey(), j.taskName(f), f.functionName(), j.phaseOf(f), plan.estimateH(), f.id(),
                    new FileCounts(total, done, TestFigures.ordered(issues, c.statuses()))));
        }
        return new LinkedFigures(out, options, cal::visible);
    }

    private static boolean blank(@Nullable String s) {
        return s == null || s.isBlank();
    }
}
