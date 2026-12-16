package tracker.domain.testing;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import org.jspecify.annotations.Nullable;

import com.fasterxml.jackson.databind.JsonNode;

import tracker.domain.RuleError;

/**
 * The scope groups of a test case (config {@code scope_groups}), as in {@code test-management}: a Scope cell maps onto a
 * group by its whole text (case-insensitive); an unknown scope lands in the fallback group, which is last and never counts.
 */
public final class ScopeGroups {
    public record Group(String key, String label, List<String> match, boolean excluded, boolean fallback) {
    }

    private final List<Group> groups;
    private final Map<String, String> lookup;
    private final String json;

    private ScopeGroups(List<Group> groups, Map<String, String> lookup, String json) {
        this.groups = List.copyOf(groups);
        this.lookup = Map.copyOf(lookup);
        this.json = json;
    }

    /** With no lookup entries every value resolves to the sole group. Keep the editable global JSON intact. */
    ScopeGroups asAll() {
        return new ScopeGroups(List.of(new Group("ALL", "All", List.of(), false, false)), Map.of(), json);
    }

    public static ScopeGroups parse(String json) {
        String src = "scope_groups";
        JsonNode root = Json.object(json, src);
        List<JsonNode> entries = Json.list(root, "groups", src);
        if (entries.isEmpty()) {
            throw new RuleError(src + ": 'groups' must be a non-empty list");
        }
        List<Group> groups = new ArrayList<>();
        Map<String, String> lookup = new HashMap<>();
        for (int i = 0; i < entries.size(); i++) {
            JsonNode e = entries.get(i);
            if (!e.isObject()) {
                throw new RuleError(src + ": groups[" + i + "] must be an object");
            }
            String key = Json.text(e, "key", src + ": groups[" + i + "]");
            if (groups.stream().anyMatch(g -> g.key().equals(key))) {
                throw new RuleError(src + ": duplicate scope group key '" + key + "'");
            }
            List<String> match = Json.words(e, "match", src + ": scope group '" + key + "'");
            if (match.isEmpty()) {
                throw new RuleError(src + ": scope group '" + key + "' needs a non-empty 'match' list");
            }
            for (String m : match) {
                String had = lookup.putIfAbsent(Json.fold(m), key);
                if (had != null) {
                    throw new RuleError(src + ": scope '" + m + "' is matched by both '" + had + "' and '" + key + "'");
                }
            }
            groups.add(new Group(key, Json.textOr(e, "label", key), match, Json.flag(e, "excluded"), false));
        }
        JsonNode fb = root.get("fallback");
        if (fb == null || !fb.isObject()) {
            throw new RuleError(src + ": 'fallback' must be an object naming the catch-all group");
        }
        String fbKey = Json.text(fb, "key", src + ": 'fallback'");
        if (groups.stream().anyMatch(g -> g.key().equals(fbKey))) {
            throw new RuleError(src + ": fallback key '" + fbKey + "' duplicates a configured group");
        }
        if (lookup.containsKey(Json.fold(fbKey))) {
            throw new RuleError(src + ": fallback '" + fbKey + "' is also a 'match' value");
        }
        if (groups.stream().allMatch(Group::excluded)) {
            throw new RuleError(src + ": at least one group other than the fallback must count toward the total");
        }
        groups.add(new Group(fbKey, Json.textOr(fb, "label", fbKey), List.of(), true, true));
        return new ScopeGroups(groups, lookup, json);
    }

    /** The group key of a Scope cell; the fallback for an unknown or blank one. */
    public String groupOf(@Nullable String scope) {
        String fallback = groups.get(groups.size() - 1).key();
        if (scope == null || scope.isBlank()) {
            return fallback;
        }
        return lookup.getOrDefault(Json.fold(scope), fallback);
    }

    public boolean excluded(String groupKey) {
        return groups.stream().filter(g -> g.key().equals(groupKey)).findFirst().map(Group::excluded).orElse(true);
    }

    /** In config order, the fallback last. */
    public List<Group> groups() {
        return groups;
    }

    public String json() {
        return json;
    }
}
