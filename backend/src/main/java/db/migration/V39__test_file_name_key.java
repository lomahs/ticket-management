package db.migration;

import java.sql.Connection;
import java.sql.SQLException;
import java.text.Normalizer;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import org.flywaydb.core.api.migration.BaseJavaMigration;
import org.flywaydb.core.api.migration.Context;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/** Keep the latest results and the most complete compatible link within each anken. */
public class V39__test_file_name_key extends BaseJavaMigration {
    private static final Logger LOG = LoggerFactory.getLogger(V39__test_file_name_key.class);
    private static final Comparator<Upload> LATEST = Comparator.comparing(Upload::at).thenComparingLong(Upload::id);

    private record Key(String epic, String name) {}
    private record Link(String phase, String task, String title, String function) {
        int depth() {
            return function != null ? 3 : task != null ? 2 : phase != null ? 1 : 0;
        }

        boolean compatibleWith(Link survivor) {
            return survivor.phase == null || phase == null || phase.equals(survivor.phase);
        }
    }
    private record Upload(long id, Instant at, Link link, long cases) {}

    // Frozen here so subsequent changes to application rules cannot change V39.
    private static String nameKey(String path) {
        return Normalizer.normalize(path.substring(path.lastIndexOf('/') + 1), Normalizer.Form.NFC).toLowerCase(Locale.ROOT);
    }

    private static Instant instant(String value) {
        try {
            return Instant.parse(value);
        } catch (DateTimeParseException e) {
            return Instant.MIN; // undated legacy rows rank below any known upload time
        }
    }

    @Override
    public void migrate(Context context) throws SQLException {
        Connection db = context.getConnection();
        Map<Key, List<Upload>> groups = new LinkedHashMap<>();
        try (var statement = db.createStatement()) {
            statement.execute("ALTER TABLE test_file ADD COLUMN name_key TEXT NOT NULL DEFAULT ''");
            try (var rows = statement.executeQuery("""
                    SELECT f.*, (SELECT count(*) FROM test_case WHERE file_id = f.id) AS case_count
                    FROM test_file f ORDER BY f.id
                    """)) {
                while (rows.next()) {
                    var key = new Key(rows.getString("epic_key"), nameKey(rows.getString("name")));
                    var link = new Link(rows.getString("phase"), rows.getString("task_key"),
                            rows.getString("task_name"), rows.getString("function_name"));
                    groups.computeIfAbsent(key, k -> new ArrayList<>())
                            .add(new Upload(rows.getLong("id"), instant(rows.getString("uploaded_at")), link, rows.getLong("case_count")));
                }
            }
            try (var delete = db.prepareStatement("DELETE FROM test_file WHERE id = ?");
                 var update = db.prepareStatement("""
                         UPDATE test_file SET name_key = ?, phase = ?, task_key = ?, task_name = ?, function_name = ?
                         WHERE id = ?
                         """)) {
                for (var entry : groups.entrySet()) {
                    var uploads = entry.getValue();
                    // Older versions allowed empty uploads. Keep the newest real results whenever any remain.
                    Upload survivor = uploads.stream().max(Comparator.comparing((Upload u) -> u.cases > 0)
                            .thenComparing(LATEST)).orElseThrow();
                    Upload donor = uploads.stream().filter(u -> u.link.compatibleWith(survivor.link))
                            .max(Comparator.comparingInt((Upload u) -> u.link.depth()).thenComparing(LATEST)).orElseThrow();
                    // Release the donor's unique Task/function pair before transferring it. Cases cascade on delete.
                    for (Upload upload : uploads) {
                        if (upload.id == survivor.id) continue;
                        delete.setLong(1, upload.id);
                        delete.executeUpdate();
                    }
                    update.setString(1, entry.getKey().name);
                    update.setString(2, donor.link.phase != null ? donor.link.phase : survivor.link.phase);
                    update.setString(3, donor.link.task);
                    update.setString(4, donor.link.title);
                    update.setString(5, donor.link.function);
                    update.setLong(6, survivor.id);
                    update.executeUpdate();
                    if (uploads.size() > 1) {
                        LOG.warn("Merged {} ids (cases) {} into {}, link from {}, dropped links {}", entry.getKey(),
                                uploads.stream().map(u -> u.id + " (" + u.cases + ")").toList(), survivor.id, donor.id,
                                uploads.stream().filter(u -> u.link.depth() > 0 && !u.link.equals(donor.link))
                                        .map(u -> u.id + "=" + u.link).toList());
                    }
                }
            }
            statement.execute("CREATE UNIQUE INDEX test_file_name_key ON test_file(epic_key, name_key)");
            try (var violations = statement.executeQuery("PRAGMA foreign_key_check(test_case)")) {
                if (violations.next()) throw new SQLException("Orphaned test case after filename migration");
            }
        }
    }
}
