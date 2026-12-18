package tracker.domain.testing;

import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

import org.jspecify.annotations.Nullable;

import tracker.domain.WorkStructure;

/**
 * Which Tasks a test case file is linked to (Execute Tasks), the functions its name matches (spec 2026-12-18), and the
 * function its name suggests (spec 2026-12-13, rule 6; kept by spec 2026-12-18).
 */
public final class TestLinks {
    private static final Pattern EXECUTE = Pattern.compile("(?i)\\bexecute\\b");
    private static final Pattern SPACES = Pattern.compile("\\s+", Pattern.UNICODE_CHARACTER_CLASS);

    private TestLinks() {
    }

    /** A function a file can be linked to: its Execute Task (key and name), its name and the Task's phase (null when none). */
    public record Candidate(String taskKey, String task, String function, @Nullable String phase) {
    }

    /** Whether a Task, by its name, is the Execute Task of a test phase: its sub-tasks run the tests (spec rule 5). */
    public static boolean isExecute(@Nullable String taskName) {
        return taskName != null && EXECUTE.matcher(taskName).find();
    }

    /**
     * The functions whose name is the end of the file name (spec 2026-12-18, rule 5): the name without its folder and
     * {@code .xlsx}, case and spacing aside, ends with the function's, and does not go on inside a word before it
     * ({@code _Book-Detail} matches {@code Book-Detail}; {@code Partial refund} does not match {@code Refund}).
     */
    public static List<String> detect(String fileName, List<String> functions) {
        String base = squeeze(fileName.substring(fileName.lastIndexOf('/') + 1).replaceFirst("(?i)\\.xlsx?$", ""));
        return functions.stream().filter(f -> {
            String fn = squeeze(f);
            if (fn.isEmpty() || !base.endsWith(fn)) return false;
            int at = base.length() - fn.length();
            return at == 0 || !Character.isLetterOrDigit(base.charAt(at - 1));
        }).toList();
    }

    private static String squeeze(String s) {
        return SPACES.matcher(s.toLowerCase(Locale.ROOT)).replaceAll("");
    }

    /**
     * The function a file name suggests: the one whose name ends the file name, case and spacing aside; when several do, the
     * one whose phase is a word of the file name. Null unless exactly one is left, and for a Create file (the word
     * {@code Create} in its name).
     */
    public static @Nullable Candidate suggest(String fileName, List<Candidate> free) {
        String base = WorkStructure.normalise(fileName.replaceFirst("(?i)\\.xlsx?$", ""));
        if (hasWord(base, "create")) {
            return null;
        }
        List<Candidate> ends = free.stream().filter(c -> endsWithWord(base, WorkStructure.normalise(c.function()))).toList();
        if (ends.size() > 1) {
            ends = ends.stream().filter(c -> c.phase() != null && hasWord(base, c.phase().toLowerCase(Locale.ROOT))).toList();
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
