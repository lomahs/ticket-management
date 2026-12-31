package tracker.application;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.locks.ReentrantLock;

import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

import tracker.application.dto.ChangeSnapshot;
import tracker.application.dto.EpicSnapshot;
import tracker.application.dto.IssueSnapshot;
import tracker.application.dto.UserSnapshot;
import tracker.application.dto.WorklogSnapshot;
import tracker.application.ports.AnkenRepository;
import tracker.application.ports.IssueRepository;
import tracker.application.ports.JiraError;
import tracker.application.ports.JiraReader;
import tracker.application.ports.JiraRequestStats;
import tracker.application.ports.MemberRepository;
import tracker.application.ports.SettingsRepository;
import tracker.application.ports.SyncRunRepository.SyncRun;
import tracker.application.ports.SyncRunRepository;
import tracker.application.settings.TrackerSettings;
import tracker.application.settings.TrackerSettings.FieldMapping;
import tracker.domain.Anken;
import tracker.domain.EventField;
import tracker.domain.Issue;
import tracker.domain.IssueEvent;
import tracker.domain.IssueKind;
import tracker.domain.Member;
import tracker.domain.MemberIds;
import tracker.domain.Permission;
import tracker.domain.Status;
import tracker.domain.Text;
import tracker.domain.Worklog;

/**
 * Copies the tracked epics from Jira into the database. Everything is read from Jira first; the changes are then
 * written in one short transaction, so a slow Jira never holds the database's write lock.
 */
@Service
public class SyncService {
    private static final Logger log = LoggerFactory.getLogger(SyncService.class);
    /** Incremental syncs re-read what changed a little before the last good run started. */
    static final Duration INCREMENTAL_MARGIN = Duration.ofMinutes(5);
    public static final Map<String, Status> CATEGORY_STATUS = Map.of(
            "new", Status.NYS, "indeterminate", Status.WIP, "done", Status.CLOSED);

    /** Jira returned nothing for epics that already have issues here: kept the data rather than wiping it. */
    public static class EmptySyncException extends RuntimeException {
        EmptySyncException(String message) {
            super(message);
        }
    }

    /** @param status ok | failed */
    public record SyncResult(int runId, String status, int issues, @Nullable String error) {
    }

    private record Snapshot(IssueSnapshot issue, FieldMapping fields) {
        static Snapshot newer(Snapshot old, Snapshot refreshed) {
            String a = old.issue.updated();
            String b = refreshed.issue.updated();
            return Text.hasText(a) && Text.hasText(b) && Instant.parse(a).isAfter(Instant.parse(b)) ? old : refreshed;
        }
    }

    private record Fetched(List<EpicSnapshot> epics, List<Snapshot> issues) {
    }

    /** One sync at a time (scheduler, Sync button, settings changes). */
    private final ReentrantLock running = new ReentrantLock();
    private final ReentrantLock refreshReads = new ReentrantLock();
    private final ReentrantLock refreshing = new ReentrantLock();

    /** Each read observes overlapping commits until it applies. Guarded by refreshing. */
    private static final class FetchWindow {
        final Map<String, Snapshot> refreshed = new LinkedHashMap<>();
        final Set<String> removed = new HashSet<>();
        final Map<String, EpicSnapshot> imported = new HashMap<>();
        final Set<String> complete = new HashSet<>();
    }

    private final Set<FetchWindow> windows = new HashSet<>();
    private final ReentrantLock onboarding = new ReentrantLock();
    private final JiraReader reader;
    private final SettingsRepository settings;
    private final MemberRepository members;
    private final IssueRepository issues;
    private final AnkenRepository anken;
    private final SyncRunRepository runs;
    private final TransactionTemplate tx;
    private final Clock clock;

    public SyncService(JiraReader reader, SettingsRepository settings, MemberRepository members, IssueRepository issues,
                       AnkenRepository anken, SyncRunRepository runs, TransactionTemplate tx, Clock clock) {
        this.reader = reader;
        this.settings = settings;
        this.members = members;
        this.issues = issues;
        this.anken = anken;
        this.runs = runs;
        this.tx = tx;
        this.clock = clock;
    }

    /** Syncs all issues of the tracked epics ({@code full}) or those changed since the last good sync. */
    public SyncResult run(boolean full) {
        return run(true, full, Set.of());
    }

    SyncResult run(boolean global, boolean full, Set<String> selected) {
        requireNoTransaction();
        running.lock();
        try {
            Optional<SyncRun> lastOk = runs.findLatestOk();
            int runId = runs.start(full, global, Instant.now(clock));
            long started = System.nanoTime();
            JiraRequestStats stats = new JiraRequestStats();
            SyncResult result;
            try {
                Instant since = full ? null : lastOk.map(r -> r.startedAt().minus(INCREMENTAL_MARGIN)).orElse(null);
                int n = importIssues(reader.measured(stats), since, global, full, selected);
                result = new SyncResult(runId, "ok", n, null);
            } catch (RuntimeException | Error e) { // also close the running row before propagating an Error
                String error = e.getClass().getSimpleName() + ": " + e.getMessage();
                log.warn("sync {} failed: {}", runId, error);
                result = new SyncResult(runId, "failed", 0, error);
                if (e instanceof Error errorCause) {
                    finish(result, global, full, started, stats.snapshot());
                    throw errorCause;
                }
            }
            finish(result, global, full, started, stats.snapshot());
            return result;
        } finally {
            running.unlock();
        }
    }

    private void finish(SyncResult result, boolean global, boolean full, long started, JiraRequestStats.Snapshot stats) {
        long durationMs = Duration.ofNanos(System.nanoTime() - started).toMillis();
        runs.finish(result.runId(), Instant.now(clock), result.status(), result.issues(), result.error(), durationMs, stats);
        log.info("sync runId={} global={} full={} status={} issues={} durationMs={} requests={} retries={} 429={} 5xx={} timeouts={}",
                result.runId(), global, full, result.status(), result.issues(), durationMs, stats.requests(), stats.retries(),
                stats.rateLimited(), stats.serverErrors(), stats.timeouts());
    }

    private int importIssues(JiraReader source, @Nullable Instant since, boolean global, boolean full, Set<String> selected) {
        FetchWindow window = new FetchWindow();
        TrackerSettings start = begin(window);
        try {
            List<String> epics = start.jira.epics.stream().filter(k -> global || selected.contains(k)).toList();
            List<String> complete = epics.stream().filter(k -> full || selected.contains(k)).toList();
            List<String> partial = epics.stream().filter(k -> !complete.contains(k)).toList();
            Fetched fetched = fetch(source, complete, null, start.fieldMapping);
            Fetched incremental = fetch(source, partial, since, start.fieldMapping);
            refreshing.lock();
            try {
                FetchWindow committed = new FetchWindow();
                tx.executeWithoutResult(status -> {
                    TrackerSettings s = settings.load();
                    apply(s, complete, fetched, true, window, committed);
                    apply(s, partial, incremental, false, window, committed);
                    if (start.syncRevision == s.syncRevision) {
                        s.pendingEpics.removeAll(complete.stream().filter(k -> !window.removed.contains(k)).toList());
                        if (global && full) {
                            s.pendingFull = false;
                        }
                    }
                    settings.save(s);
                });
                publish(window, committed);
                return committed.refreshed.size();
            } finally {
                refreshing.unlock();
            }
        } finally {
            end(window);
        }
    }

    private TrackerSettings begin(FetchWindow window) {
        refreshing.lock();
        try {
            TrackerSettings start = settings.load();
            windows.add(window);
            return start;
        } finally {
            refreshing.unlock();
        }
    }

    /** Only publish successful commits. Incremental reads contribute rows but never declare a whole epic complete. */
    private void publish(FetchWindow source, FetchWindow committed) {
        for (FetchWindow other : windows) {
            if (other != source) {
                other.imported.putAll(committed.imported);
                other.complete.addAll(committed.complete);
                committed.refreshed.forEach((key, item) -> other.refreshed.merge(key, item, Snapshot::newer));
            }
        }
    }

    private void end(FetchWindow window) {
        localChange(() -> windows.remove(window));
    }

    /** Called under the local change lock. A subsequent re-add needs its own initial read. */
    public void removed(String key) {
        windows.forEach(w -> w.removed.add(key));
    }

    /** Onboarding waits for this epic alone. Keep ticket refreshes free during the Jira search. */
    public void importEpic(String key) {
        requireNoTransaction();
        onboarding.lock();
        FetchWindow window = new FetchWindow();
        try {
            TrackerSettings start = begin(window);
            if (!start.pendingEpics.contains(key)) {
                return;
            }
            List<String> scope = List.of(key);
            Fetched fetched = fetch(reader, scope, null, start.fieldMapping);
            refreshing.lock();
            try {
                FetchWindow committed = new FetchWindow();
                tx.executeWithoutResult(status -> {
                    TrackerSettings s = settings.load();
                    if (!s.jira.epics.contains(key) || window.removed.contains(key)) {
                        throw new JiraError(key + " is no longer tracked");
                    }
                    apply(s, scope, fetched, true, window, committed);
                    s.pendingEpics.remove(key);
                    settings.save(s);
                });
                publish(window, committed);
            } finally {
                refreshing.unlock();
            }
        } finally {
            end(window);
            onboarding.unlock();
        }
    }

    private static JiraReader readerFor(JiraReader reader, FieldMapping fm) {
        return reader.withFields(java.util.stream.Stream.of(fm.plannedStart, fm.plannedEnd, fm.effort, fm.remaining)
                .filter(Text::hasText).distinct().toList());
    }

    /** Re-reads specific issues after writing them to Jira; keys Jira no longer has are skipped. */
    public void refresh(List<String> keys) {
        requireNoTransaction();
        refreshReads.lock();
        FetchWindow window = new FetchWindow();
        try {
            FieldMapping fields = begin(window).fieldMapping;
            JiraReader source = readerFor(reader, fields);
            List<Snapshot> snaps = keys.stream().map(source::findIssue).flatMap(Optional::stream)
                    .map(i -> new Snapshot(i, fields)).toList();
            refreshing.lock();
            try {
                // A bulk or onboarding import could have committed while these keys were being read.
                FetchWindow committed = new FetchWindow();
                for (Snapshot snap : snaps) {
                    String key = snap.issue.key();
                    Snapshot concurrent = window.refreshed.get(key);
                    committed.refreshed.put(key, concurrent == null ? snap : Snapshot.newer(concurrent, snap));
                }
                tx.executeWithoutResult(status -> {
                    TrackerSettings s = settings.load();
                    List<String> epics = s.jira.epics.stream().filter(k -> !window.removed.contains(k)).toList();
                    Set<String> saved = saveIssues(s, epics, new ArrayList<>(committed.refreshed.values()), null);
                    committed.refreshed.keySet().retainAll(saved);
                });
                publish(window, committed);
            } finally {
                refreshing.unlock();
            }
        } finally {
            end(window);
            refreshReads.unlock();
        }
    }

    /** Serialize a local settings transaction with final application of Jira reads. */
    public void localChange(Runnable change) {
        refreshing.lock();
        try {
            change.run();
        } finally {
            refreshing.unlock();
        }
    }

    /** Syncs read Jira for seconds; inside a transaction they would hold the database's write lock that long. */
    private static void requireNoTransaction() {
        if (TransactionSynchronizationManager.isActualTransactionActive()) {
            throw new IllegalStateException("Sync must not run inside a transaction");
        }
    }

    private Fetched fetch(JiraReader source, List<String> epics, @Nullable Instant since, FieldMapping fields) {
        if (epics.isEmpty()) {
            return new Fetched(List.of(), List.of());
        }
        JiraReader reader = readerFor(source, fields);
        List<EpicSnapshot> found = epics.stream().map(reader::findEpic).flatMap(Optional::stream).toList();
        // Jira can give an issue another parent and leave its update time: the parents stored here find those too
        List<IssueSnapshot> read = since == null ? reader.search(epics, null) : reader.changes(epics, since, issues.parentsOf(epics));
        return new Fetched(found, read.stream().map(i -> new Snapshot(i, fields)).toList());
    }

    private void apply(TrackerSettings s, List<String> requested, Fetched fetched, boolean full,
                       FetchWindow window, FetchWindow committed) {
        List<String> epics = requested.stream().filter(s.jira.epics::contains).filter(k -> !window.removed.contains(k)).toList();
        if (epics.isEmpty()) {
            return;
        }
        if (full) {
            committed.complete.addAll(epics);
        }
        for (String key : epics) {
            EpicSnapshot e = window.imported.get(key);
            if (e == null) {
                e = fetched.epics.stream().filter(item -> item.key().equals(key)).findFirst().orElse(null);
            }
            if (e == null) {
                continue; // Missing metadata does not invalidate the issue search.
            }
            committed.imported.put(key, e);
            anken.save(new Anken(e.key(), e.project(), e.summary(), e.dueDate(), e.statusName() == null && e.statusCategory() == null
                    ? null : status(s, e.statusName(), e.statusCategory()).value()));
        }
        List<Issue> stored = issues.findByEpics(epics);
        Map<String, String> parentEpics = new HashMap<>();
        stored.stream().filter(i -> i.kind() == IssueKind.PARENT).forEach(i -> parentEpics.put(i.key(), i.epicKey()));
        for (Snapshot item : fetched.issues) {
            if (epics.contains(item.issue.parentKey())) {
                parentEpics.put(item.issue.key(), item.issue.parentKey());
            }
        }
        Map<String, Snapshot> merged = new LinkedHashMap<>();
        for (Snapshot item : fetched.issues) {
            String parent = item.issue.parentKey();
            String epic = epics.contains(parent) ? parent : parentEpics.get(parent);
            if (epic != null && (!window.complete.contains(epic) || window.refreshed.containsKey(item.issue.key()))) {
                merged.put(item.issue.key(), item);
            }
        }
        // Only the original search can authorize deletion. A concurrent write cannot turn an empty search into a good one.
        if (full && merged.isEmpty() && stored.stream().anyMatch(i -> !window.complete.contains(i.epicKey()))) {
            throw new EmptySyncException("Jira returned no issues for the tracked epics; kept the existing data "
                    + "(check the service account's access)");
        }
        for (Snapshot item : window.refreshed.values()) {
            if (epics.contains(item.issue.parentKey())) {
                parentEpics.put(item.issue.key(), item.issue.parentKey());
            }
        }
        for (Snapshot item : window.refreshed.values()) {
            String parent = item.issue.parentKey();
            if (epics.contains(parent) || parentEpics.containsKey(parent)) {
                merged.merge(item.issue.key(), item, Snapshot::newer);
            }
        }
        Set<String> saved = saveIssues(s, epics, new ArrayList<>(merged.values()), stored);
        merged.keySet().retainAll(saved);
        if (full) {
            issues.deleteAll(stored.stream().map(Issue::key).filter(k -> !merged.containsKey(k)).toList());
        }
        committed.refreshed.putAll(merged);
    }

    private Set<String> saveIssues(TrackerSettings s, List<String> epics, List<Snapshot> snaps, @Nullable List<Issue> stored) {
        if (snaps.isEmpty()) {
            return Set.of();
        }
        snaps.forEach(i -> s.statusMapping.seen.put(i.issue.statusName(), i.issue.statusCategory()));
        Mapper mapper = new Mapper(s, epics);
        List<Snapshot> ordered = new ArrayList<>(snaps);
        ordered.sort(Comparator.comparing(i -> !mapper.isPhaseParent(i.issue)));
        Map<String, Issue> parents = new HashMap<>();
        if (stored != null) {
            stored.stream().filter(i -> i.kind() == IssueKind.PARENT).forEach(i -> parents.put(i.key(), i));
        }
        Set<String> changed = new HashSet<>();
        Set<String> saved = new HashSet<>();
        for (Snapshot item : ordered) {
            IssueSnapshot snap = item.issue;
            Issue parent = mapper.isPhaseParent(snap) || snap.parentKey() == null ? null :
                    parents.computeIfAbsent(snap.parentKey(), key -> issues.findByKey(key).orElse(null));
            if (!mapper.isPhaseParent(snap) && (parent == null || parent.kind() != IssueKind.PARENT
                    || !mapper.epics.contains(parent.epicKey()))) {
                continue;
            }
            Issue i = mapper.issue(snap, parent, item.fields);
            if (i.kind() == IssueKind.PARENT) {
                Issue old = stored == null ? issues.findByKey(i.key()).orElse(null) : parents.get(i.key());
                parents.put(i.key(), i);
                if (old != null && (!old.summary().equals(i.summary()) || !old.phase().equals(i.phase())
                        || !old.epicKey().equals(i.epicKey()))) {
                    changed.add(i.key());
                }
            }
            issues.save(i);
            saved.add(i.key());
        }
        if (!changed.isEmpty()) {
            List<Issue> children = stored != null ? stored : issues.findByEpics(
                    changed.stream().map(k -> parents.get(k).epicKey()).distinct().toList());
            for (Issue child : children) {
                if (!saved.contains(child.key()) && changed.contains(child.parentKey())) {
                    Issue updated = mapper.classification.derive(child, parents.get(child.parentKey()));
                    if (!updated.equals(child)) {
                        issues.updateClassification(updated);
                    }
                }
            }
        }
        return saved;
    }

    /** Effective status of a Jira status: the admin's mapping, else its category. */
    public static Status status(TrackerSettings s, @Nullable String name, @Nullable String category) {
        String key = name == null ? "" : name;
        String mapped = s.statusMapping.byName.get(key);
        if (Text.hasText(mapped)) {
            return Status.of(mapped);
        }
        String cat = Text.hasText(category) ? category : s.statusMapping.seen.get(key);
        return CATEGORY_STATUS.getOrDefault(cat == null ? "" : cat, Status.WIP);
    }

    /** Turns snapshots into domain issues for one sync, creating members for accounts not seen before. */
    private final class Mapper {
        final TrackerSettings s;
        final Set<String> epics;
        final IssueClassification classification;
        final Map<String, Member> byAccount = new HashMap<>();
        final Set<String> ids = new HashSet<>();

        Mapper(TrackerSettings settings, List<String> epics) {
            this.s = settings;
            classification = new IssueClassification(s);
            this.epics = new HashSet<>(epics);
            for (Member m : members.findAll()) {
                if (Text.hasText(m.jiraAccountId())) {
                    byAccount.put(m.jiraAccountId(), m);
                }
                ids.add(m.id());
            }
        }

        boolean isPhaseParent(IssueSnapshot snap) {
            return snap.parentKey() != null && epics.contains(snap.parentKey());
        }

        @Nullable String member(@Nullable UserSnapshot user) {
            return user != null ? memberOf(user) : null;
        }

        String memberOf(UserSnapshot user) {
            Member m = byAccount.get(user.accountId());
            if (m == null) {
                Member linked = Text.hasText(user.email()) ? members.findByEmail(user.email()).orElse(null) : null;
                if (linked != null && linked.jiraAccountId() == null) {
                    m = new Member(linked.id(), linked.name(), linked.fullName(), linked.role(), linked.country(), linked.color(),
                            linked.email(), linked.permission(), linked.external(), user.accountId());
                } else {
                    String id = MemberIds.newId(MemberIds.slugify(user.displayName()), ids);
                    m = new Member(id, user.displayName(), user.displayName(), null, s.defaultCountry, MemberIds.color(id), user.email(),
                            Permission.USER, false, user.accountId());
                }
                members.save(m);
                byAccount.put(user.accountId(), m);
                ids.add(m.id());
            }
            return m.id();
        }

        @Nullable String statusValue(@Nullable String name) {
            return Text.hasText(name) ? status(s, name, null).value() : null;
        }

        /** An Original or Remaining Estimate change in hours; a blank side is null, and a change Jira wrote as no number is left out. */
        static Optional<IssueEvent> hoursEvent(ChangeSnapshot c, EventField field, String fieldId) {
            try {
                return Optional.of(new IssueEvent(c.at(), field, hoursText(c.fromValue(), fieldId), hoursText(c.toValue(), fieldId)));
            } catch (NumberFormatException e) {
                return Optional.empty();
            }
        }

        private static @Nullable String hoursText(@Nullable String raw, String fieldId) {
            return Text.hasText(raw) ? String.valueOf(JiraValues.hours(Double.parseDouble(raw.strip()), fieldId)) : null;
        }

        Issue issue(IssueSnapshot snap, @Nullable Issue parent, FieldMapping fm) {
            boolean isParent = isPhaseParent(snap);
            String assigneeId = member(snap.assignee());
            List<Worklog> worklogs = snap.worklogs().stream()
                    .map((WorklogSnapshot w) -> new Worklog(w.date(), memberOf(w.author()), w.hours(), w.comment(), Text.hasText(w.entered()) ? w.entered() : null)).toList();
            List<IssueEvent> events = new ArrayList<>();
            for (ChangeSnapshot c : snap.changes()) {
                if (c.field().equals("assignee")) {
                    events.add(new IssueEvent(c.at(), EventField.ASSIGNEE, member(c.fromUser()), member(c.toUser())));
                } else if (c.field().equals("status")) {
                    events.add(new IssueEvent(c.at(), EventField.STATUS, statusValue(c.fromValue()), statusValue(c.toValue())));
                } else if (c.field().equals("field:" + fm.effort)) {
                    hoursEvent(c, EventField.ESTIMATE, fm.effort).ifPresent(events::add);
                } else if (c.field().equals("field:" + fm.remaining)) {
                    hoursEvent(c, EventField.REMAINING, fm.remaining).ifPresent(events::add);
                }
            }
            // the first reporter: the one before the first reporter change, else the current one
            String reporterId = snap.changes().stream().filter(c -> c.field().equals("reporter")).findFirst()
                    .map(c -> c.fromUser() != null ? member(c.fromUser()) : member(c.toUser())).orElseGet(() -> member(snap.reporter()));
            Double hours = JiraValues.hours(snap.fields().get(fm.effort), fm.effort);
            Double remaining = JiraValues.hours(snap.fields().get(fm.remaining), fm.remaining);
            return classification.derive(new Issue(
                    snap.key(), snap.project(),
                    isParent ? snap.parentKey() : (parent != null ? parent.epicKey() : ""),
                    snap.parentKey(), isParent ? IssueKind.PARENT : IssueKind.SUBTASK, snap.summary(),
                    "",
                    status(s, snap.statusName(), snap.statusCategory()), assigneeId,
                    JiraValues.date(snap.fields().get(fm.plannedStart)), JiraValues.date(snap.fields().get(fm.plannedEnd)),
                    hours != null ? hours : 0,
                    remaining != null ? remaining : hours != null ? hours : 0, snap.created(), snap.statusName(), null, null, null, worklogs, events, reporterId,
                    snap.labels()), parent);
        }
    }
}
