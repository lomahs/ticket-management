package tracker.domain.testing;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import org.jspecify.annotations.Nullable;

import com.fasterxml.jackson.databind.JsonNode;

import tracker.domain.RuleError;

/**
 * The device families (config {@code device_groups}), as in {@code test-management}: a device belongs to the first family one
 * of whose words it contains (case-insensitive); a device no family claims is its own family. The families' words also find
 * the device names above a sheet's header, so every family needs a word: a stored family without one still loads, finds no
 * device and is named by {@link #withoutWords()}, and cannot be saved again ({@link #requireWords()}).
 */
public final class DeviceFamilies {
    public record Family(String key, String label, List<String> match) {
    }

    private final List<Family> families;
    private final List<Map.Entry<String, String>> rules;
    private final String json;

    private DeviceFamilies(List<Family> families, List<Map.Entry<String, String>> rules, String json) {
        this.families = List.copyOf(families);
        this.rules = List.copyOf(rules);
        this.json = json;
    }

    public static DeviceFamilies parse(String json) {
        String src = "device_groups";
        JsonNode root = Json.object(json, src);
        List<JsonNode> entries = root.has("families") ? Json.list(root, "families", src) : List.of();
        List<Family> families = new ArrayList<>();
        List<Map.Entry<String, String>> rules = new ArrayList<>();
        for (int i = 0; i < entries.size(); i++) {
            JsonNode e = entries.get(i);
            if (!e.isObject()) {
                throw new RuleError(src + ": families[" + i + "] must be an object");
            }
            String key = Json.text(e, "key", src + ": families[" + i + "]");
            if (families.stream().anyMatch(f -> f.key().equals(key))) {
                throw new RuleError(src + ": duplicate device family key '" + key + "'");
            }
            List<String> match = e.has("match") ? Json.words(e, "match", src + ": device family '" + key + "'") : List.of();
            for (String m : match) {
                String token = Json.fold(m);
                for (Map.Entry<String, String> r : rules) {
                    if (token.contains(r.getKey())) {
                        throw new RuleError(src + ": device family '" + key + "' matches '" + m + "', which is already matched by '"
                                + r.getValue() + "'; one of the two can never apply");
                    }
                }
                rules.add(Map.entry(token, key));
            }
            families.add(new Family(key, Json.textOr(e, "label", key), match));
        }
        return new DeviceFamilies(families, rules, json);
    }

    public String familyOf(@Nullable String device) {
        String name = device == null ? "" : device.strip();
        String folded = Json.fold(name);
        for (Map.Entry<String, String> r : rules) {
            if (folded.contains(r.getKey())) {
                return r.getValue();
            }
        }
        return name;
    }

    /** A cell that names a device by one of the families' words. */
    public boolean isDevice(String text) {
        String folded = Json.fold(text);
        return rules.stream().anyMatch(r -> folded.contains(r.getKey()));
    }

    /** The keys of the families that have no word: they find no device until a word is added. */
    public List<String> withoutWords() {
        return families.stream().filter(f -> f.match().isEmpty()).map(Family::key).toList();
    }

    /** Refuses families without a word, which could find no device: used when the families are saved. */
    public DeviceFamilies requireWords() {
        List<String> empty = withoutWords();
        if (!empty.isEmpty()) {
            throw new RuleError("device_groups: every device family needs at least one word; add one to "
                    + String.join(", ", empty.stream().map(k -> "'" + k + "'").toList()));
        }
        return this;
    }

    /** Every word of the families, in their order. */
    public List<String> words() {
        return families.stream().flatMap(f -> f.match().stream()).toList();
    }

    public List<Family> families() {
        return families;
    }

    public String json() {
        return json;
    }
}
