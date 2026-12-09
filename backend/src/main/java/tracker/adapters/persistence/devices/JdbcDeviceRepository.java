package tracker.adapters.persistence.devices;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Repository;

import tracker.application.devices.DeviceRepository;
import tracker.domain.devices.Device;
import tracker.domain.devices.DeviceSource;

@Repository
class JdbcDeviceRepository implements DeviceRepository {
    private static final String COLS = "asset_code, name, type_id, brand, ios_version, other_info, source, imported_on, expires_on,"
            + " responsible_epic, responsible_project_id, using_project_id, using_member_id, hidden, updated_by, updated_at";
    private static final String VALS = ":asset_code, :name, :type_id, :brand, :ios_version, :other_info, :source, :imported_on,"
            + " :expires_on, :responsible_epic, :responsible_project_id, :using_project_id, :using_member_id, :hidden, :by, :at";

    private final JdbcClient jdbc;

    JdbcDeviceRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    private Map<Long, List<Long>> papers() {
        Map<Long, List<Long>> out = new HashMap<>();
        jdbc.sql("SELECT device_id, paper_size_id FROM device_paper ORDER BY paper_size_id")
                .query(r -> {
                    out.computeIfAbsent(r.getLong("device_id"), k -> new ArrayList<>()).add(r.getLong("paper_size_id"));
                });
        return out;
    }

    private static Device device(ResultSet r, Map<Long, List<Long>> papers) throws SQLException {
        long id = r.getLong("id");
        return new Device(id, r.getString("asset_code"), r.getString("name"), r.getLong("type_id"), r.getString("brand"),
                r.getString("ios_version"), r.getString("other_info"), DeviceSource.of(r.getString("source")),
                Objects.requireNonNull(Refs.date(r.getString("imported_on"))), Refs.date(r.getString("expires_on")),
                Refs.project(r, "responsible_epic", "responsible_project_id"), r.getLong("using_project_id"), r.getString("using_member_id"),
                List.copyOf(papers.getOrDefault(id, List.of())), r.getInt("hidden") != 0);
    }

    @Override
    public List<Device> findAll(boolean withHidden) {
        Map<Long, List<Long>> papers = papers();
        return jdbc.sql("SELECT * FROM device" + (withHidden ? "" : " WHERE hidden = 0") + " ORDER BY asset_code COLLATE NOCASE")
                .query((r, n) -> device(r, papers)).list();
    }

    @Override
    public Optional<Device> findById(long id) {
        Map<Long, List<Long>> papers = papers();
        return jdbc.sql("SELECT * FROM device WHERE id = :id").param("id", id).query((r, n) -> device(r, papers)).optional();
    }

    @Override
    public long save(Device d, String by, String at) {
        JdbcClient.StatementSpec sql;
        if (d.id() == 0) {
            sql = jdbc.sql("INSERT INTO device (" + COLS + ") VALUES (" + VALS + ")");
        } else {
            sql = jdbc.sql("UPDATE device SET (" + COLS + ") = (" + VALS + ") WHERE id = :id").param("id", d.id());
        }
        sql = sql.param("asset_code", d.assetCode()).param("name", d.name()).param("type_id", d.typeId()).param("brand", d.brand())
                .param("ios_version", d.iosVersion()).param("other_info", d.otherInfo()).param("source", d.source().value())
                .param("imported_on", Refs.text(d.importedOn())).param("expires_on", Refs.text(d.expiresOn()))
                .param("responsible_epic", d.responsible().epic()).param("responsible_project_id", d.responsible().projectId())
                .param("using_project_id", d.usingProjectId()).param("using_member_id", d.usingMemberId())
                .param("hidden", d.hidden() ? 1 : 0).param("by", by).param("at", at);
        long id = d.id();
        if (id == 0) {
            GeneratedKeyHolder keys = new GeneratedKeyHolder();
            sql.update(keys);
            id = keys.getKeyAs(Number.class).longValue();
        } else {
            sql.update();
        }
        jdbc.sql("DELETE FROM device_paper WHERE device_id = :id").param("id", id).update();
        for (long p : d.paperSizeIds()) {
            jdbc.sql("INSERT INTO device_paper (device_id, paper_size_id) VALUES (:id, :p)").param("id", id).param("p", p).update();
        }
        return id;
    }

    @Override
    public void hide(long id, String by, String at) {
        jdbc.sql("UPDATE device SET hidden = 1, updated_by = :by, updated_at = :at WHERE id = :id").param("id", id).param("by", by)
                .param("at", at).update();
    }
}
