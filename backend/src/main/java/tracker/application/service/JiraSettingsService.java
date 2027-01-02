package tracker.application.service;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Pattern;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Service;

import tracker.application.AppError.Conflict;
import tracker.application.AppError.Invalid;
import tracker.application.AppError.NotFound;
import tracker.application.IssueClassification;
import tracker.application.JiraValues;
import tracker.application.SyncCoordinator;
import tracker.application.SyncService;
import tracker.application.dto.IssueSnapshot;
import tracker.application.dto.JiraField;
import tracker.application.ports.AnkenRepository;
import tracker.application.ports.IssueRepository;
import tracker.application.ports.OnboardingRepository;
import tracker.application.ports.JiraError;
import tracker.application.dto.EpicSnapshot;
import tracker.application.ports.JiraReader;
import tracker.application.ports.JiraReaderFactory;
import tracker.application.ports.SecretBox;
import tracker.application.ports.SyncRunRepository.SyncRun;
import tracker.application.ports.SyncRunRepository;
import tracker.application.settings.SettingsStore;
import tracker.application.settings.TrackerSettings;
import tracker.domain.Onboarding;
import tracker.domain.Anken;
import tracker.domain.Issue;
import tracker.domain.IssueKind;
import tracker.domain.Naming;
import tracker.domain.RuleError;
import tracker.domain.Status;
import tracker.domain.Role;
import tracker.domain.StepKind;
import tracker.domain.StepWeights;
import tracker.domain.StructureImport;
import tracker.domain.StructureImport.StructureImportRow;
import tracker.domain.TaskNames;
import tracker.domain.TaskTemplate;
import tracker.domain.Text;
import tracker.domain.WorkStructure;

/**
 * Settings that decide what is read from Jira: the connection and tracked epics, the field and status mappings, and the
 * Summary naming rule. Stored summaries are reclassified locally. Mapping changes require a Jira import.
 */
@Service
public class JiraSettingsService {
    public static final List<String> INTERVALS = List.of("5", "15", "60", "manual");
    private static final Pattern EPIC_KEY = Pattern.compile("[A-Z][A-Z0-9_]*-\\d+");

    private final OnboardingRepository onboarding;
    private final SettingsStore settings;
    private final AnkenRepository anken;
    private final IssueRepository issues;
    private final SyncRunRepository runs;
    private final JiraReader reader;
    private final JiraReaderFactory readers;
    private final SecretBox secrets;
    private final SyncService sync;
    private final SyncCoordinator coordinator;

    public JiraSettingsService(SettingsStore settings, AnkenRepository anken, IssueRepository issues, SyncRunRepository runs,
                               JiraReader reader, JiraReaderFactory readers, SecretBox secrets, SyncService sync, OnboardingRepository onboarding,
                               SyncCoordinator coordinator) {
        this.onboarding = onboarding;
        this.settings = settings;
        this.anken = anken;
        this.issues = issues;
        this.runs = runs;
        this.reader = reader;
        this.readers = readers;
        this.secrets = secrets;
        this.sync = sync;
        this.coordinator = coordinator;
    }

    // --- Jira connection & epics ------------------------------------------------------------------------------------

    /**
     * @param ankenPrefix the anken's {anken_prefix} ({@link #ankenPrefixOf}); null when none is set
     * @param on          false: turned off, so neither synced nor shown on any other screen; its data is kept
     */
    public record EpicView(String key, String title, String project, @Nullable String ankenPrefix, boolean on) {
    }

    /** The anken prefix of an epic: the one set in Settings › Jira, else the one entered at Onboarding; null when neither. */
    public static @Nullable String ankenPrefixOf(TrackerSettings s, OnboardingRepository onboarding, String epic) {
        TrackerSettings.AnkenSettings a = s.anken.get(epic);
        if (a != null && Text.hasText(a.ankenPrefix)) {
            return a.ankenPrefix;
        }
        return onboarding.find(epic).map(Onboarding::ankenPrefix).filter(Text::hasText).orElse(null);
    }

    /** Whether the epic is listed but turned off ({@link #setEpicOn}). */
    boolean off(String epic) {
        return settings.load().jira.off(epic);
    }

    /** Sets the anken prefix of a tracked epic; blank clears it (back to the one entered at Onboarding). */
    public JiraSettingsView setAnkenPrefix(String epic, @Nullable String prefix) {
        if (!settings.load().jira.listed().contains(epic)) {
            throw new NotFound(epic + " is not tracked", "key");
        }
        keepAnkenPrefix(epic, prefix);
        return jiraSettings();
    }

    /** Keeps {@code prefix} as a tracked epic's anken prefix (Onboarding keeps it here too); blank clears it. Untracked: nothing. */
    void keepAnkenPrefix(String epic, @Nullable String prefix) {
        if (!settings.load().jira.listed().contains(epic)) {
            return;
        }
        String p = prefix == null ? "" : prefix.strip();
        if (p.length() > 50) {
            throw new Invalid("Keep the anken prefix to 50 characters", "anken_prefix");
        }
        settings.update(s -> s.anken.computeIfAbsent(epic, e -> TrackerSettings.AnkenSettings.copyOf(s.structure, s.nameRules))
                .ankenPrefix = p.isEmpty() ? null : p);
    }

    /** @param status result of the last connection test: ok | fail | null */
    public record JiraSettingsView(String url, String email, String tokenMasked, String interval, @Nullable String status,
                                   List<EpicView> epics, @Nullable Instant lastFullSync) {
    }

    private String token(TrackerSettings s) {
        return Text.hasText(s.jira.tokenEncrypted) ? secrets.decrypt(s.jira.tokenEncrypted) : "";
    }

    public JiraSettingsView jiraSettings() {
        TrackerSettings s = settings.load();
        Map<String, Anken> known = new LinkedHashMap<>();
        anken.findAll().forEach(a -> known.put(a.key(), a));
        String token = token(s);
        String masked = token.isEmpty() ? "" : token.substring(0, Math.min(12, token.length())) + "••••••••";
        List<EpicView> epics = s.jira.listed().stream().map(k -> new EpicView(k,
                known.containsKey(k) ? known.get(k).title() : "",
                known.containsKey(k) ? known.get(k).project() : k.split("-", -1)[0], ankenPrefixOf(s, onboarding, k),
                s.jira.epics.contains(k))).toList();
        return new JiraSettingsView(s.jira.url, s.jira.email, masked, s.jira.interval, s.jira.status, epics,
                runs.findLatestFullOk().map(SyncRun::finishedAt).orElse(null));
    }

    /**
     * @param token null tests with the stored token
     * @return ok | fail
     */
    public String testJira(String url, String email, @Nullable String token) {
        String effective = Text.hasText(token) ? token : token(settings.load());
        try {
            return readers.create(url.strip(), email.strip(), effective).testConnection() ? "ok" : "fail";
        } catch (JiraError e) {
            return "fail";
        }
    }

    /** @param token a new API token, or null to keep the stored one */
    public JiraSettingsView saveJira(String url, String email, @Nullable String token, String interval) {
        if (!INTERVALS.contains(interval)) {
            throw new Invalid("Sync interval must be one of " + String.join(", ", INTERVALS), "interval");
        }
        String site = url.strip().replaceAll("/+$", "");
        if (!site.startsWith("https://")) {
            throw new Invalid("Site URL must start with https://", "url");
        }
        String status = testJira(site, email, token);
        settings.update(s -> {
            s.jira.url = site;
            s.jira.email = email.strip();
            s.jira.interval = interval;
            if (Text.hasText(token)) {
                s.jira.tokenEncrypted = secrets.encrypt(token);
            }
            s.jira.status = status;
        });
        return jiraSettings();
    }

    /** An epic as Jira has it, and whether the app tracks it. */
    public record EpicLookup(String key, String title, String project, boolean tracked) {
    }

    public EpicLookup lookupEpic(String key) {
        String k = key.strip().toUpperCase(Locale.ROOT);
        if (!EPIC_KEY.matcher(k).matches()) {
            throw new Invalid("Enter an Epic key such as PAY-1100", "key");
        }
        if (settings.load().jira.off(k)) {
            throw new Conflict(k + " is turned off. Turn it on in Settings › Jira", "key");
        }
        EpicSnapshot e = reader.findEpic(k).orElseThrow(() -> new NotFound(k + " was not found or is not an Epic", "key"));
        return new EpicLookup(k, e.summary(), e.project(), settings.load().jira.epics.contains(k));
    }

    public JiraSettingsView addEpic(String key) {
        String k = key.strip().toUpperCase(Locale.ROOT);
        if (!EPIC_KEY.matcher(k).matches()) {
            throw new Invalid("Enter an Epic key such as PAY-1100", "key");
        }
        if (settings.load().jira.epics.contains(k)) {
            throw new Conflict(k + " is already tracked", "key");
        }
        coordinator.settingsChanged(track(lookupEpic(k)));
        return jiraSettings();
    }

    private TrackerSettings track(EpicLookup epic) {
        return settings.update(s -> {
            String k = epic.key();
            if (s.jira.epics.contains(k)) {
                throw new Conflict(k + " is already tracked", "key");
            }
            s.jira.epics.add(k);
            s.anken.computeIfAbsent(k, e -> TrackerSettings.AnkenSettings.copyOf(s.structure, s.nameRules));
            anken.save(new Anken(k, epic.project(), epic.title(), ""));
            s.pendingEpics.add(k);
        });
    }

    /** Reuse onboarding's validation and wait only for the initial import of this epic. */
    void importForOnboarding(EpicLookup epic) {
        if (!epic.tracked()) {
            track(epic);
        }
        try {
            sync.importEpic(epic.key());
        } catch (RuntimeException failure) {
            try {
                TrackerSettings pending = settings.load();
                if (pending.pendingEpics.contains(epic.key())) {
                    coordinator.settingsChanged(pending);
                }
            } catch (RuntimeException retryFailure) {
                failure.addSuppressed(retryFailure);
            }
            throw failure;
        }
    }

    /**
     * Turns a listed epic on or off. Off: no sync reads it and no other screen shows it, while everything stored for it stays. On: it
     * shows again at once, and is read in full in the background, as the syncs meanwhile left it out.
     */
    public JiraSettingsView setEpicOn(String key, boolean on) {
        TrackerSettings now = settings.load();
        if (!now.jira.listed().contains(key)) {
            throw new NotFound(key + " is not tracked", "key");
        }
        if (now.jira.epics.contains(key) == on) {
            return jiraSettings();
        }
        if (on) {
            coordinator.settingsChanged(settings.update(s -> {
                s.jira.turnOn(key);
                if (!s.pendingEpics.contains(key)) {
                    s.pendingEpics.add(key);
                }
            }));
        } else {
            sync.localChange(() -> {
                settings.update(s -> {
                    s.jira.turnOff(key);
                    notSynced(s, key);
                });
                sync.removed(key);
            });
        }
        return jiraSettings();
    }

    /** The epic is no longer among those synced: nothing is left to read for it. */
    private static void notSynced(TrackerSettings s, String key) {
        s.pendingEpics.remove(key);
        if (s.jira.epics.isEmpty()) {
            s.pendingFull = false;
        }
    }

    public JiraSettingsView removeEpic(String key) {
        if (!settings.load().jira.listed().contains(key)) {
            throw new NotFound(key + " is not tracked", "key");
        }
        sync.localChange(() -> {
            settings.update(s -> {
                s.jira.remove(key);
                notSynced(s, key);
                issues.deleteAll(issues.findByEpics(List.of(key)).stream().map(Issue::key).toList());
                anken.deleteAllExcept(s.jira.listed());
            });
            sync.removed(key);
        });
        return jiraSettings();
    }

    // --- field mapping ----------------------------------------------------------------------------------------------

    /**
     * A Jira field the tracker reads. The mappable ones are picked by the admin; the others are Jira system fields the
     * tracker always reads by their fixed id.
     *
     * @param types   Jira schema types the field must have; empty when any will do
     * @param fieldId the mapped Jira field id ("" for none) or the fixed one
     */
    public record AppField(String key, String label, String usedFor, String expects, List<String> types, String fieldId,
                           boolean mappable) {
    }

    private record Target(String key, String label, String usedFor, String expects, List<String> types) {
    }

    private static final List<String> DATE = List.of("date", "datetime");
    private static final List<String> NUMBER = List.of("number");
    /** The mappable fields, in the order they are listed. */
    private static final List<Target> TARGETS = List.of(
            new Target("planned_start", "Planned Start", "Planning, late flags and the matrix dates of sub-tasks", "Date", DATE),
            new Target("planned_end", "Planned End", "Due dates, late and soon flags, forecasts", "Date", DATE),
            new Target("effort", "Planned effort", "Estimate of a sub-task: effort, capacity and over-estimate flags", "Hours", NUMBER),
            new Target("remaining", "Remaining estimate", "Phase progress: logged / (logged + remaining)", "Hours", NUMBER));
    /** Jira system fields the tracker reads by their fixed id. */
    private static final List<AppField> FIXED = List.of(
            new AppField("summary", "Summary", "Phase, function and step of a sub-task, by the naming rule", "Text", List.of(), "summary", false),
            new AppField("status", "Status", "NYS / WIP / Resolved / Closed through the status mapping", "Status", List.of(), "status", false),
            new AppField("assignee", "Assignee", "Who handles the sub-task: My Work, workload, team members", "User", List.of(), "assignee", false),
            new AppField("reporter", "Reporter", "BAL of a function: the first reporter of its Create sub-task", "User", List.of(), "reporter", false),
            new AppField("parent", "Parent", "Epic → Task → Sub-task structure and phase groups", "Issue", List.of(), "parent", false),
            new AppField("worklog", "Work log", "Logged hours: actual effort, progress and timesheets; actual dates when the history has none", "Work log", List.of(), "worklog", false),
            new AppField("changelog", "History", "Actual start (moved to In Progress) and end (moved to Resolved), review rounds, days held in a status", "Changelog", List.of(), "changelog", false),
            new AppField("duedate", "Due date (epic)", "Plan date of an anken", "Date", List.of(), "duedate", false),
            new AppField("issuetype", "Issue type (epic)", "Checks that a tracked key is an Epic", "Issue type", List.of(), "issuetype", false),
            new AppField("project", "Project", "Project of an anken", "Project", List.of(), "project", false),
            new AppField("created", "Created", "Ticket creation date", "Date", List.of(), "created", false),
            new AppField("updated", "Updated", "Incremental sync: what changed since the last run", "Date", List.of(), "updated", false));

    /** @param fields every Jira field the tracker reads, the mappable ones first */
    public record FieldMappingView(List<AppField> fields, List<JiraField> catalog) {
    }

    /**
     * @param target planned_start | planned_end | effort | remaining
     * @param status ok | not_mapped | not_found | type_mismatch
     * @param value  the date for dates, hours for effort and remaining
     */
    public record FieldCheck(String target, String fieldId, String status, @Nullable Object value) {
    }

    public record FieldMappingCheck(String key, String summary, List<FieldCheck> results) {
    }

    /** Every field of the Jira site, by name. */
    private List<JiraField> catalog() {
        try {
            return reader.listFields().stream()
                    .sorted(Comparator.comparing((JiraField f) -> f.name().toLowerCase(Locale.ROOT)).thenComparing(JiraField::id)).toList();
        } catch (JiraError e) {
            return List.of();
        }
    }

    public FieldMappingView fieldMapping() {
        return fieldMapping(catalog());
    }

    private FieldMappingView fieldMapping(List<JiraField> catalogFields) {
        TrackerSettings.FieldMapping fm = settings.load().fieldMapping;
        List<AppField> fields = new ArrayList<>(TARGETS.stream()
                .map(t -> new AppField(t.key(), t.label(), t.usedFor(), t.expects(), t.types(), fm.get(t.key()), true)).toList());
        fields.addAll(FIXED);
        return new FieldMappingView(fields, catalogFields);
    }

    /** @param mapping target → Jira field id ("" for none) */
    public FieldMappingView saveFieldMapping(Map<String, String> mapping) {
        saveMapping(s -> {
            boolean changed = false;
            for (Target t : TARGETS) {
                String key = t.key();
                if (mapping.containsKey(key) && !mapping.get(key).strip().equals(s.fieldMapping.get(key))) {
                    s.fieldMapping.set(key, mapping.get(key).strip());
                    changed = true;
                }
            }
            return changed;
        });
        return fieldMapping(List.of());
    }

    private void saveMapping(java.util.function.Predicate<TrackerSettings> change) {
        settings.updateIfChanged(s -> {
            if (!change.test(s)) {
                return false;
            }
            s.pendingFull = !s.jira.epics.isEmpty();
            s.syncRevision++;
            return true;
        }).filter(s -> s.pendingFull).ifPresent(coordinator::settingsChanged);
    }

    /** Reads a sample issue with the given field ids (targets left out use the saved ones). */
    public FieldMappingCheck checkFieldMapping(String sampleKey, Map<String, String> mapping) {
        String key = sampleKey.strip().toUpperCase(Locale.ROOT);
        IssueSnapshot snap = (key.isEmpty() ? java.util.Optional.<IssueSnapshot>empty() : reader.findIssue(key))
                .orElseThrow(() -> new NotFound("Ticket " + Text.orElse(key, "(empty)") + " was not found", "sample"));
        TrackerSettings.FieldMapping fm = settings.load().fieldMapping;
        Map<String, String> types = new LinkedHashMap<>();
        catalog().forEach(f -> types.put(f.id(), f.type()));
        List<FieldCheck> out = new ArrayList<>();
        for (Target t : TARGETS) {
            String target = t.key();
            String fid = mapping.getOrDefault(target, fm.get(target)).strip();
            if (fid.isEmpty()) {
                out.add(new FieldCheck(target, fid, "not_mapped", null));
            } else if (!types.containsKey(fid)) {
                out.add(new FieldCheck(target, fid, "not_found", null));
            } else if (!t.types().contains(types.get(fid))) {
                out.add(new FieldCheck(target, fid, "type_mismatch", null));
            } else {
                // the sample was read with the saved fields; read it again when the field asked for is not among them
                IssueSnapshot fresh = snap.fields().containsKey(fid) ? snap : reader.findIssue(key).orElse(snap);
                Object raw = fresh.fields().get(fid);
                Object value = NUMBER.equals(t.types()) ? JiraValues.hours(raw, fid) : JiraValues.date(raw);
                out.add(new FieldCheck(target, fid, "ok", value));
            }
        }
        return new FieldMappingCheck(key, snap.summary(), out);
    }

    // --- status mapping ---------------------------------------------------------------------------------------------

    /**
     * @param mapped    the admin's mapping, if any
     * @param effective the status the tracker uses
     */
    public record StatusRow(String name, String category, @Nullable String mapped, String effective) {
    }

    public List<StatusRow> statusMapping() {
        TrackerSettings s = settings.load();
        TrackerSettings.StatusMapping sm = s.statusMapping;
        TreeSet<String> names = new TreeSet<>(sm.seen.keySet());
        names.addAll(sm.byName.keySet());
        return names.stream().map(n -> new StatusRow(n, sm.seen.getOrDefault(n, ""), sm.byName.get(n),
                SyncService.status(s, n, null).value())).toList();
    }

    /** @param mapping Jira status name → tracker status, or null to use the status category */
    public List<StatusRow> saveStatusMapping(Map<String, @Nullable Status> mapping) {
        Map<String, String> byName = new LinkedHashMap<>();
        mapping.forEach((name, status) -> {
            if (status != null) {
                byName.put(name, status.value());
            }
        });
        saveMapping(s -> {
            if (s.statusMapping.byName.equals(byName)) {
                return false;
            }
            s.statusMapping.byName = byName;
            return true;
        });
        return statusMapping();
    }

    // --- phases & tasks ---------------------------------------------------------------------------------------------

    /** @param template index of the matching Task template; null when none matches */
    public record SeenTask(String key, String epicKey, String summary, String phase, @Nullable Integer template) {
    }

    /** @param seen the tracked epics' Tasks, classified with these phases and tasks */
    public record StructureView(List<String> phases, List<TaskTemplate> tasks, List<String> daily, List<SeenTask> seen) {
    }

    /** The epic a request names: null for the default (blank), else a tracked epic. */
    private @Nullable String tracked(@Nullable String epic) {
        if (epic == null || epic.isBlank()) {
            return null;
        }
        if (!settings.load().jira.epics.contains(epic)) {
            throw new NotFound("Anken " + epic + " is not tracked", "anken");
        }
        return epic;
    }

    /** The epics whose issues a view counts: the named one, or every tracked epic for the default. */
    private List<String> scopeOf(TrackerSettings s, @Nullable String epic) {
        return epic == null ? s.jira.epics : List.of(epic);
    }

    private StructureView structureView(WorkStructure ws, @Nullable String epic) {
        List<Issue> parents = new ArrayList<>(issues.findByEpics(scopeOf(settings.load(), epic)).stream()
                .filter(i -> i.kind() == IssueKind.PARENT).toList());
        parents.sort(Comparator.comparing(Issue::epicKey).thenComparing(Issue::key));
        List<SeenTask> seen = parents.stream().map(p -> {
            int t = ws.templateIndex(p.summary());
            return new SeenTask(p.key(), p.epicKey(), p.summary(), ws.phaseOfTask(p.summary()), t < 0 ? null : t);
        }).toList();
        return new StructureView(ws.phases(), ws.tasks(), ws.daily(), seen);
    }

    private static WorkStructure checked(WorkStructure ws) {
        List<String> phases = ws.phases().stream().map(p -> p == null ? "" : p.strip()).toList();
        if (phases.stream().anyMatch(String::isEmpty)) {
            throw new Invalid("Phase name is required", "phases");
        }
        if (new HashSet<>(phases).size() != phases.size()) {
            throw new Invalid("Phase names must be unique", "phases");
        }
        List<TaskTemplate> tasks = ws.tasks().stream()
                .map(t -> new TaskTemplate(t.match().strip(), t.phase().strip(), t.prefix().strip(), t.workflow(), t.type().strip())).toList();
        Set<String> names = new HashSet<>();
        for (TaskTemplate t : tasks) {
            if (t.match().isEmpty()) {
                throw new Invalid("Task name is required", "tasks");
            }
            if (!phases.contains(t.phase())) {
                throw new Invalid(t.match() + ": phase " + (t.phase().isEmpty() ? "(empty)" : t.phase()) + " is not in the phase list",
                        "tasks");
            }
            if (!TaskTemplate.TYPES.contains(t.type())) {
                throw new Invalid(t.match() + ": type " + t.type() + " is not qna, bug or work_request", "tasks");
            }
            if (!names.add(WorkStructure.normalise(t.match()))) {
                throw new Invalid("Each Task name may appear only once: " + t.match(), "tasks");
            }
        }
        List<String> daily = ws.daily().stream().map(d -> d == null ? "" : d.strip()).toList();
        for (String d : daily) {
            if (!phases.contains(d)) {
                throw new Invalid("Daily Overview phase " + d + " is not in the phase list", "daily");
            }
        }
        return new WorkStructure(phases, tasks, phases.stream().filter(daily::contains).toList());
    }

    public StructureView structure(@Nullable String epic) {
        String e = tracked(epic);
        return structureView(settings.load().structureOf(e), e);
    }

    /** Classifies the Tasks with unsaved settings, so the screen can show matches while the admin types. */
    public StructureView previewStructure(@Nullable String epic, WorkStructure draft) {
        return structureView(draft, tracked(epic));
    }

    /** Checks the rows of a Phases & tasks file, naming the Tasks by the anken's Task name rule; nothing is saved. */
    public List<StructureImportRow> importStructure(@Nullable String epic, List<List<String>> cells) {
        TrackerSettings.NameRules nr = settings.load().nameRulesOf(tracked(epic));
        return StructureImport.rows(cells, Text.orElse(nr.taskRule, TaskNames.DEFAULT_RULE));
    }

    private void reclassify(TrackerSettings s, @Nullable String target) {
        List<String> epics = s.jira.epics.stream()
                .filter(e -> target == null ? !s.anken.containsKey(e) : e.equals(target)).toList();
        if (epics.isEmpty()) {
            return;
        }
        IssueClassification classifier = new IssueClassification(s);
        Map<String, Issue> parents = new LinkedHashMap<>();
        List<Issue> rows = new ArrayList<>(issues.findByEpics(epics));
        rows.sort(Comparator.comparing(i -> i.kind() != IssueKind.PARENT));
        for (Issue row : rows) {
            Issue parent = parents.get(row.parentKey());
            if (row.kind() == IssueKind.SUBTASK && parent == null) {
                continue;
            }
            Issue updated = classifier.derive(row, parent);
            if (row.kind() == IssueKind.PARENT) {
                parents.put(row.key(), updated);
            }
            if (!updated.equals(row)) {
                issues.updateClassification(updated);
            }
        }
    }

    /** @param epic the anken to save for; null or blank saves the default for new anken */
    public StructureView saveStructure(@Nullable String epic, WorkStructure draft) {
        String e = tracked(epic);
        WorkStructure ws = checked(draft);
        sync.localChange(() -> settings.updateIfChanged(s -> {
            if (s.structureOf(e).equals(ws)) {
                return false;
            }
            if (e == null) {
                s.structure = ws;
            } else {
                ankenSettings(s, e).structure = ws;
            }
            reclassify(s, e);
            return true;
        }));
        return structure(e);
    }

    /** The Phases & Tasks of a draft anken (the default until it saves its own); a draft has no Tasks in Jira to classify. */
    public StructureView draftStructure(String draft) {
        WorkStructure ws = settings.load().structureOf(draft);
        return new StructureView(ws.phases(), ws.tasks(), ws.daily(), List.of());
    }

    /** Saves a draft anken's own Phases & Tasks; no sync, it has no issues. */
    public StructureView saveDraftStructure(String draft, WorkStructure draftStructure) {
        WorkStructure ws = checked(draftStructure);
        settings.update(s -> ankenSettings(s, draft).structure = ws);
        return draftStructure(draft);
    }

    /**
     * A draft anken's own Phases & Tasks become {@code to}'s, replacing what it had; a draft that kept the default changes nothing.
     * The draft's settings go, and a tracked {@code to} is reclassified.
     */
    public void moveStructure(String from, String to) {
        sync.localChange(() -> settings.updateIfChanged(s -> {
            var own = s.anken.remove(from);
            if (own == null) {
                return false;
            }
            ankenSettings(s, to).structure = own.structure;
            reclassify(s, to);
            return true;
        }));
    }

    /** Drops the settings of an anken of its own: a discarded draft's. */
    public void dropAnkenSettings(String key) {
        settings.update(s -> s.anken.remove(key));
    }

    /**
     * @param weights step key ("create", "balr", …) → weight
     * @param pic     step key → the role Jira assigns the sub-task to at push: BA or BAL
     * @param reporter step key → the role that reports the sub-task at push: PIM, BA or BAL
     * @param shares  step key → percent of the step's planned hours the function's BA and BAL carry
     * @param daySplit how the detail plan shares a BA's day between Create (and tickets) and Fix comment, as parts
     * @param own     the anken has its own, not the default
     */
    public record StepWeightsView(Map<String, Double> weights, Map<String, Role> pic, Map<String, Role> reporter,
                                  Map<String, StepWeights.Share> shares, StepWeights.DaySplit daySplit, boolean own) {
    }

    private StepWeightsView stepWeightsView(TrackerSettings s, @Nullable String epic) {
        Map<String, Double> w = new LinkedHashMap<>();
        Map<String, Role> pic = new LinkedHashMap<>();
        Map<String, Role> reporter = new LinkedHashMap<>();
        Map<String, StepWeights.Share> shares = new LinkedHashMap<>();
        StepWeights sw = s.stepWeightsOf(epic);
        for (StepKind k : StepKind.values()) {
            w.put(k.value(), sw.of(k));
            pic.put(k.value(), sw.picOf(k));
            reporter.put(k.value(), sw.reporterOf(k));
            shares.put(k.value(), sw.shareOf(k));
        }
        TrackerSettings.AnkenSettings a = epic == null ? null : s.anken.get(epic);
        return new StepWeightsView(w, pic, reporter, shares, sw.daySplit(), a != null && a.stepWeights != null);
    }

    /** The default when {@code epic} is null or blank. */
    public StepWeightsView stepWeights(@Nullable String epic) {
        return stepWeightsView(settings.load(), tracked(epic));
    }

    /**
     * @param raw       every step key → a weight of 0 or more
     * @param rawPic    step key → BA or BAL; null keeps what the scope has
     * @param rawReporter step key → PIM, BA or BAL; null keeps what the scope has
     * @param rawShares step key → BA and BAL percent, each 0–100 and together 100 at most; null keeps what the scope has
     * @param daySplit  Create and Fix comment parts of a BA's day, 0 or more and not both 0; null keeps what the scope has
     */
    public StepWeightsView saveStepWeights(@Nullable String epic, Map<String, Double> raw, @Nullable Map<String, Role> rawPic,
                                           @Nullable Map<String, StepWeights.Share> rawShares, StepWeights.@Nullable DaySplit daySplit) {
        return saveStepWeights(epic, raw, rawPic, rawShares, daySplit, null);
    }

    public StepWeightsView saveStepWeights(@Nullable String epic, Map<String, Double> raw, @Nullable Map<String, Role> rawPic,
                                           @Nullable Map<String, StepWeights.Share> rawShares, StepWeights.@Nullable DaySplit daySplit,
                                           @Nullable Map<String, Role> rawReporter) {
        String scope = tracked(epic);
        StepWeights now = settings.load().stepWeightsOf(scope);
        Map<StepKind, Double> w = new EnumMap<>(StepKind.class);
        Map<StepKind, Role> pic = new EnumMap<>(now.pic());
        Map<StepKind, StepWeights.Share> shares = new EnumMap<>(now.shares());
        Map<StepKind, Role> reporter = new EnumMap<>(now.reporter());
        for (StepKind k : StepKind.values()) {
            Double v = raw.get(k.value());
            if (v == null || !(v >= 0)) {
                throw new Invalid("Every step needs a weight of 0 or more", "weights." + k.value());
            }
            w.put(k, v);
            Role r = rawPic == null ? null : rawPic.get(k.value());
            if (r != null) {
                if (r != Role.BA && r != Role.BAL) {
                    throw new Invalid("A step is assigned to the BA or the BAL", "pic." + k.value());
                }
                pic.put(k, r);
            }
            Role rep = rawReporter == null ? null : rawReporter.get(k.value());
            if (rep != null) {
                if (rep != Role.PIM && rep != Role.BA && rep != Role.BAL) {
                    throw new Invalid("A step is reported by the PIM, the BA or the BAL", "reporter." + k.value());
                }
                reporter.put(k, rep);
            }
            StepWeights.Share sh = rawShares == null ? null : rawShares.get(k.value());
            if (sh != null) {
                if (!(sh.ba() >= 0 && sh.ba() <= 100 && sh.bal() >= 0 && sh.bal() <= 100) || sh.ba() + sh.bal() > 100 + 1e-9) {
                    throw new Invalid("The BA and BAL shares are 0 to 100 % and 100 % at most together", "shares." + k.value());
                }
                shares.put(k, sh);
            }
        }
        if (daySplit != null && !(daySplit.create() >= 0 && daySplit.fix() >= 0 && daySplit.create() + daySplit.fix() > 0)) {
            throw new Invalid("The Create and Fix comment parts of a BA's day are 0 or more, and not both 0", "day_split");
        }
        StepWeights sw = new StepWeights(w, pic, shares, daySplit != null ? daySplit : now.daySplit(), reporter);
        TrackerSettings saved = settings.update(s -> {
            if (scope == null) {
                s.stepWeights = sw;
            } else {
                ankenSettings(s, scope).stepWeights = sw;
            }
        });
        return stepWeightsView(saved, scope);
    }

    /** The anken uses the default weights again. */
    public StepWeightsView resetStepWeights(String epic) {
        String scope = tracked(epic);
        TrackerSettings saved = settings.update(s -> {
            TrackerSettings.AnkenSettings a = scope == null ? null : s.anken.get(scope);
            if (a != null) {
                a.stepWeights = null;
            }
        });
        return stepWeightsView(saved, scope);
    }

    private static TrackerSettings.AnkenSettings ankenSettings(TrackerSettings s, String epic) {
        return s.anken.computeIfAbsent(epic, k -> TrackerSettings.AnkenSettings.copyOf(s.structure, s.nameRules));
    }

    public record AnkenSettingsView(StructureView structure, NameRulesView nameRules) {
    }

    /**
     * Copies the Phases & Tasks and the name rules of {@code from} onto {@code epic}, then reclassifies its issues.
     *
     * @param from "default" or a tracked epic key
     */
    public AnkenSettingsView copySettings(String epic, String from) {
        String target = tracked(epic);
        if (target == null) {
            throw new NotFound("Anken " + epic + " is not tracked", "anken");
        }
        if (from.equals(epic)) {
            throw new Invalid("Pick another anken to copy from", "from");
        }
        String source = "default".equals(from) ? null : tracked(from);
        sync.localChange(() -> settings.updateIfChanged(s -> {
            TrackerSettings.AnkenSettings copy = TrackerSettings.AnkenSettings.copyOf(s.structureOf(source), s.nameRulesOf(source));
            TrackerSettings.AnkenSettings own = s.anken.get(target);
            copy.ankenPrefix = own == null ? null : own.ankenPrefix; // the prefix is the anken's own, not part of what is copied
            if (own != null && own.structure.equals(copy.structure) && own.nameRules.rule.equals(copy.nameRules.rule)
                    && own.nameRules.aliases.equals(copy.nameRules.aliases) && own.nameRules.taskRule.equals(copy.nameRules.taskRule)) {
                return false;
            }
            s.anken.put(target, copy);
            reclassify(s, target);
            return true;
        }));
        return new AnkenSettingsView(structure(target), nameRules(target));
    }

    // --- name rules -------------------------------------------------------------------------------------------------

    /** @param matched sub-task summaries the rule reads */
    /** @param taskRule the Task pattern (Name rules › Phase): how Tasks are named */
    public record NameRulesView(String rule, Map<String, String> aliases, int matched, int total, String taskRule) {
    }

    public record NameRulePreview(@Nullable String error, List<String> tokens, Map<String, String> values, @Nullable String step,
                                  boolean sampleMatches, int matched, int total) {
    }

    /** @param matched synced Task summaries the Task pattern reads */
    public record TaskRulePreview(@Nullable String error, List<String> tokens, Map<String, String> values, boolean sampleMatches,
                                  int matched, int total) {
    }

    private List<String> summaries(@Nullable String epic) {
        return summaries(epic, IssueKind.SUBTASK);
    }

    private List<String> summaries(@Nullable String epic, IssueKind kind) {
        return issues.findByEpics(scopeOf(settings.load(), epic)).stream().filter(i -> i.kind() == kind).map(Issue::summary).toList();
    }

    /** Step key ("create", "balr", …) → names, as the API sends them. */
    private static Map<StepKind, String> aliases(@Nullable Map<String, String> raw, Map<StepKind, String> current) {
        if (raw == null) {
            return new LinkedHashMap<>(current);
        }
        Map<StepKind, String> out = new LinkedHashMap<>();
        raw.forEach((k, v) -> {
            try {
                out.put(StepKind.of(k), v);
            } catch (IllegalArgumentException e) {
                throw new Invalid("Unknown step " + k, "aliases");
            }
        });
        return out;
    }

    private static Map<String, String> aliasValues(Map<StepKind, String> aliases) {
        Map<String, String> out = new LinkedHashMap<>();
        aliases.forEach((k, v) -> out.put(k.value(), v));
        return out;
    }

    public NameRulesView nameRules(@Nullable String epic) {
        String e = tracked(epic);
        TrackerSettings.NameRules nr = settings.load().nameRulesOf(e);
        List<String> summaries = summaries(e);
        return new NameRulesView(nr.rule, aliasValues(nr.aliases), Naming.coverage(Naming.compileRule(nr.rule, nr.aliases), summaries),
                summaries.size(), Text.orElse(nr.taskRule, TaskNames.DEFAULT_RULE));
    }

    /** @param rawAliases null uses the saved aliases */
    public NameRulePreview previewNameRule(@Nullable String epic, String rule, @Nullable Map<String, String> rawAliases, String sample) {
        String scope = tracked(epic);
        List<String> summaries = summaries(scope);
        Map<StepKind, String> al = aliases(rawAliases, settings.load().nameRulesOf(scope).aliases);
        Naming.CompiledRule compiled;
        try {
            compiled = Naming.compileRule(rule, al);
            Naming.checkIdentity(compiled);
        } catch (RuleError e) {
            return new NameRulePreview(e.getMessage(), List.of(), Map.of(), null, false, 0, summaries.size());
        }
        Naming.Parsed p = Naming.parseSummary(compiled, sample);
        return new NameRulePreview(null, compiled.tokens(), p != null ? p.values() : Map.of(), p != null && p.step() != null ? p.step().value() : null,
                p != null, Naming.coverage(compiled, summaries), summaries.size());
    }

    /** The Task pattern against a sample Task Summary and the synced Tasks of the scope. */
    public TaskRulePreview previewTaskRule(@Nullable String epic, String rule, String sample) {
        String scope = tracked(epic);
        List<String> summaries = summaries(scope, IssueKind.PARENT);
        try {
            TaskNames.check(rule);
        } catch (RuleError e) {
            return new TaskRulePreview(e.getMessage(), List.of(), Map.of(), false, 0, summaries.size());
        }
        Map<String, String> values = TaskNames.parse(rule, sample);
        return new TaskRulePreview(null, TaskNames.tokens(rule), values != null ? values : Map.of(), values != null,
                (int) summaries.stream().filter(t -> TaskNames.matches(rule, t)).count(), summaries.size());
    }

    /** @param rule "" restores the default rule */
    /** @param taskRule null keeps the saved Task pattern */
    public NameRulesView saveNameRules(@Nullable String epic, String rule, Map<String, String> rawAliases, @Nullable String taskRule) {
        String scope = tracked(epic);
        Map<StepKind, String> al = aliases(rawAliases, Map.of());
        String r = Text.orElse(rule, Naming.DEFAULT_RULE);
        try {
            Naming.checkIdentity(Naming.compileRule(r, al));
        } catch (RuleError e) {
            throw new Invalid(e.getMessage(), "rule");
        }
        String tr = taskRule == null ? null : Text.orElse(taskRule.strip(), TaskNames.DEFAULT_RULE);
        if (tr != null) {
            try {
                TaskNames.check(tr);
            } catch (RuleError e) {
                throw new Invalid(e.getMessage(), "task_rule");
            }
        }
        sync.localChange(() -> settings.updateIfChanged(s -> {
            TrackerSettings.NameRules nr = scope == null ? s.nameRules : ankenSettings(s, scope).nameRules;
            boolean classify = !r.equals(nr.rule) || !al.equals(nr.aliases);
            if (!classify && (tr == null || tr.equals(nr.taskRule))) {
                return false;
            }
            nr.rule = r;
            nr.aliases = al;
            if (tr != null) {
                nr.taskRule = tr;
            }
            if (classify) {
                reclassify(s, scope);
            }
            return true;
        }));
        return nameRules(scope);
    }
}
