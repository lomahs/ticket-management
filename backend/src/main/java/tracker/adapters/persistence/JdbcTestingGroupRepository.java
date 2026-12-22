package tracker.adapters.persistence;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import tracker.application.AppError.Conflict;
import tracker.application.AppError.NotFound;
import tracker.application.ports.TestingGroupRepository;
import tracker.domain.testing.TestingReportGroup;

@Repository
class JdbcTestingGroupRepository implements TestingGroupRepository {
    private final JdbcClient jdbc;

    JdbcTestingGroupRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    private List<TestingReportGroup> read(long id) {
        record Header(long id, String name) {}
        var members = new LinkedHashMap<Header, List<String>>();
        jdbc.sql("""
                SELECT g.id, g.name, m.epic_key FROM test_report_group g
                JOIN test_report_group_member m ON m.group_id = g.id
                WHERE :id = 0 OR g.id = :id ORDER BY g.name, m.position
                """).param("id", id).query(rs -> {
                    while (rs.next()) {
                        var key = new Header(rs.getLong(1), rs.getString(2));
                        members.computeIfAbsent(key, k -> new ArrayList<>()).add(rs.getString(3));
                    }
                    return members;
                });
        return members.entrySet().stream().map(e -> new TestingReportGroup(e.getKey().id(), e.getKey().name(), e.getValue())).toList();
    }

    @Override
    public List<TestingReportGroup> list() {
        return read(0);
    }

    @Override
    public Optional<TestingReportGroup> find(long id) {
        return id <= 0 ? Optional.empty() : read(id).stream().findFirst();
    }

    @Override
    public Map<String, String> titles(Set<String> epics) {
        if (epics.isEmpty()) return Map.of();
        return jdbc.sql("SELECT key, title FROM anken WHERE key IN (:keys)").param("keys", epics).query(rs -> {
            Map<String, String> out = new LinkedHashMap<>();
            while (rs.next()) out.put(rs.getString(1), rs.getString(2));
            return out;
        });
    }

    @Override
    @Transactional
    public TestingReportGroup save(TestingReportGroup group, String by, String at) {
        long id = group.id();
        if (jdbc.sql("SELECT id FROM test_report_group WHERE name = :name AND id <> :id")
                .param("name", group.name()).param("id", id).query(Long.class).optional().isPresent()) {
            throw new Conflict("That report group name is already in use", "name");
        }
        if (id == 0) {
            id = jdbc.sql("INSERT INTO test_report_group(name, updated_by, updated_at) VALUES (?, ?, ?) RETURNING id")
                    .params(group.name(), by, at).query(Long.class).single();
        } else {
            if (jdbc.sql("UPDATE test_report_group SET name = ?, updated_by = ?, updated_at = ? WHERE id = ?")
                    .params(group.name(), by, at, id).update() == 0) throw new NotFound("Report group unavailable", "group");
            jdbc.sql("DELETE FROM test_report_group_member WHERE group_id = ?").param(id).update();
        }
        for (int i = 0; i < group.epics().size(); i++) {
            jdbc.sql("INSERT INTO test_report_group_member(group_id, epic_key, position) VALUES (?, ?, ?)")
                    .params(id, group.epics().get(i), i).update();
        }
        return new TestingReportGroup(id, group.name(), group.epics());
    }

    @Override
    public boolean delete(long id) {
        return jdbc.sql("DELETE FROM test_report_group WHERE id = ?").param(id).update() > 0;
    }
}
