package tracker.domain.testing;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;

import org.jspecify.annotations.Nullable;

/** The four testing configs (R8) with the anken's scope setting applied. */
public record TestingConfig(ResultStatuses statuses, ScopeGroups scopes, DeviceFamilies devices, SheetLabels labels, boolean manageScope) {
    public static final String RESULT_STATUS = "result_status";
    public static final String SCOPE_GROUPS = "scope_groups";
    public static final String DEVICE_GROUPS = "device_groups";
    public static final String SHEET_LABELS = "sheet_labels";
    public static final List<String> NAMES = List.of(RESULT_STATUS, SCOPE_GROUPS, DEVICE_GROUPS, SHEET_LABELS);

    /** The shipped default of a config, as in {@code test-management}'s {@code config/}. */
    public static String defaultJson(String name) {
        if (!NAMES.contains(name)) {
            throw new IllegalArgumentException("Unknown testing config " + name);
        }
        try (InputStream in = TestingConfig.class.getResourceAsStream("/testing/" + name + ".json")) {
            if (in == null) {
                throw new IllegalStateException("Missing resource testing/" + name + ".json");
            }
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    public static TestingConfig defaults() {
        return of(Map.of());
    }

    /** The configs by name, a default where one is missing. */
    public static TestingConfig of(Map<String, String> stored) {
        return of(stored, true);
    }

    public static TestingConfig of(Map<String, String> stored, boolean manageScope) {
        ScopeGroups scopes = ScopeGroups.parse(value(stored, SCOPE_GROUPS));
        DeviceFamilies devices = DeviceFamilies.parse(value(stored, DEVICE_GROUPS));
        return new TestingConfig(
                ResultStatuses.parse(value(stored, RESULT_STATUS)),
                manageScope ? scopes : scopes.asAll(), devices,
                SheetLabels.parse(value(stored, SHEET_LABELS)).withDevices(devices), manageScope);
    }

    public static String value(Map<String, String> stored, String name) {
        return stored.containsKey(name) ? stored.get(name) : defaultJson(name);
    }

    public static boolean sameSetting(String name, @Nullable String a, @Nullable String b) {
        if (a == null || b == null) return a == null && b == null;
        return Json.object(a, name).equals(Json.object(b, name));
    }

    /** Validates {@code json} as the config {@code name}; a fault is a {@link tracker.domain.RuleError}. */
    public static void validate(String name, String json) {
        switch (name) {
            case RESULT_STATUS -> ResultStatuses.parse(json);
            case SCOPE_GROUPS -> ScopeGroups.parse(json);
            case DEVICE_GROUPS -> DeviceFamilies.parse(json).requireWords();
            case SHEET_LABELS -> SheetLabels.parse(json);
            default -> throw new IllegalArgumentException("Unknown testing config " + name);
        }
    }

    /** In Scope (R16): the status is not excluded and the scope's group is not excluded. */
    public boolean inScope(String statusKey, String scope) {
        return statuses.counted(statusKey) && !scopes.excluded(scopes.groupOf(scope));
    }
}
