package tracker.application.settings;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.jspecify.annotations.Nullable;

import tracker.domain.AutoAllocSettings;
import tracker.domain.DraftAnken;
import tracker.domain.Naming;
import tracker.domain.StepKind;
import tracker.domain.StepWeights;
import tracker.domain.TaskNames;
import tracker.domain.TaskTemplate;
import tracker.domain.Thresholds;
import tracker.domain.WorkingHours;
import tracker.domain.WorkStructure;

/** Tracker settings: what the admin configures, stored as JSON documents by key (see {@link SettingsDocuments}). */
public class TrackerSettings {
    /** Jira imports still required by committed settings, including after a failed read or restart. */
    public long syncRevision;
    public boolean pendingFull;
    public List<String> pendingEpics = new ArrayList<>();

    public JiraConnection jira = new JiraConnection();
    public FieldMapping fieldMapping = new FieldMapping();
    public NameRules nameRules = new NameRules();
    public StatusMapping statusMapping = new StatusMapping();
    public Thresholds thresholds = Thresholds.defaults();
    public WorkingHours workingHours = WorkingHours.defaults();
    public String defaultCountry = "VN";
    /** When the Daily Overview of every tracked anken is captured on working days: "HH:mm" in the team's time zone, or "off". */
    public String dailyCapture = "18:00";
    /** Phases in order and the fixed set of Tasks under every epic. */
    public WorkStructure structure = WorkStructure.empty();
    /** Effort weight of each step; an anken may have its own ({@link AnkenSettings#stepWeights}). */
    public StepWeights stepWeights = StepWeights.defaults();
    /** Per tracked epic: its own Phases & Tasks and name rules. {@link #structure} and {@link #nameRules} are the default for new anken. */
    public Map<String, AnkenSettings> anken = new LinkedHashMap<>();
    /** Epic (or draft anken) → its Auto allocate settings; missing: {@link AutoAllocSettings#DEFAULT}. */
    public Map<String, AutoAllocSettings> autoAllocation = new LinkedHashMap<>();
    /** Epic → phase → the members picked for the phase on the Master schedule; a phase missing has none. */
    public Map<String, Map<String, List<String>>> phaseMembers = new LinkedHashMap<>();

    /** The Phases & Tasks and the name rules of one anken. */
    public static class AnkenSettings {
        public WorkStructure structure = WorkStructure.empty();
        public NameRules nameRules = new NameRules();
        /** Null: the default {@link TrackerSettings#stepWeights}. */
        public @Nullable StepWeights stepWeights = null;
        /** The {anken_prefix} of the anken's Task and sub-task names (Settings › Jira); null: the one entered at Onboarding. */
        public @Nullable String ankenPrefix = null;

        /** A deep copy: editing the copy never touches the source. */
        public static AnkenSettings copyOf(WorkStructure structure, NameRules nameRules) {
            AnkenSettings a = new AnkenSettings();
            a.structure = new WorkStructure(new ArrayList<>(structure.phases()),
                    structure.tasks().stream().map(t -> new TaskTemplate(t.match(), t.phase(), t.prefix(), t.workflow(), t.type())).toList(),
                    new ArrayList<>(structure.daily()));
            a.nameRules = new NameRules();
            a.nameRules.rule = nameRules.rule;
            a.nameRules.aliases = new LinkedHashMap<>(nameRules.aliases);
            a.nameRules.taskRule = nameRules.taskRule;
            return a;
        }
    }

    /** The Phases & Tasks of an epic; the default when the epic is null, blank or has none of its own. */
    public WorkStructure structureOf(@Nullable String epic) {
        AnkenSettings a = epic == null || epic.isBlank() ? null : anken.get(epic);
        return a == null ? structure : a.structure;
    }

    /** The name rules of an epic; the default when the epic is null, blank, a draft anken or has none of its own. */
    public NameRules nameRulesOf(@Nullable String epic) {
        AnkenSettings a = epic == null || epic.isBlank() || DraftAnken.isKey(epic) ? null : anken.get(epic);
        return a == null ? nameRules : a.nameRules;
    }

    /** Phase → the members picked for it on the Master schedule. */
    public Map<String, List<String>> phaseMembersOf(String epic) {
        Map<String, List<String>> m = phaseMembers.get(epic);
        return m == null ? Map.of() : m;
    }

    public AutoAllocSettings autoAllocationOf(String epic) {
        AutoAllocSettings a = autoAllocation.get(epic);
        return a == null ? AutoAllocSettings.DEFAULT : a;
    }

    /** The step weights of an epic; the default when the epic is null, blank or has none of its own. */
    public StepWeights stepWeightsOf(@Nullable String epic) {
        AnkenSettings a = epic == null || epic.isBlank() ? null : anken.get(epic);
        return a == null || a.stepWeights == null ? stepWeights : a.stepWeights;
    }

    public static class JiraConnection {
        public String url = "";
        public String email = "";
        public String tokenEncrypted = "";
        /** Minutes, or "manual". */
        public String interval = "15";
        /** The tracked epics that are on, in listed order: the only ones synced and shown. */
        public List<String> epics = new ArrayList<>();
        /** Every epic of Settings › Jira, on or off, in the order added; empty until one is turned off (read {@link #listed()}). */
        public List<String> allEpics = new ArrayList<>();
        /** Last connection test: ok | fail | null. */
        public String status = null;

        public JiraConnection() {
        }

        public JiraConnection(String url, String email, String tokenEncrypted, String interval, List<String> epics, String status) {
            this.url = url;
            this.email = email;
            this.tokenEncrypted = tokenEncrypted;
            this.interval = interval;
            this.epics = new ArrayList<>(epics);
            this.status = status;
        }

        /** The epics of Settings › Jira, on or off, in the order added. */
        public List<String> listed() {
            Set<String> out = new LinkedHashSet<>(allEpics);
            out.addAll(epics);
            return List.copyOf(out);
        }

        /** Whether the epic is listed but turned off: its data is kept, and neither synced nor shown. */
        public boolean off(String epic) {
            return allEpics.contains(epic) && !epics.contains(epic);
        }

        public void turnOff(String epic) {
            allEpics = new ArrayList<>(listed());
            epics.remove(epic);
        }

        /** Back to its place among the epics that are on. */
        public void turnOn(String epic) {
            epics = new ArrayList<>(listed().stream().filter(k -> k.equals(epic) || epics.contains(k)).toList());
        }

        /** Takes the epic off the list. */
        public void remove(String epic) {
            epics.remove(epic);
            allEpics.remove(epic);
        }
    }

    public static class FieldMapping {
        public String plannedStart = "customfield_10020";
        public String plannedEnd = "customfield_10016";
        public String effort = "timeoriginalestimate";
        public String remaining = "timeestimate";

        /** The mapped field id of a target (planned_start | planned_end | effort | remaining). */
        public String get(String target) {
            return switch (target) {
                case "planned_start" -> plannedStart;
                case "planned_end" -> plannedEnd;
                case "effort" -> effort;
                case "remaining" -> remaining;
                default -> throw new IllegalArgumentException(target);
            };
        }

        public void set(String target, String fieldId) {
            switch (target) {
                case "planned_start" -> plannedStart = fieldId;
                case "planned_end" -> plannedEnd = fieldId;
                case "effort" -> effort = fieldId;
                case "remaining" -> remaining = fieldId;
                default -> throw new IllegalArgumentException(target);
            }
        }
    }

    public static class NameRules {
        public String rule = Naming.DEFAULT_RULE;
        public Map<StepKind, String> aliases = new LinkedHashMap<>(Naming.DEFAULT_ALIASES);
        /** How the template Tasks an onboarding creates are named ({@link TaskNames}). */
        public String taskRule = TaskNames.DEFAULT_RULE;
    }

    public static class StatusMapping {
        /** Jira status name → N/W/R/C. */
        public Map<String, String> byName = new LinkedHashMap<>();
        /** Jira status name → category, recorded by sync. */
        public Map<String, String> seen = new LinkedHashMap<>();

        public StatusMapping() {
        }

        public StatusMapping(Map<String, String> byName) {
            this.byName = new LinkedHashMap<>(byName);
        }
    }
}
