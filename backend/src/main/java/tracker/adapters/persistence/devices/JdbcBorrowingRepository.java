package tracker.adapters.persistence.devices;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;
import java.util.Objects;
import java.util.Optional;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Repository;

import tracker.application.devices.BorrowingRepository;
import tracker.domain.devices.Borrowing;
import tracker.domain.devices.BorrowingStatus;

@Repository
class JdbcBorrowingRepository implements BorrowingRepository {
    private static final String COLS = "device_id, borrower_id, project_epic, project_id, from_at, to_at, status, requested_by,"
            + " requested_at, decided_by, decided_at, handed_over_at, returned_at, note";
    private static final String VALS = ":device_id, :borrower_id, :project_epic, :project_id, :from_at, :to_at, :status, :requested_by,"
            + " :requested_at, :decided_by, :decided_at, :handed_over_at, :returned_at, :note";

    private final JdbcClient jdbc;

    JdbcBorrowingRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    private static Borrowing borrowing(ResultSet r, int row) throws SQLException {
        return new Borrowing(r.getLong("id"), r.getLong("device_id"), r.getString("borrower_id"), Refs.project(r, "project_epic", "project_id"),
                Objects.requireNonNull(Refs.dateTime(r.getString("from_at"))), Objects.requireNonNull(Refs.dateTime(r.getString("to_at"))),
                BorrowingStatus.of(r.getString("status")), r.getString("requested_by"), r.getString("requested_at"), r.getString("decided_by"),
                r.getString("decided_at"), Refs.dateTime(r.getString("handed_over_at")), Refs.dateTime(r.getString("returned_at")),
                r.getString("note"));
    }

    @Override
    public List<Borrowing> findAll() {
        return jdbc.sql("SELECT * FROM device_borrowing ORDER BY requested_at DESC, id DESC").query(JdbcBorrowingRepository::borrowing).list();
    }

    @Override
    public List<Borrowing> findByDevice(long deviceId) {
        return jdbc.sql("SELECT * FROM device_borrowing WHERE device_id = :d ORDER BY from_at, id").param("d", deviceId)
                .query(JdbcBorrowingRepository::borrowing).list();
    }

    @Override
    public Optional<Borrowing> findById(long id) {
        return jdbc.sql("SELECT * FROM device_borrowing WHERE id = :id").param("id", id).query(JdbcBorrowingRepository::borrowing).optional();
    }

    @Override
    public long save(Borrowing b) {
        JdbcClient.StatementSpec sql = b.id() == 0 ? jdbc.sql("INSERT INTO device_borrowing (" + COLS + ") VALUES (" + VALS + ")")
                : jdbc.sql("UPDATE device_borrowing SET (" + COLS + ") = (" + VALS + ") WHERE id = :id").param("id", b.id());
        sql = sql.param("device_id", b.deviceId()).param("borrower_id", b.borrowerId()).param("project_epic", b.project().epic())
                .param("project_id", b.project().projectId()).param("from_at", Refs.text(b.from())).param("to_at", Refs.text(b.to()))
                .param("status", b.status().value()).param("requested_by", b.requestedBy()).param("requested_at", b.requestedAt())
                .param("decided_by", b.decidedBy()).param("decided_at", b.decidedAt()).param("handed_over_at", Refs.text(b.handedOverAt()))
                .param("returned_at", Refs.text(b.returnedAt())).param("note", b.note());
        if (b.id() != 0) {
            sql.update();
            return b.id();
        }
        GeneratedKeyHolder keys = new GeneratedKeyHolder();
        sql.update(keys);
        return keys.getKeyAs(Number.class).longValue();
    }
}
