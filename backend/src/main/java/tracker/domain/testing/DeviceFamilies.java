package tracker.domain.testing;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import org.jspecify.annotations.Nullable;

import com.fasterxml.jackson.databind.JsonNode;

import tracker.domain.RuleError;

/**
 * The device families (config {@code device_groups}), as in {@code test-management}: a device belongs to the first family one
 * of whose words it contains (case-insensitive). One family may have no words: it takes every device no other family claims,
 * whatever its place in the list. Without it, a device no family claims is its own family. The families' words also find
 * the device names above a sheet's header.
 */
public final class DeviceFamilies {
    public record Family(String key, String label, List<String> match) {
    }

    private final List<Family> families;
    private final List<Map.Entry<String, String>> rules;
    private final @Nullable String other;
    private final String json;

    private DeviceFamilies(List<Family> families, List<Map.Entry<String, String>> rules, @Nullable String other, String json) {
        this.families = List.copyOf(families);
        this.rules = List.copyOf(rules);
        this.other = other;
        this.json = json;
    }

    public static DeviceFamilies parse(String json) {
        String src = "device_groups";
        JsonNode root = Json.object(json, src);
        List<JsonNode> entries = root.has("families") ? Json.list(root, "families", src) : List.of();
        List<Family> families = new ArrayList<>();
        List<Map.Entry<String, String>> rules = new ArrayList<>();
        String other = null;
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
            if (match.isEmpty()) {
                if (other != null) {
                    throw new RuleError(src + ": device families '" + other + "' and '" + key
                            + "' both have no words; only one family can take every other device");
                }
                other = key;
            }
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
        return new DeviceFamilies(families, rules, other, json);
    }

    public String familyOf(@Nullable String device) {
        String name = device == null ? "" : device.strip();
        String folded = Json.fold(name);
        for (Map.Entry<String, String> r : rules) {
            if (folded.contains(r.getKey())) {
                return r.getValue();
            }
        }
        return other != null ? other : name;
    }

    /** A cell that names a device by one of the families' words. */
    public boolean isDevice(String text) {
        String folded = Json.fold(text);
        return rules.stream().anyMatch(r -> folded.contains(r.getKey()));
    }

    /** A family without words takes every other device, so a device no word matches is still a device. */
    public boolean takesOtherDevices() {
        return other != null;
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
