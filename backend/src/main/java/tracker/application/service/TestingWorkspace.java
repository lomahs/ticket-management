package tracker.application.service;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;

import tracker.application.ports.TestWorkbooks.Read;

/** The last Load of each anken's folder, kept in memory until the next Load (R3: shown first, uploaded on request). */
@Component
public class TestingWorkspace {
    /** @param read null when the file could not be read; @param error why */
    public record Loaded(@Nullable Read read, @Nullable String error) {
    }

    /** @param files by name (the path inside the folder, "/"-separated) */
    public record Preview(String path, String loadedAt, Map<String, Loaded> files) {
    }

    /** Files by name, case aside first, as a person reads a folder. */
    public static final java.util.Comparator<String> NAME_ORDER = String.CASE_INSENSITIVE_ORDER.thenComparing(java.util.Comparator.naturalOrder());

    private final Map<String, Preview> previews = new ConcurrentHashMap<>();

    public @Nullable Preview get(String epic) {
        return previews.get(epic);
    }

    public void put(String epic, Preview p) {
        previews.put(epic, p);
    }

    public void drop(String epic) {
        previews.remove(epic);
    }

    /** Replaces one file of the preview, after a write to it. */
    public void update(String epic, String name, Loaded loaded) {
        previews.computeIfPresent(epic, (k, p) -> {
            Map<String, Loaded> files = new java.util.TreeMap<>(NAME_ORDER);
            files.putAll(p.files());
            files.put(name, loaded);
            return new Preview(p.path(), p.loadedAt(), files);
        });
    }
}
