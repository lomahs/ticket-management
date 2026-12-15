package tracker.domain.testing;

import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

import org.jspecify.annotations.Nullable;

import tracker.domain.WorkStructure;

/** Which functions a test case file is linked to: the functions of an Execute Task, and the one its name suggests. */
public final class TestLinks {
    private static final Pattern EXECUTE = Pattern.compile("(?i)\\bexecute\\b");

    private TestLinks() {
    }

    /** A function a file can be linked to: its Task (by name), its name and the Task's phase. */
    public record Candidate(String task, String function, String phase) {
    }

    /** Whether a Task, by its name, is the Execute Task of a test phase: its sub-tasks run the tests (spec rule 5). */
    public static boolean isExecute(@Nullable String taskName) {
        return taskName != null && EXECUTE.matcher(taskName).find();
    }

    /**
     * The function a file name suggests (spec rule 6): the one whose name ends the file name, case and spacing aside; when
     * several do, the one whose phase is a word of the file name. Null unless exactly one is left, and for a Create file
     * (the word {@code Create} in its name): that one is cloned into the Execute file, which is the one tracked (rule 1).
     */
    public static @Nullable Candidate suggest(String fileName, List<Candidate> free) {
        String base = WorkStructure.normalise(fileName.replaceFirst("(?i)\\.xlsx?$", ""));
        if (hasWord(base, "create")) {
            return null;
        }
        List<Candidate> ends = free.stream().filter(c -> endsWithWord(base, WorkStructure.normalise(c.function()))).toList();
        if (ends.size() > 1) {
            ends = ends.stream().filter(c -> hasWord(base, c.phase().toLowerCase(Locale.ROOT))).toList();
        }
        return ends.size() == 1 ? ends.get(0) : null;
    }

    private static boolean endsWithWord(String s, String word) {
        if (word.isEmpty() || !s.endsWith(word)) {
            return false;
        }
        int at = s.length() - word.length();
        return at == 0 || !Character.isLetterOrDigit(s.charAt(at - 1));
    }

    private static boolean hasWord(String s, String word) {
        return !word.isBlank() && Pattern.compile("(^|[^\\p{L}\\p{N}])" + Pattern.quote(word) + "($|[^\\p{L}\\p{N}])").matcher(s).find();
    }
}
