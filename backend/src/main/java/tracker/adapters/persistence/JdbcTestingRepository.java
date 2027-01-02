package tracker.adapters.persistence;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import tracker.application.ports.TestingRepository;
import tracker.domain.testing.TestCase;
import tracker.domain.testing.TestFileNames;

@Repository
class JdbcTestingRepository implements TestingRepository {
    private final JdbcClient jdbc;
    private final JdbcTemplate template;

    JdbcTestingRepository(JdbcClient jdbc, JdbcTemplate template) {
        this.template = template;
        this.jdbc = jdbc;
    }

    @Override
    public boolean manageScope(String epic) {
        return jdbc.sql("SELECT manage_scope FROM test_scope_settings WHERE epic_key = :epic")
                .param("epic", epic).query(Integer.class).optional().orElse(1) == 1;
    }

    @Override
    public void saveManageScope(String epic, boolean manage) {
        jdbc.sql("""
                INSERT INTO test_scope_settings (epic_key, manage_scope) VALUES (:epic, :manage)
                ON CONFLICT (epic_key) DO UPDATE SET manage_scope = excluded.manage_scope
                """).param("epic", epic).param("manage", manage ? 1 : 0).update();
    }

    @Override
    public @Nullable String folder(String epic) {
        return jdbc.sql("SELECT path FROM test_folder WHERE epic_key = :epic").param("epic", epic).query(String.class).optional()
                .orElse(null);
    }

    @Override
    @Transactional
    public void saveFolder(String epic, String path) {
        if (path.equals(folder(epic))) return;
        jdbc.sql("DELETE FROM test_untracked WHERE epic_key = :epic").param("epic", epic).update();
        jdbc.sql("INSERT INTO test_folder (epic_key, path) VALUES (:epic, :path) ON CONFLICT (epic_key) DO UPDATE SET path = excluded.path")
                .param("epic", epic).param("path", path).update();
    }

    @Override
    public Set<String> untracked(String epic) {
        return Set.copyOf(jdbc.sql("SELECT name FROM test_untracked WHERE epic_key = :epic")
                .param("epic", epic).query(String.class).list());
    }

    /** Leaves the file out of workbook actions; its last upload and its link stay (2026-12-22). */
    @Override
    public void untrack(String epic, String name, String by, String at) {
        jdbc.sql("""
                INSERT INTO test_untracked (epic_key, name, untracked_by, untracked_at) VALUES (:epic, :name, :by, :at)
                ON CONFLICT (epic_key, name) DO NOTHING
                """).param("epic", epic).param("name", name).param("by", by).param("at", at).update();
    }

    @Override
    public void track(String epic, String name) {
        jdbc.sql("DELETE FROM test_untracked WHERE epic_key = :epic AND name = :name")
                .param("epic", epic).param("name", name).update();
    }

    @Override
    public List<TestFile> files(String epic) {
        return jdbc.sql("""
                SELECT id, epic_key, name, phase, task_key, task_name, function_name, blocks, uploaded_at, uploaded_by
                FROM test_file WHERE epic_key = :epic ORDER BY name
                """).param("epic", epic)
                .query((r, n) -> new TestFile(r.getLong("id"), r.getString("epic_key"), r.getString("name"), r.getString("phase"),
                        r.getString("task_key"), r.getString("task_name"),
                        r.getString("function_name"), r.getInt("blocks"), r.getString("uploaded_at"), r.getString("uploaded_by")))
                .list();
    }

    @Override
    @Transactional
    public long upload(String epic, String name, int blocks, List<TestCase> cases, String by, String at) {
        long id = jdbc.sql("""
                INSERT INTO test_file (epic_key, name, name_key, blocks, uploaded_at, uploaded_by)
                VALUES (:epic, :name, :key, :blocks, :at, :by)
                ON CONFLICT (epic_key, name_key) DO UPDATE SET name = excluded.name, blocks = excluded.blocks,
                    uploaded_at = excluded.uploaded_at, uploaded_by = excluded.uploaded_by
                RETURNING id
                """).param("epic", epic).param("name", name).param("key", TestFileNames.key(name))
                .param("blocks", blocks).param("at", at).param("by", by).query(Long.class).single();
        jdbc.sql("DELETE FROM test_case WHERE file_id = :id").param("id", id).update();
        if (!cases.isEmpty()) {
            template.batchUpdate("""
                    INSERT INTO test_case (file_id, sheet, device, row_no, case_no, scope, result, test_date, pic, ticket_id, note)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """, cases.stream().map(c -> new Object[]{id, c.sheet(), c.device(), c.row(), c.caseNo(), c.scope(),
                    c.result(), c.testDate(), c.pic(), c.ticketId(), c.note()}).toList());
        }
        return id;
    }

    @Override
    public void remove(List<Long> fileIds) {
        jdbc.sql("DELETE FROM test_file WHERE id IN (:ids)").param("ids", fileIds).update();
    }

    @Override
    public void setPhase(long fileId, @Nullable String phase) {
        jdbc.sql("UPDATE test_file SET phase = :phase, task_key = NULL, task_name = NULL, function_name = NULL WHERE id = :id")
                .param("phase", phase).param("id", fileId).update();
    }

    @Override
    public void setTask(long fileId, @Nullable String phase, @Nullable String taskKey, @Nullable String taskName) {
        jdbc.sql("UPDATE test_file SET phase = :phase, task_key = :key, task_name = :task, function_name = NULL WHERE id = :id")
                .param("phase", phase).param("key", taskKey).param("task", taskName).param("id", fileId).update();
    }

    @Override
    public void rememberPhase(long fileId, String taskKey, String phase) {
        jdbc.sql("UPDATE test_file SET phase = :phase WHERE id = :id AND task_key = :key")
                .param("phase", phase).param("key", taskKey).param("id", fileId).update();
    }

    @Override
    public void link(long fileId, @Nullable String functionName) {
        jdbc.sql("UPDATE test_file SET function_name = :fn WHERE id = :id").param("fn", functionName).param("id", fileId).update();
    }

    @Override
    public Map<Long, List<TestCase>> cases(String epic) {
        return readCases(epic, null);
    }

    @Override
    public Map<Long, List<TestCase>> casesForFiles(String epic, List<Long> ids) {
        return ids.isEmpty() ? Map.of() : readCases(epic, ids);
    }

    private Map<Long, List<TestCase>> readCases(String epic, @Nullable List<Long> ids) {
        Map<Long, List<TestCase>> out = new LinkedHashMap<>();
        var query = jdbc.sql("""
                SELECT c.* FROM test_case c JOIN test_file f ON f.id = c.file_id WHERE f.epic_key = :epic
                """ + (ids == null ? "" : " AND c.file_id IN (:ids)") + " ORDER BY f.name, c.rowid").param("epic", epic);
        if (ids != null) query.param("ids", ids);
        return query.query(rs -> {
            while (rs.next()) out.computeIfAbsent(rs.getLong("file_id"), k -> new java.util.ArrayList<>()).add(readCase(rs));
            return out;
        });
    }

    @Override
    public List<TestCase> cases(String epic, long fileId) {
        return jdbc.sql("""
                SELECT c.* FROM test_case c JOIN test_file f ON f.id = c.file_id
                WHERE f.epic_key = :epic AND c.file_id = :id ORDER BY c.rowid
                """).param("epic", epic).param("id", fileId).query((r, n) -> readCase(r)).list();
    }

    private static TestCase readCase(ResultSet r) throws SQLException {
        return new TestCase(r.getString("sheet"), r.getString("device"), r.getInt("row_no"), r.getString("case_no"),
                r.getString("scope"), r.getString("result"), r.getString("test_date"), r.getString("pic"),
                r.getString("ticket_id"), r.getString("note"));
    }

    @Override
    public Map<String, String> ownConfigs(String epic) {
        Map<String, String> out = new LinkedHashMap<>();
        jdbc.sql("SELECT name, json FROM test_anken_config WHERE epic_key = ? ORDER BY name").param(epic)
                .query((r, n) -> Map.entry(r.getString("name"), r.getString("json")))
                .list().forEach(e -> out.put(e.getKey(), e.getValue()));
        return out;
    }

    @Override
    public void saveOwnConfig(String epic, String name, String json, String by, String at) {
        jdbc.sql("""
                INSERT INTO test_anken_config (epic_key, name, json, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)
                ON CONFLICT (epic_key, name) DO UPDATE SET json = excluded.json, updated_by = excluded.updated_by, updated_at = excluded.updated_at
                """).params(epic, name, json, by, at).update();
    }

    @Override
    public void deleteOwnConfig(String epic, String name) {
        jdbc.sql("DELETE FROM test_anken_config WHERE epic_key = ? AND name = ?").params(epic, name).update();
    }

    @Override
    public Map<String, String> configs() {
        Map<String, String> out = new LinkedHashMap<>();
        jdbc.sql("SELECT name, json FROM test_config ORDER BY name").query((r, n) -> Map.entry(r.getString("name"), r.getString("json")))
                .list().forEach(e -> out.put(e.getKey(), e.getValue()));
        return out;
    }

    @Override
    public void saveConfig(String name, String json, String by, String at) {
        jdbc.sql("""
                INSERT INTO test_config (name, json, updated_by, updated_at) VALUES (:name, :json, :by, :at)
                ON CONFLICT (name) DO UPDATE SET json = excluded.json, updated_by = excluded.updated_by, updated_at = excluded.updated_at
                """).param("name", name).param("json", json).param("by", by).param("at", at).update();
    }
}
