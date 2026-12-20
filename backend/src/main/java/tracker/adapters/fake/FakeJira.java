package tracker.adapters.fake;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoField;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.jspecify.annotations.Nullable;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import tracker.application.JiraRequests;
import tracker.application.dto.ChangeSnapshot;
import tracker.application.dto.EpicSnapshot;
import tracker.application.dto.IssueSnapshot;
import tracker.application.dto.JiraField;
import tracker.application.dto.JiraIssueType;
import tracker.application.dto.JiraRequest;
import tracker.application.dto.JiraResponse;
import tracker.application.dto.JiraTransition;
import tracker.application.dto.UserSnapshot;
import tracker.application.dto.WorklogSnapshot;
import tracker.application.ports.JiraReader;
import tracker.application.ports.JiraRejected;
import tracker.application.ports.JiraWriter;
import tracker.application.settings.TrackerSettings;

/** A simulated Jira site serving the demo dataset through the JiraReader / JiraWriter ports. */
public final class FakeJira implements JiraReader, JiraWriter {
    private static final Map<String, UserSnapshot> USERS = users();
    private static final TrackerSettings.FieldMapping FIELDS = new TrackerSettings.FieldMapping();
    public static final List<JiraField> FIELD_CATALOG = List.of(
            new JiraField("customfield_10015", "Start date", "date"), new JiraField("customfield_10016", "Planned End", "date"),
            new JiraField("customfield_10020", "Planned Start", "date"), new JiraField("duedate", "Due date", "date"),
            new JiraField("timeoriginalestimate", "Original estimate", "number"), new JiraField("timeestimate", "Remaining Estimate", "number"),
            new JiraField("customfield_10040", "Effort (h)", "number"), new JiraField("summary", "Summary", "string"));

    private static Map<String, UserSnapshot> users() {
        Map<String, UserSnapshot> u = new LinkedHashMap<>();
        Dataset.MEMBERS.forEach(m -> u.put(m.id(), new UserSnapshot(Dataset.accountOf(m.id()), m.fullName(), m.email())));
        return u;
    }

    private final Clock clock;
    /** In-memory site. Writes change the issues and mark them updated, like the real thing. */
    private final Map<String, FakeIssue> issues = new LinkedHashMap<>();
    private int nextKey = 1501;
    /** The file the site is kept in between starts; null keeps it in memory only. */
    private final @Nullable Path store;

    public FakeJira(Clock clock) {
        this(clock, null);
    }

    /** With a store, the site is loaded from that file when it exists, and every write is saved to it. */
    public FakeJira(Clock clock, @Nullable Path store) {
        this.clock = clock;
        this.store = store;
        if (store != null && Files.exists(store)) {
            load(store);
        } else {
            Dataset.buildIssues().forEach(i -> issues.put(i.key, i));
        }
    }

    /** Back to the demo data, as a new site (the demo's new database starts with it). */
    public synchronized void reset() {
        issues.clear();
        nextKey = 1501;
        Dataset.buildIssues().forEach(i -> issues.put(i.key, i));
        save();
    }

    /** Fill missing assignee worklogs on demo tickets, preserving any existing time. */
    public synchronized void seedWorklogs(List<String> keys, List<String> days, double hoursPerDay) {
        for (String key : keys) {
            FakeIssue i = issue(key);
            if (!i.worklogs.isEmpty()) continue;
            for (String day : days) i.worklogs.add(new FakeIssue.Log(day, i.assignee, hoursPerDay, ""));
            touch(i);
        }
        save();
    }

    // --- Store ------------------------------------------------------------------------------------------------------

    record StoredIssue(String key, String summary, String parent, String status, String assignee, String reporter, String ps,
                       String pe, double estH, Double remainingOverrideH, String created, String updated,
                       List<FakeIssue.Log> worklogs, List<FakeIssue.Change> changes, List<String> labels) {
    }

    record StoredSite(int nextKey, List<StoredIssue> issues) {
    }

    private void load(Path file) {
        StoredSite site;
        try {
            site = JSON.readValue(file.toFile(), StoredSite.class);
        } catch (IOException e) {
            throw new UncheckedIOException("Cannot read the simulated Jira site " + file, e);
        }
        nextKey = site.nextKey();
        for (StoredIssue s : site.issues()) {
            FakeIssue i = new FakeIssue(s.key(), s.summary(), s.parent(), s.status(), s.assignee(), s.ps(), s.pe(), s.estH(),
                    s.created(), s.worklogs(), s.changes());
            i.reporter = s.reporter();
            i.remainingOverrideH = s.remainingOverrideH();
            i.updated = s.updated();
            i.labels = s.labels();
            issues.put(i.key, i);
        }
    }

    private void save() {
        if (store == null) {
            return;
        }
        List<StoredIssue> out = issues.values().stream().map(i -> new StoredIssue(i.key, i.summary, i.parent, i.status, i.assignee,
                i.reporter, i.ps, i.pe, i.estH, i.remainingOverrideH, i.created, i.updated, i.worklogs, i.changes, i.labels)).toList();
        Path tmp = store.resolveSibling(store.getFileName() + ".tmp");
        try {
            Files.createDirectories(store.toAbsolutePath().getParent());
            JSON.writeValue(tmp.toFile(), new StoredSite(nextKey, out));
            Files.move(tmp, store, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (IOException e) {
            throw new UncheckedIOException("Cannot save the simulated Jira site " + store, e);
        }
    }

    // --- JiraReader -------------------------------------------------------------------------------------------------

    private static UserSnapshot user(String memberId) {
        return memberId == null ? null : USERS.get(memberId);
    }

    private static String accountOrNull(String memberId) {
        return memberId == null || memberId.isEmpty() ? memberId : Dataset.accountOf(memberId);
    }

    private IssueSnapshot snapshot(FakeIssue i) {
        String[] status = Dataset.STATUS_NAMES.get(i.status);
        Map<String, Object> fields = new LinkedHashMap<>();
        fields.put(FIELDS.plannedStart, i.ps);
        fields.put(FIELDS.plannedEnd, i.pe);
        fields.put(FIELDS.effort, i.estH != 0 ? (Object) (long) (i.estH * 3600) : null);
        // as Jira keeps it by default: each worklog takes its hours off the remaining estimate, down to 0
        double logged = i.worklogs.stream().mapToDouble(FakeIssue.Log::hours).sum();
        fields.put(FIELDS.remaining, i.remainingOverrideH != null ? (Object) (long) (i.remainingOverrideH * 3600) : i.estH != 0 ? (Object) (long) (Math.max(0, i.estH - logged) * 3600) : null);
        List<ChangeSnapshot> changes = new ArrayList<>();
        for (FakeIssue.Change c : i.changes) {
            if (c.field().equals("assignee")) {
                changes.add(new ChangeSnapshot(c.at(), "assignee", accountOrNull(c.from()), accountOrNull(c.to()),
                        user(c.from()), user(c.to())));
            } else if (c.field().equals("estimate")) {
                changes.add(new ChangeSnapshot(c.at(), "field:" + FIELDS.effort, c.from(), c.to()));
            } else {
                changes.add(new ChangeSnapshot(c.at(), "status", c.from() != null ? Dataset.STATUS_NAMES.get(c.from())[0] : null,
                        c.to() != null ? Dataset.STATUS_NAMES.get(c.to())[0] : null));
            }
        }
        changes.addAll(remainingChanges(i));
        List<WorklogSnapshot> logs = i.worklogs.stream()
                .map(w -> new WorklogSnapshot(USERS.get(w.member()), w.date(), w.hours(), w.comment(), w.enteredOn())).toList();
        return new IssueSnapshot(i.key, i.project(), i.summary, status[0], status[1], user(i.assignee), i.parent, i.created,
                i.updated, fields, logs, changes, user(i.reporter), i.labels);
    }

    /**
     * The Remaining Estimate changes Jira's changelog would hold, day by day: each worklog takes its hours off on the day it was
     * entered, down to 0; an Original estimate change sets it to the new estimate less the hours logged; a Remaining set by hand
     * comes last.
     */
    private List<ChangeSnapshot> remainingChanges(FakeIssue i) {
        record Step(String date, boolean estimate, double hours) {
        }
        List<Step> steps = new ArrayList<>();
        Double first = null;
        for (FakeIssue.Change c : i.changes) {
            if (c.field().equals("estimate")) {
                if (first == null) {
                    first = c.from() == null ? 0 : Double.parseDouble(c.from()) / 3600;
                }
                steps.add(new Step(c.at(), true, c.to() == null ? 0 : Double.parseDouble(c.to()) / 3600));
            }
        }
        i.worklogs.forEach(w -> steps.add(new Step(w.enteredOn(), false, w.hours())));
        steps.sort(java.util.Comparator.comparing(Step::date).thenComparing(x -> !x.estimate()));
        List<ChangeSnapshot> out = new ArrayList<>();
        double remaining = first != null ? first : i.estH;
        double logged = 0;
        for (Step x : steps) {
            double next = x.estimate() ? Math.max(0, x.hours() - logged) : Math.max(0, remaining - x.hours());
            logged += x.estimate() ? 0 : x.hours();
            if (next != remaining) {
                out.add(new ChangeSnapshot(x.date(), "field:" + FIELDS.remaining, seconds(remaining), seconds(next)));
                remaining = next;
            }
        }
        if (i.remainingOverrideH != null && i.remainingOverrideH != remaining) {
            out.add(new ChangeSnapshot(LocalDate.now(clock).toString(), "field:" + FIELDS.remaining, seconds(remaining), seconds(i.remainingOverrideH)));
        }
        return out;
    }

    /** An update time as the demo data writes it: ISO-8601 in UTC with a "+00:00" offset. */
    static String timestamp(Instant t) {
        OffsetDateTime o = t.atOffset(ZoneOffset.UTC);
        int micros = o.get(ChronoField.MICRO_OF_SECOND);
        return o.format(DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss")) + (micros != 0 ? String.format(".%06d", micros) : "")
                + "+00:00";
    }

    @Override
    public synchronized List<IssueSnapshot> search(List<String> epicKeys, @Nullable Instant updatedSince) {
        Set<String> epics = new HashSet<>(epicKeys);
        Set<String> parents = new HashSet<>();
        issues.forEach((k, i) -> {
            if (epics.contains(i.parent)) {
                parents.add(k);
            }
        });
        String since = updatedSince != null ? timestamp(updatedSince) : null;
        List<IssueSnapshot> out = new ArrayList<>();
        for (FakeIssue i : issues.values()) {
            if ((epics.contains(i.parent) || parents.contains(i.parent)) && (since == null || i.updated.compareTo(since) >= 0)) {
                out.add(snapshot(i));
            }
        }
        return out;
    }

    @Override
    public Optional<EpicSnapshot> findEpic(String key) {
        return Optional.ofNullable(Dataset.EPICS.get(key)).map(e -> new EpicSnapshot(key, e.project(), e.summary(), e.dueDate(),
                Dataset.STATUS_NAMES.get(e.status())[0], Dataset.STATUS_NAMES.get(e.status())[1]));
    }

    @Override
    public synchronized Optional<IssueSnapshot> findIssue(String key) {
        return Optional.ofNullable(issues.get(key)).map(this::snapshot);
    }

    @Override
    public List<JiraField> listFields() {
        return FIELD_CATALOG;
    }

    @Override
    public boolean testConnection() {
        return true;
    }

    /** Transition id → tracker status: every status can be reached from every other one. */
    private static final Map<String, String> TRANSITIONS = Map.of("11", "N", "21", "W", "31", "R", "41", "C");
    private static final Map<String, String> TRANSITION_NAMES = Map.of("N", "Reopen", "W", "Start progress", "R", "Resolve", "C", "Close");
    static final String TASK_TYPE = "10001";
    static final String SUBTASK_TYPE = "10003";
    /** A second sub-task type, listed first as real projects can: a new sub-task must not land on it by default. */
    static final String SUB_BUG_TYPE = "10004";

    @Override
    public synchronized List<JiraTransition> transitions(String key) {
        FakeIssue i = issues.get(key);
        if (i == null) {
            return List.of();
        }
        return TRANSITIONS.entrySet().stream().filter(e -> !e.getValue().equals(i.status)).sorted(Map.Entry.comparingByKey())
                .map(e -> {
                    String[] to = Dataset.STATUS_NAMES.get(e.getValue());
                    return new JiraTransition(e.getKey(), TRANSITION_NAMES.get(e.getValue()), to[0], to[1]);
                }).toList();
    }

    @Override
    public List<JiraIssueType> issueTypes(String project) {
        return List.of(new JiraIssueType(TASK_TYPE, "Task", false), new JiraIssueType(SUB_BUG_TYPE, "Sub-bug", true),
                new JiraIssueType(SUBTASK_TYPE, "Sub-task", true));
    }

    // --- JiraWriter -------------------------------------------------------------------------------------------------

    private void touch(FakeIssue i) {
        i.updated = timestamp(Instant.now(clock));
    }

    private static String removeAccPrefix(String account) {
        return account.startsWith("acc-") ? account.substring(4) : account;
    }

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final Pattern ISSUE = Pattern.compile("/rest/api/3/issue/([A-Z][A-Z0-9_]*-\\d+)");
    private static final Pattern TRANSITION = Pattern.compile("/rest/api/3/issue/([A-Z][A-Z0-9_]*-\\d+)/transitions");

    /** Applies the requests the app builds, like the REST API does: unknown fields and ids are refused with a 400. */
    @Override
    public synchronized JiraResponse send(JiraRequest request) {
        JsonNode body;
        try {
            body = request.body() == null ? JSON.createObjectNode() : JSON.readTree(request.body());
        } catch (JsonProcessingException e) {
            throw new JiraRejected(400, "Unexpected character in the request body");
        }
        Matcher m;
        if (request.method().equals("PUT") && (m = ISSUE.matcher(request.path())).matches()) {
            update(issue(m.group(1)), body.path("fields"));
            save();
            return new JiraResponse(204, "");
        }
        if (request.method().equals("POST") && (m = TRANSITION.matcher(request.path())).matches()) {
            transition(issue(m.group(1)), body.path("transition").path("id").asText());
            save();
            return new JiraResponse(204, "");
        }
        if (request.method().equals("POST") && request.path().equals("/rest/api/3/issue")) {
            String key = create(body.path("fields"));
            save();
            return new JiraResponse(201, "{\"id\":\"" + key.split("-", -1)[1] + "\",\"key\":\"" + key + "\"}");
        }
        throw new JiraRejected(404, "No such resource: " + request.method() + " " + request.path());
    }

    private FakeIssue issue(String key) {
        FakeIssue i = issues.get(key);
        if (i == null) {
            throw new JiraRejected(404, "Issue does not exist or you do not have permission to see it.");
        }
        return i;
    }

    private void update(FakeIssue i, JsonNode fields) {
        double estimateBefore = i.estH;
        for (var it = fields.fields(); it.hasNext(); ) {
            var e = it.next();
            JsonNode v = e.getValue();
            switch (e.getKey()) {
                case "assignee" -> {
                    String to = v.isNull() ? null : removeAccPrefix(v.path("accountId").asText());
                    if (!java.util.Objects.equals(to, i.assignee)) {
                        i.changes.add(new FakeIssue.Change(LocalDate.now(clock).toString(), "assignee", i.assignee, to));
                        i.assignee = to;
                    }
                }
                case "summary" -> i.summary = v.asText();
                case "reporter" -> i.reporter = v.isNull() ? null : removeAccPrefix(v.path("accountId").asText());
                case "timetracking" -> {
                    if (v.has("originalEstimate")) {
                        i.estH = minutes(v.path("originalEstimate")) / 60.0;
                    }
                    if (v.has("remainingEstimate")) {
                        i.remainingOverrideH = v.get("remainingEstimate").isNull() ? null : minutes(v.get("remainingEstimate")) / 60.0;
                        // Jira's legacy time tracking, at its worst: a Remaining sent without the Original estimate becomes it too
                        if (!v.has("originalEstimate") && i.remainingOverrideH != null) {
                            i.estH = i.remainingOverrideH;
                        }
                    }
                }
                case JiraRequests.DUE_DATE -> {
                    // Accepted like Jira does; the app does not read an issue's due date back.
                }
                default -> {
                    if (e.getKey().equals(FIELDS.plannedStart)) {
                        i.ps = v.isNull() ? null : v.asText();
                    } else if (e.getKey().equals(FIELDS.plannedEnd)) {
                        i.pe = v.isNull() ? null : v.asText();
                    } else {
                        throw new JiraRejected(400, "Field '" + e.getKey() + "' cannot be set. It is not on the appropriate screen, or unknown.");
                    }
                }
            }
        }
        if (i.estH != estimateBefore) { // Jira's changelog keeps the Original estimate in seconds
            i.changes.add(new FakeIssue.Change(LocalDate.now(clock).toString(), "estimate", seconds(estimateBefore), seconds(i.estH)));
        }
        touch(i);
    }

    private static @Nullable String seconds(double hours) {
        return hours != 0 ? String.valueOf((long) (hours * 3600)) : null;
    }

    /** "90m" → 90; null → 0. */
    private static double minutes(JsonNode v) {
        if (v.isNull() || v.isMissingNode()) {
            return 0;
        }
        String t = v.asText();
        if (!t.endsWith("m")) {
            throw new JiraRejected(400, "The original estimate specified is not valid.");
        }
        return Double.parseDouble(t.substring(0, t.length() - 1));
    }

    private void transition(FakeIssue i, String id) {
        String to = TRANSITIONS.get(id);
        if (to == null || to.equals(i.status)) {
            throw new JiraRejected(400, "Transition id '" + id + "' is not valid for this issue.");
        }
        i.changes.add(new FakeIssue.Change(LocalDate.now(clock).toString(), "status", i.status, to));
        i.status = to;
        touch(i);
    }

    private String create(JsonNode f) {
        String parentKey = f.path("parent").path("key").asText();
        String type = f.path("issuetype").path("id").asText();
        String project;
        if (TASK_TYPE.equals(type)) {
            if (!Dataset.EPICS.containsKey(parentKey)) {
                throw new JiraRejected(400, "The parent of a Task must be an epic: " + parentKey);
            }
            project = Dataset.EPICS.get(parentKey).project();
        } else if (SUBTASK_TYPE.equals(type) || SUB_BUG_TYPE.equals(type)) {
            FakeIssue parent = issue(parentKey);
            if (!Dataset.EPICS.containsKey(parent.parent)) {
                throw new JiraRejected(400, "The parent of a sub-task must be a Task: " + parentKey);
            }
            project = parent.project();
        } else {
            throw new JiraRejected(400, "Specify a valid issue type");
        }
        String key = project + "-" + nextKey;
        nextKey++;
        String assignee = f.path("assignee").isObject() ? removeAccPrefix(f.path("assignee").path("accountId").asText()) : null;
        FakeIssue issue = new FakeIssue(key, f.path("summary").asText(), parentKey, "N", assignee,
                f.hasNonNull(FIELDS.plannedStart) ? f.get(FIELDS.plannedStart).asText() : null,
                f.hasNonNull(FIELDS.plannedEnd) ? f.get(FIELDS.plannedEnd).asText() : null,
                minutes(f.path("timetracking").path("originalEstimate")) / 60.0, LocalDate.now(clock).toString());
        issue.reporter = f.path("reporter").isObject() ? removeAccPrefix(f.path("reporter").path("accountId").asText()) : "minh";
        if (f.path(JiraRequests.LABELS).isArray()) {
            List<String> labels = new ArrayList<>();
            f.get(JiraRequests.LABELS).forEach(l -> labels.add(l.asText()));
            issue.labels = labels;
        }
        issues.put(key, issue);
        touch(issue);
        return key;
    }
}
