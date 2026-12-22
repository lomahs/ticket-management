package tracker.adapters.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.file.Path;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.sqlite.SQLiteDataSource;

class TestingMigrationTest {
    @Test
    void v38PreservesExistingUploads(@TempDir Path dir) {
        var ds = new SQLiteDataSource();
        ds.setUrl("jdbc:sqlite:" + dir.resolve("groups.db") + "?foreign_keys=on");
        Flyway.configure().dataSource(ds).target("37").load().migrate();
        var sql = JdbcClient.create(ds);
        sql.sql("INSERT INTO test_file(epic_key,name,phase,blocks,uploaded_at,uploaded_by) VALUES ('E','A.xlsx','ITA',1,'then','Lan')").update();
        sql.sql("INSERT INTO test_case VALUES(1,'Login','Phone',3,'1','FPT','NG',NULL,'Lan','','note')").update();
        Flyway.configure().dataSource(ds).load().migrate();
        assertThat(sql.sql("SELECT note FROM test_case JOIN test_file ON id=file_id WHERE id=1 AND phase='ITA'")
                .query(String.class).single()).isEqualTo("note");
        assertThat(sql.sql("SELECT * FROM test_report_group").query().listOfRows()).isEmpty();
    }

    @Test
    void v37PreservesExistingLinksCasesAndUniqueness(@TempDir Path dir) {
        var ds = new SQLiteDataSource();
        ds.setUrl("jdbc:sqlite:" + dir.resolve("phase.db") + "?foreign_keys=on");
        Flyway.configure().dataSource(ds).target("36").load().migrate();
        var sql = JdbcClient.create(ds);
        String insert = "INSERT INTO test_file(epic_key,name,task_key,task_name,function_name,blocks,uploaded_at,uploaded_by) "
                + "VALUES ('E',?,'T1','ITA Execute','Login',1,'then','Lan')";
        sql.sql(insert).param("A.xlsx").update();
        sql.sql("INSERT INTO test_case VALUES(1,'Login','Phone',3,'1','FPT','NG',NULL,'Lan','','note')").update();
        Flyway.configure().dataSource(ds).load().migrate();
        assertThat(sql.sql("SELECT note FROM test_case JOIN test_file ON id=file_id WHERE id=1 AND task_key='T1' "
                + "AND function_name='Login' AND phase IS NULL").query(String.class).single()).isEqualTo("note");
        assertThatThrownBy(() -> sql.sql(insert).param("B.xlsx").update()).isInstanceOf(DataAccessException.class);
    }

    @Test
    void migratesPopulatedV35WithForeignKeysEnabled(@TempDir Path dir) {
        var ds = new SQLiteDataSource();
        ds.setUrl("jdbc:sqlite:" + dir.resolve("test.db") + "?foreign_keys=on");
        Flyway.configure().dataSource(ds).target("35").load().migrate();
        var sql = JdbcClient.create(ds);
        String insert = "INSERT INTO test_file(epic_key,name,task_key,task_name,function_name,blocks,uploaded_at,uploaded_by) "
                + "VALUES ('E',?,?,'ITA Execute','Login',1,'then','Lan')";
        sql.sql(insert).params("A.xlsx", "T1").update();
        sql.sql("INSERT INTO test_case VALUES(1,'Login','Phone',3,'1','FPT','NG',NULL,'Lan','','note')").update();
        sql.sql("INSERT INTO test_file(id, epic_key,name,blocks,uploaded_at,uploaded_by) VALUES(45,'E','gone',0,'then','Lan')").update();
        sql.sql("DELETE FROM test_file WHERE id=45").update();
        Flyway.configure().dataSource(ds).load().migrate();
        assertThat(sql.sql("PRAGMA foreign_key_check").query().listOfRows()).isEmpty();
        assertThat(sql.sql("SELECT note FROM test_case WHERE file_id=1").query(String.class).single()).isEqualTo("note");
        assertThat(sql.sql("SELECT task_key FROM test_file WHERE id=1 AND function_name='Login'").query(String.class).single()).isEqualTo("T1");
        sql.sql(insert).params("B.xlsx", "T2").update();
        assertThat(sql.sql("SELECT id FROM test_file WHERE name='B.xlsx'").query(Long.class).single()).isGreaterThan(45);
        assertThatThrownBy(() -> sql.sql(insert).params("C.xlsx", "T1").update()).isInstanceOf(DataAccessException.class);
        sql.sql("DELETE FROM test_file WHERE id=1").update();
        assertThat(sql.sql("SELECT count(*) FROM test_case").query(Integer.class).single()).isZero();
    }

    @Test
    void keepsTheOldestLinkAfterARenameAndBothUploads(@TempDir Path dir) {
        var ds = new SQLiteDataSource();
        ds.setUrl("jdbc:sqlite:" + dir.resolve("rename.db") + "?foreign_keys=on");
        Flyway.configure().dataSource(ds).target("35").load().migrate();
        var sql = JdbcClient.create(ds);
        for (int id : new int[]{9, 2}) {
            sql.sql("""
                    INSERT INTO test_file(id,epic_key,name,task_key,task_name,function_name,blocks,uploaded_at,uploaded_by)
                    VALUES (?,'E',?,'T1',?,'Login',1,'then','Lan')
                    """).params(id, id + ".xlsx", "Execute " + id).update();
            sql.sql("INSERT INTO test_case VALUES(?,'Login','Phone',3,'1','FPT','NG',NULL,'Lan','','note')").param(id).update();
        }
        Flyway.configure().dataSource(ds).load().migrate();
        assertThat(sql.sql("SELECT id FROM test_file WHERE function_name='Login'").query(Integer.class).list()).containsExactly(2);
        assertThat(sql.sql("SELECT id FROM test_file WHERE function_name IS NULL AND task_key='T1'").query(Integer.class).list())
                .containsExactly(9);
        assertThat(sql.sql("SELECT file_id FROM test_case ORDER BY file_id").query(Integer.class).list()).containsExactly(2, 9);
    }

    @Test
    void emptyFilesKeepTheDeletedIdHighWaterMark(@TempDir Path dir) {
        var ds = new SQLiteDataSource();
        ds.setUrl("jdbc:sqlite:" + dir.resolve("empty.db") + "?foreign_keys=on");
        Flyway.configure().dataSource(ds).target("35").load().migrate();
        var sql = JdbcClient.create(ds);
        sql.sql("INSERT INTO test_file(id,epic_key,name,blocks,uploaded_at,uploaded_by) VALUES(45,'E','gone',0,'then','Lan')").update();
        sql.sql("DELETE FROM test_file").update();
        Flyway.configure().dataSource(ds).load().migrate();
        sql.sql("INSERT INTO test_file(epic_key,name,blocks,uploaded_at,uploaded_by) VALUES('E','new',0,'now','Lan')").update();
        assertThat(sql.sql("SELECT id FROM test_file").query(Long.class).single()).isEqualTo(46);
        assertThat(sql.sql("SELECT seq FROM sqlite_sequence WHERE name='test_file'").query(Long.class).list()).containsExactly(46L);
    }
}
