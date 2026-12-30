package tracker.adapters.persistence;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import tracker.application.ports.EstimationRepository;
import tracker.domain.AutoPicks;
import tracker.domain.DetailScheduler.Part;
import tracker.domain.EstimationRow;
import tracker.domain.Numbers;
import tracker.domain.StepEdit;
import tracker.domain.StepKind;

@Repository
class JdbcEstimationRepository implements EstimationRepository {
    private final JdbcClient jdbc;

    JdbcEstimationRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public List<EstimationRow> findByEpic(String epic) {
        return jdbc.sql("SELECT * FROM estimation_rows WHERE epic_key = :epic ORDER BY position, id").param("epic", epic)
                .query(JdbcEstimationRepository::row).list();
    }

    @Override
    @Transactional
    public void save(String epic, List<EstimationRow> rows) {
        Set<Long> kept = new HashSet<>();
        rows.forEach(r -> kept.add(r.id()));
        for (EstimationRow old : findByEpic(epic)) {
            if (!old.pushed() && !kept.contains(old.id())) {
                jdbc.sql("DELETE FROM estimation_rows WHERE id = :id").param("id", old.id()).update();
            }
        }
        for (EstimationRow r : rows) {
            if (r.id() > 0) {
                jdbc.sql("""
                        UPDATE estimation_rows SET position = :position, phase = :phase, subphase = :subphase, function_name = :fn,
                            steps = :steps, effort_h = :effort, ba_id = :ba, bal_id = :bal, jm_id = :jm, task_key = :task
                        WHERE id = :id AND epic_key = :epic AND pushed_at IS NULL
                        """).param("id", r.id()).param("epic", epic).params(values(r)).update();
            } else {
                jdbc.sql("""
                        INSERT INTO estimation_rows (epic_key, position, phase, subphase, function_name, steps, effort_h, ba_id, bal_id, jm_id, task_key)
                        VALUES (:epic, :position, :phase, :subphase, :fn, :steps, :effort, :ba, :bal, :jm, :task)
                        """).param("epic", epic).params(values(r)).update();
            }
        }
    }

    @Override
    public void markPushed(List<Long> ids, String at) {
        for (Long id : ids) {
            jdbc.sql("UPDATE estimation_rows SET pushed_at = :at WHERE id = :id").param("at", at).param("id", id).update();
        }
    }

    @Override
    public void rename(long id, String functionName) {
        jdbc.sql("UPDATE estimation_rows SET function_name = :name WHERE id = :id AND pushed_at IS NULL")
                .param("id", id).param("name", functionName).update();
    }

    @Override
    public void retask(String epic, String from, String to) {
        jdbc.sql("UPDATE estimation_rows SET task_key = :to WHERE epic_key = :epic AND task_key = :from AND pushed_at IS NULL")
                .param("epic", epic).param("from", from).param("to", to).update();
        jdbc.sql("UPDATE OR REPLACE plan_function_order SET task_key = :to WHERE epic_key = :epic AND task_key = :from")
                .param("epic", epic).param("from", from).param("to", to).update();
    }

    @Override
    public void deleteUnpushed(String epic) {
        jdbc.sql("DELETE FROM estimation_rows WHERE epic_key = :epic AND pushed_at IS NULL").param("epic", epic).update();
    }

    @Override
    public List<StepEdit> stepEdits(String epic) {
        return jdbc.sql("""
                SELECT s.* FROM estimation_steps s JOIN estimation_rows r ON r.id = s.row_id WHERE r.epic_key = :epic
                ORDER BY s.row_id, s.step
                """).param("epic", epic).query((r, n) -> {
            double effort = r.getDouble("effort_h");
            Double e = r.wasNull() ? null : effort;
            String step = r.getString("step");
            return new StepEdit(r.getLong("row_id"), step.isEmpty() ? null : StepKind.of(step), e, r.getString("planned_start"),
                    r.getString("planned_end"), r.getInt("removed") != 0, r.getInt("deleted") != 0);
        }).list();
    }

    @Override
    @Transactional
    public void saveStepEdit(StepEdit e) {
        String step = e.step() == null ? "" : e.step().value();
        jdbc.sql("DELETE FROM estimation_steps WHERE row_id = :row AND step = :step").param("row", e.rowId()).param("step", step).update();
        if (!e.empty()) {
            jdbc.sql("""
                    INSERT INTO estimation_steps (row_id, step, effort_h, planned_start, planned_end, removed, deleted)
                    VALUES (:row, :step, :effort, :start, :end, :removed, :deleted)
                    """).param("row", e.rowId()).param("step", step).param("effort", e.effortH() == null ? null : Numbers.hours(e.effortH())).param("start", e.start())
                    .param("end", e.end()).param("removed", e.removed() ? 1 : 0).param("deleted", e.deleted() ? 1 : 0).update();
        }
    }

    @Override
    public void deleteUnpushedStepEdits(String epic) {
        jdbc.sql("""
                DELETE FROM estimation_steps WHERE deleted = 0
                  AND row_id IN (SELECT id FROM estimation_rows WHERE epic_key = :epic AND pushed_at IS NULL)
                """).param("epic", epic).update();
    }

    @Override
    public List<AutoPicks> autoPicks(String epic) {
        return jdbc.sql("""
                SELECT a.* FROM estimation_auto_picks a JOIN estimation_rows r ON r.id = a.row_id WHERE r.epic_key = :epic ORDER BY a.row_id
                """).param("epic", epic)
                .query((r, n) -> new AutoPicks(r.getLong("row_id"), r.getString("ba_id"), r.getString("bal_id"), r.getString("jm_id"))).list();
    }

    @Override
    @Transactional
    public void saveAutoPicks(AutoPicks p) {
        jdbc.sql("DELETE FROM estimation_auto_picks WHERE row_id = :row").param("row", p.rowId()).update();
        if (!p.empty()) {
            jdbc.sql("INSERT INTO estimation_auto_picks (row_id, ba_id, bal_id, jm_id) VALUES (:row, :ba, :bal, :jm)").param("row", p.rowId())
                    .param("ba", p.baId()).param("bal", p.balId()).param("jm", p.jmId()).update();
        }
    }

    @Override
    public List<Part> pushedParts(String epic) {
        return jdbc.sql("""
                SELECT p.* FROM estimation_plan_parts p JOIN estimation_rows r ON r.id = p.row_id
                WHERE r.epic_key = :epic AND r.pushed_at IS NOT NULL ORDER BY p.rowid
                """).param("epic", epic)
                .query((r, n) -> new Part(r.getString("ref"), r.getString("member_id"), r.getString("day"), r.getDouble("hours"))).list();
    }

    private static Map<String, Object> values(EstimationRow r) {
        Map<String, Object> v = new HashMap<>();
        v.put("position", r.position());
        v.put("phase", r.phase());
        v.put("subphase", r.subphase());
        v.put("fn", r.functionName());
        v.put("steps", r.steps());
        v.put("effort", Numbers.hours(r.effortH()));
        v.put("ba", r.baId());
        v.put("bal", r.balId());
        v.put("jm", r.jmId());
        v.put("task", r.taskKey());
        return v;
    }

    private static EstimationRow row(ResultSet r, int n) throws SQLException {
        int steps = r.getInt("steps");
        Integer s = r.wasNull() ? null : steps;
        return new EstimationRow(r.getLong("id"), r.getString("epic_key"), r.getInt("position"), r.getString("phase"), r.getString("subphase"),
                r.getString("function_name"), s, r.getDouble("effort_h"), r.getString("ba_id"), r.getString("bal_id"), r.getString("jm_id"),
                r.getString("task_key"), r.getString("pushed_at"));
    }
}
