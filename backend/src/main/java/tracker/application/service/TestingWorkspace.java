package tracker.application.service;

import java.nio.file.attribute.FileTime;
import java.util.Collections;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;

import tracker.application.ports.TestWorkbooks.Read;

/** The last Load of each anken's folder, kept in memory until the next Load (R3: shown first, uploaded on request). */
@Component
public class TestingWorkspace {
    /** @param read null on read failure; @param error a read failure or a missing mapping requiring Check */
    public record Loaded(@Nullable Read read, @Nullable String error) {
    }

    /** @param files by name (the path inside the folder, "/"-separated) */
    public record Preview(String path, String loadedAt, Map<String, Loaded> files, Map<String, FileTime> modified, UUID generation,
                          @Nullable String unreadableFolder) {
        public Preview(String path, String loadedAt, Map<String, Loaded> files) {
            this(path, loadedAt, files, Map.of(), UUID.randomUUID(), null);
        }

        public Preview {
            var sorted = new TreeMap<String, Loaded>(NAME_ORDER);
            sorted.putAll(files);
            files = Collections.unmodifiableMap(sorted);
            modified = Map.copyOf(modified);
        }
    }

    /** Files by name, case aside first, as a person reads a folder. */
    public static final java.util.Comparator<String> NAME_ORDER = String.CASE_INSENSITIVE_ORDER.thenComparing(java.util.Comparator.naturalOrder());

    private final Map<String, Preview> previews = new ConcurrentHashMap<>();

    public @Nullable Preview get(String epic) {
        return previews.get(epic);
    }

    public void publish(String epic, @Nullable Preview previous, Preview p) {
        previews.compute(epic, (key, current) -> current == previous ? p : current);
    }

    public void drop(String epic) {
        previews.remove(epic);
    }

    /** Replaces one file of the preview, after a write to it. */
    public void update(String epic, Preview expected, String name, Loaded loaded) {
        previews.computeIfPresent(epic, (k, p) -> {
            if (!p.generation().equals(expected.generation())) return p;
            Map<String, Loaded> files = new java.util.HashMap<>(p.files());
            files.put(name, loaded);
            return new Preview(p.path(), p.loadedAt(), files, p.modified(), p.generation(), p.unreadableFolder());
        });
    }
}
