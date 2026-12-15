package tracker.domain.testing;

import java.util.ArrayList;
import java.util.List;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import tracker.domain.RuleError;

/** Reading the testing configs: a JSON object, its lists of words and its flags, every fault a {@link RuleError}. */
final class Json {
    private static final ObjectMapper MAPPER = new ObjectMapper();

    private Json() {
    }

    static JsonNode object(String json, String name) {
        JsonNode node;
        try {
            node = MAPPER.readTree(json);
        } catch (Exception e) {
            throw new RuleError(name + ": not valid JSON");
        }
        if (node == null || !node.isObject()) {
            throw new RuleError(name + ": must be a JSON object");
        }
        return node;
    }

    static List<JsonNode> list(JsonNode parent, String field, String where) {
        JsonNode n = parent.get(field);
        if (n == null || !n.isArray()) {
            throw new RuleError(where + ": '" + field + "' must be a list");
        }
        List<JsonNode> out = new ArrayList<>();
        n.forEach(out::add);
        return out;
    }

    /** A non-empty trimmed string, or a fault naming {@code where}. */
    static String text(JsonNode parent, String field, String where) {
        JsonNode n = parent.get(field);
        if (n == null || !n.isTextual() || n.asText().isBlank()) {
            throw new RuleError(where + " needs a non-empty '" + field + "'");
        }
        return n.asText().strip();
    }

    static String textOr(JsonNode parent, String field, String fallback) {
        JsonNode n = parent.get(field);
        return n != null && n.isTextual() && !n.asText().isBlank() ? n.asText().strip() : fallback;
    }

    static boolean flag(JsonNode parent, String field) {
        JsonNode n = parent.get(field);
        return n != null && n.asBoolean(false);
    }

    /** The words of {@code field}, trimmed; an absent field is no words, a blank word a fault. */
    static List<String> words(JsonNode parent, String field, String where) {
        JsonNode n = parent.get(field);
        if (n == null || n.isNull()) {
            return List.of();
        }
        if (!n.isArray()) {
            throw new RuleError(where + ": '" + field + "' must be a list");
        }
        List<String> out = new ArrayList<>();
        for (JsonNode w : n) {
            if (!w.isTextual() || w.asText().isBlank()) {
                throw new RuleError(where + " has an empty '" + field + "' value");
            }
            out.add(w.asText().strip());
        }
        return out;
    }

    static String fold(String s) {
        return s.strip().toLowerCase(java.util.Locale.ROOT);
    }
}
