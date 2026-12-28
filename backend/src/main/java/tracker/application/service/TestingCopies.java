package tracker.application.service;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.jspecify.annotations.Nullable;

import tracker.application.ports.TestingRepository.TestFile;
import tracker.application.service.TestingWorkspace.Preview;
import tracker.domain.testing.TestFileNames;

/** Resolve the single upload for each filename without collapsing the folder paths used for workbook actions. */
final class TestingCopies {
    private final Map<String, List<String>> paths = new HashMap<>();
    private final Map<String, String> previous = new HashMap<>();
    private final Comparator<String> priority;

    TestingCopies(@Nullable Preview preview, List<TestFile> uploads, Set<String> untracked) {
        uploads.forEach(f -> previous.put(TestFileNames.key(f.name()), f.name()));
        if (preview != null) {
            for (String path : preview.files().keySet()) {
                paths.computeIfAbsent(TestFileNames.key(path), k -> new ArrayList<>()).add(path);
            }
        }
        // An untracked path can carry the retained upload only if no tracked copy is present.
        priority = Comparator.comparing((String path) -> untracked.contains(path))
                .thenComparing(path -> !path.equals(previous.get(TestFileNames.key(path))))
                .thenComparing(path -> preview == null ? null : preview.modified().get(path),
                        Comparator.nullsLast(Comparator.reverseOrder()))
                .thenComparing(TestingWorkspace.NAME_ORDER);
        paths.values().forEach(group -> group.sort(priority));
    }

    String primary(String path) {
        List<String> group = paths.get(TestFileNames.key(path));
        return group == null ? path : group.getFirst();
    }

    List<String> others(String path) {
        List<String> group = paths.get(TestFileNames.key(path));
        if (group == null || group.size() == 1) return List.of();
        return group.stream().filter(other -> !other.equals(path)).toList();
    }

    /** Same ranking within an explicit selection. A single named copy always wins. */
    List<String> uploads(List<String> selected) {
        Map<String, String> chosen = new java.util.LinkedHashMap<>();
        for (String path : selected) {
            chosen.merge(TestFileNames.key(path), path, (a, b) -> priority.compare(a, b) <= 0 ? a : b);
        }
        return List.copyOf(chosen.values());
    }
}
