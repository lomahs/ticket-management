package tracker.domain.testing;

import java.text.Normalizer;
import java.util.Locale;

/** An upload belongs to the filename within its anken. Workbook operations still use the exact relative path. */
public final class TestFileNames {
    private TestFileNames() {}

    public static String basename(String path) {
        return path.substring(path.lastIndexOf('/') + 1);
    }

    public static String key(String path) {
        return fold(basename(path));
    }

    static String fold(String value) {
        return Normalizer.normalize(value, Normalizer.Form.NFC).toLowerCase(Locale.ROOT);
    }
}
