package tracker.adapters.persistence.devices;

import java.util.List;

import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Repository;

import tracker.application.devices.DeviceCatalogRepository;
import tracker.domain.devices.DeviceProject;
import tracker.domain.devices.DeviceType;
import tracker.domain.devices.PaperSize;
import tracker.domain.devices.TypeKind;

@Repository
class JdbcDeviceCatalogRepository implements DeviceCatalogRepository {
    private final JdbcClient jdbc;

    JdbcDeviceCatalogRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    private long save(String table, @Nullable Long id, String name, @Nullable TypeKind kind) {
        String cols = kind == null ? "name" : "name, kind";
        String vals = kind == null ? ":name" : ":name, :kind";
        if (id == null) {
            GeneratedKeyHolder keys = new GeneratedKeyHolder();
            jdbc.sql("INSERT INTO " + table + " (" + cols + ") VALUES (" + vals + ")").param("name", name)
                    .param("kind", kind == null ? null : kind.value()).update(keys);
            return keys.getKeyAs(Number.class).longValue();
        }
        jdbc.sql("UPDATE " + table + " SET name = :name" + (kind == null ? "" : ", kind = :kind") + " WHERE id = :id").param("name", name)
                .param("kind", kind == null ? null : kind.value()).param("id", id).update();
        return id;
    }

    private boolean any(String sql, long id) {
        return jdbc.sql(sql).param("id", id).query(Integer.class).single() > 0;
    }

    @Override
    public List<DeviceType> types() {
        return jdbc.sql("SELECT * FROM device_type ORDER BY name COLLATE NOCASE")
                .query((r, n) -> new DeviceType(r.getLong("id"), r.getString("name"), TypeKind.of(r.getString("kind")))).list();
    }

    @Override
    public long saveType(@Nullable Long id, String name, TypeKind kind) {
        return save("device_type", id, name, kind);
    }

    @Override
    public void deleteType(long id) {
        jdbc.sql("DELETE FROM device_type WHERE id = :id").param("id", id).update();
    }

    @Override
    public boolean typeInUse(long id) {
        return any("SELECT count(*) FROM device WHERE type_id = :id", id);
    }

    @Override
    public List<PaperSize> paperSizes() {
        return jdbc.sql("SELECT * FROM paper_size ORDER BY name COLLATE NOCASE")
                .query((r, n) -> new PaperSize(r.getLong("id"), r.getString("name"))).list();
    }

    @Override
    public long savePaperSize(@Nullable Long id, String name) {
        return save("paper_size", id, name, null);
    }

    @Override
    public void deletePaperSize(long id) {
        jdbc.sql("DELETE FROM paper_size WHERE id = :id").param("id", id).update();
    }

    @Override
    public boolean paperSizeInUse(long id) {
        return any("SELECT count(*) FROM device_paper WHERE paper_size_id = :id", id);
    }

    @Override
    public List<DeviceProject> projects() {
        return jdbc.sql("SELECT * FROM device_project ORDER BY name COLLATE NOCASE")
                .query((r, n) -> new DeviceProject(r.getLong("id"), r.getString("name"))).list();
    }

    @Override
    public long saveProject(@Nullable Long id, String name) {
        return save("device_project", id, name, null);
    }

    @Override
    public void deleteProject(long id) {
        jdbc.sql("DELETE FROM device_project WHERE id = :id").param("id", id).update();
    }

    @Override
    public boolean projectInUse(long id) {
        return any("SELECT (SELECT count(*) FROM device WHERE responsible_project_id = :id OR using_project_id = :id)"
                + " + (SELECT count(*) FROM device_borrowing WHERE project_id = :id)", id);
    }
}
