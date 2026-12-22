package tracker.domain.testing;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.jspecify.annotations.Nullable;

import com.fasterxml.jackson.databind.JsonNode;

import tracker.domain.RuleError;

/**
 * The result statuses of a test case (config {@code result_status}), as in {@code test-management}: a Result cell maps onto a
 * status by its {@code match} words (case-insensitive), a blank cell onto the {@code empty} status, an unknown one onto the
 * {@code fallback}; a {@code derive} status is its source status once a condition holds (Cancel without a PIC is OOS).
 */
public final class ResultStatuses {
    public static final List<String> TONES = List.of("success", "danger", "warn", "neutral", "muted");
    private static final Set<String> CONDITIONS = Set.of("no_pic");

    public record Derive(String from, String when) {
    }

    public record Status(String key, String label, List<String> match, String tone, boolean empty, boolean fallback,
                         boolean executed, boolean remaining, boolean issue, boolean review, boolean excluded,
                         @Nullable Derive derive) {
    }

    private final List<Status> statuses;
    private final List<String> needsReason;
    private final Map<String, String> lookup;
    private final Map<String, Status> byKey;
    private final Map<String, Status> derivedFrom;
    private final String emptyKey;
    private final String fallbackKey;
    private final Set<String> remaining;
    private final String json;
    private final boolean showTotalItem;

    private ResultStatuses(List<Status> statuses, List<String> needsReason, Map<String, String> lookup, String json,
                           boolean showTotalItem) {
        this.showTotalItem = showTotalItem;
        this.statuses = List.copyOf(statuses);
        this.needsReason = List.copyOf(needsReason);
        this.lookup = Map.copyOf(lookup);
        this.json = json;
        Map<String, Status> keys = new HashMap<>();
        Map<String, Status> derived = new HashMap<>();
        String empty = null;
        String fallback = null;
        Set<String> rest = new LinkedHashSet<>();
        for (Status s : statuses) {
            keys.put(s.key(), s);
            if (s.derive() != null) derived.put(s.derive().from(), s);
            if (s.empty()) empty = s.key();
            if (s.fallback()) fallback = s.key();
            if (s.remaining() || s.empty()) rest.add(s.key());
        }
        this.byKey = Map.copyOf(keys);
        this.derivedFrom = Map.copyOf(derived);
        this.emptyKey = empty;
        this.fallbackKey = fallback;
        this.remaining = Set.copyOf(rest);
    }

    public static ResultStatuses parse(String json) {
        String src = "result_status";
        JsonNode root = Json.object(json, src);
        List<JsonNode> entries = Json.list(root, "statuses", src);
        if (entries.isEmpty()) {
            throw new RuleError(src + ": 'statuses' must be a non-empty list");
        }
        List<Status> out = new ArrayList<>();
        Map<String, String> lookup = new HashMap<>();
        for (int i = 0; i < entries.size(); i++) {
            JsonNode e = entries.get(i);
            if (!e.isObject()) {
                throw new RuleError(src + ": statuses[" + i + "] must be an object");
            }
            String key = Json.text(e, "key", src + ": statuses[" + i + "]");
            if (out.stream().anyMatch(s -> s.key().equals(key))) {
                throw new RuleError(src + ": duplicate status key '" + key + "'");
            }
            String tone = Json.textOr(e, "tone", "neutral");
            if (!TONES.contains(tone)) {
                throw new RuleError(src + ": status '" + key + "' has unknown tone '" + tone + "'; expected one of "
                        + String.join(", ", TONES));
            }
            List<String> match = Json.words(e, "match", src + ": status '" + key + "'");
            for (String m : match) {
                String token = Json.fold(m);
                String had = lookup.putIfAbsent(token, key);
                if (had != null) {
                    throw new RuleError(src + ": result '" + m + "' is matched by both '" + had + "' and '" + key + "'");
                }
            }
            Derive derive = null;
            JsonNode d = e.get("derive");
            if (d != null && !d.isNull()) {
                if (!d.isObject()) {
                    throw new RuleError(src + ": status '" + key + "' has a 'derive' that is not an object");
                }
                if (!match.isEmpty() || Json.flag(e, "empty") || Json.flag(e, "fallback")) {
                    throw new RuleError(src + ": derived status '" + key
                            + "' cannot also set 'match', 'empty' or 'fallback'; it is never read off a result cell");
                }
                String when = Json.textOr(d, "when", "");
                if (!CONDITIONS.contains(when)) {
                    throw new RuleError(src + ": status '" + key + "' derives on unknown condition '" + when
                            + "'; expected one of " + String.join(", ", CONDITIONS));
                }
                derive = new Derive(Json.text(d, "from", src + ": derived status '" + key + "'"), when);
            }
            out.add(new Status(key, Json.textOr(e, "label", key), match, tone, Json.flag(e, "empty"), Json.flag(e, "fallback"),
                    Json.flag(e, "executed"), Json.flag(e, "remaining"), Json.flag(e, "issue"), Json.flag(e, "review"),
                    Json.flag(e, "excluded"), derive));
        }
        List<String> empties = out.stream().filter(Status::empty).map(Status::key).toList();
        if (empties.size() != 1) {
            throw new RuleError(src + ": exactly one status must set \"empty\": true, got " + empties);
        }
        List<String> fallbacks = out.stream().filter(Status::fallback).map(Status::key).toList();
        if (fallbacks.size() != 1) {
            throw new RuleError(src + ": exactly one status must set \"fallback\": true, got " + fallbacks);
        }
        Set<String> known = new LinkedHashSet<>();
        out.forEach(s -> known.add(s.key()));
        Set<String> derivedKeys = new LinkedHashSet<>();
        out.stream().filter(s -> s.derive() != null).forEach(s -> derivedKeys.add(s.key()));
        Set<String> sources = new LinkedHashSet<>();
        for (Status s : out) {
            if (s.derive() == null) continue;
            String from = s.derive().from();
            if (!known.contains(from)) {
                throw new RuleError(src + ": status '" + s.key() + "' derives from unknown status '" + from + "'");
            }
            if (derivedKeys.contains(from)) {
                throw new RuleError(src + ": status '" + s.key() + "' derives from '" + from
                        + "', which is itself derived; a status may only be one step away from a result");
            }
            if (!sources.add(from)) {
                throw new RuleError(src + ": two statuses derive from '" + from + "'");
            }
        }
        List<String> needsReason = Json.words(root, "needs_reason", src);
        for (String k : needsReason) {
            if (!known.contains(k)) {
                throw new RuleError(src + ": 'needs_reason' names unknown status '" + k + "'");
            }
            if (out.stream().anyMatch(s -> s.key().equals(k) && s.excluded())) {
                throw new RuleError(src + ": 'needs_reason' names excluded status '" + k
                        + "'; a case outside the plan owes nobody an explanation");
            }
        }
        for (Status s : out) {
            if (s.review() && s.excluded()) {
                throw new RuleError(src + ": status '" + s.key() + "' is both 'excluded' and 'review'");
            }
            if (s.remaining() && s.excluded()) {
                throw new RuleError(src + ": status '" + s.key() + "' is both 'remaining' and 'excluded'");
            }
            if (s.remaining() && s.executed()) {
                throw new RuleError(src + ": status '" + s.key() + "' is both 'remaining' and 'executed'");
            }
        }
        JsonNode show = root.get("show_total_item");
        if (show != null && !show.isNull() && !show.isBoolean()) {
            throw new RuleError(src + ": 'show_total_item' must be true or false");
        }
        return new ResultStatuses(out, needsReason, lookup, json, show == null || show.isNull() || show.booleanValue());
    }

    /** Summary shows the Total Item column (a test item: one row of a sheet, its cases on every device); on when not set. */
    public boolean showTotalItem() {
        return showTotalItem;
    }

    /** The status key of a case from its Result cell and its PIC. */
    public String classify(@Nullable String result, @Nullable String pic) {
        String text = result == null ? "" : result.strip();
        String key = text.isEmpty() ? emptyKey : lookup.getOrDefault(Json.fold(text), fallbackKey);
        Status derived = derivedFrom.get(key);
        if (derived != null && "no_pic".equals(derived.derive().when()) && (pic == null || pic.isBlank())) {
            return derived.key();
        }
        return key;
    }

    public List<Status> statuses() {
        return statuses;
    }

    public List<String> needsReason() {
        return needsReason;
    }

    public List<String> keys() {
        return statuses.stream().map(Status::key).toList();
    }

    public boolean known(String key) {
        return byKey.containsKey(key);
    }

    /** Not excluded: part of a total. */
    public boolean counted(String key) {
        Status s = byKey.get(key);
        return s != null && !s.excluded();
    }

    /** Still to run (R10): a {@code remaining} status or the empty one. */
    public boolean remaining(String key) {
        return remaining.contains(key);
    }

    /** Off the remaining pile (R11): counted and not remaining, Cancel with a PIC included. */
    public boolean worked(String key) {
        return counted(key) && !remaining(key);
    }

    /** Run, passed or failed (R12). */
    public boolean executed(String key) {
        Status s = byKey.get(key);
        return s != null && s.executed();
    }

    public boolean issue(String key) {
        Status s = byKey.get(key);
        return s != null && s.issue();
    }

    /**
     * An issue the Function matrix chip shows (2026-12-20): an {@code issue} status still executed or remaining (NG, Pending).
     * Cancel is neither, so it is not an issue on the chip.
     */
    public boolean openIssue(String key) {
        return issue(key) && (executed(key) || remaining(key));
    }

    /** The status {@code key} derives from (Cancel for OOS); the key itself when it derives from none. */
    public String source(String key) {
        Status s = byKey.get(key);
        return s != null && s.derive() != null ? s.derive().from() : key;
    }

    /**
     * A Cancel (2026-12-20): an {@code issue} status neither executed nor remaining, or a status derived from one (OOS, a Cancel
     * without a PIC). Clear results leaves its row as it is.
     */
    public boolean cancel(String key) {
        String source = source(key);
        return issue(source) && !executed(source) && !remaining(source);
    }

    public boolean review(String key) {
        Status s = byKey.get(key);
        return s != null && s.review();
    }

    public String json() {
        return json;
    }
}
