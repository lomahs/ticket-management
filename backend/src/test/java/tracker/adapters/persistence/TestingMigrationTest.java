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
    void v42PreservesSharedConfigAndOverlaps(@TempDir Path dir) {
        var ds = new SQLiteDataSource();
        ds.setUrl("jdbc:sqlite:" + dir.resolve("config.db") + "?foreign_keys=on");
        Flyway.configure().dataSource(ds).target("41").load().migrate();
        var sql = JdbcClient.create(ds);
        sql.sql("INSERT INTO test_config VALUES ('device_groups','{}','admin','then')").update();
        sql.sql("INSERT INTO test_report_group VALUES (1,'A','admin','then'),(2,'B','admin','then')").update();
        sql.sql("INSERT INTO test_report_group_member VALUES (1,'X',0),(1,'Y',1),(2,'X',0),(2,'Y',1)").update();
        Flyway.configure().dataSource(ds).load().migrate();
        assertThat(sql.sql("SELECT json FROM test_config").query(String.class).single()).isEqualTo("{}");
        assertThat(sql.sql("SELECT * FROM test_report_group_member").query().listOfRows()).hasSize(4);
        assertThat(sql.sql("SELECT * FROM test_anken_config").query().listOfRows()).isEmpty();
    }

    @Test
    void v39PrefersLatestNonemptyUploadAndFallsBackToLatestWhenAllEmpty(@TempDir Path dir) {
        var ds = new SQLiteDataSource();
        ds.setUrl("jdbc:sqlite:" + dir.resolve("empty-copies.db") + "?foreign_keys=on");
        Flyway.configure().dataSource(ds).target("38").load().migrate();
        var sql = JdbcClient.create(ds);
        sql.sql("""
                INSERT INTO test_file(id,epic_key,name,phase,task_key,function_name,blocks,uploaded_at,uploaded_by) VALUES
                (1,'E','old/A.xlsx','ITA','T1','Login',1,'2026-12-20T10:00:00Z','A'),
                (2,'E','A.xlsx','ITA',NULL,NULL,1,'2026-12-21T10:00:00Z','B'),
                (3,'E','new/A.xlsx','ITB','T2','Pay',1,'2026-12-22T10:00:00Z','C'),
                (4,'E','B.xlsx',NULL,NULL,NULL,0,'2026-12-20T10:00:00Z','A'),
                (5,'E','new/B.xlsx',NULL,NULL,NULL,0,'2026-12-21T10:00:00Z','B')
                """).update();
        sql.sql("INSERT INTO test_case SELECT id,'S','Phone',3,'1','FPT','NG',NULL,'','','case'||id FROM test_file WHERE id<=2").update();
        Flyway.configure().dataSource(ds).load().migrate();
        assertThat(sql.sql("SELECT id FROM test_file ORDER BY id").query(Integer.class).list()).containsExactly(2, 5);
        assertThat(sql.sql("SELECT note FROM test_case JOIN test_file ON file_id=id WHERE phase='ITA' AND task_key='T1' "
                + "AND function_name='Login' AND uploaded_by='B'").query(String.class).list()).containsExactly("case2");
        assertThat(sql.sql("PRAGMA foreign_key_check").query().listOfRows()).isEmpty();
    }

    @Test
    void v39KeepsLatestCasesAndMostCompleteCompatibleLink(@TempDir Path dir) {
        var ds = new SQLiteDataSource();
        ds.setUrl("jdbc:sqlite:" + dir.resolve("copies.db") + "?foreign_keys=on");
        Flyway.configure().dataSource(ds).target("38").load().migrate();
        var sql = JdbcClient.create(ds);
        String insert = """
                INSERT INTO test_file(id,epic_key,name,phase,task_key,task_name,function_name,blocks,uploaded_at,uploaded_by)
                VALUES (?,'E',?,?,?,?,?,1,?,?)
                """;
        String early = "2026-12-28T11:00:00Z";
        String late = "2026-12-28T11:00:00.100Z";
        sql.sql(insert).params(1, "old/ガ.xlsx", "ITA", "T1", "Execute", "Login", early, "A").update();
        sql.sql(insert).params(2, "カ\u3099.XLSX", "ITA", null, null, null, late, "B").update();
        sql.sql(insert).params(3, "A.xlsx", "ITA", "T2", "Execute", "Pay", early, "A").update();
        sql.sql(insert).params(4, "other/a.xlsx", "ITB", null, null, null, late, "B").update();
        sql.sql(insert).params(5, "old/B.xlsx", null, "T3", "Create", "Card", late, "A").update();
        sql.sql(insert).params(6, "B.xlsx", "ITB", "T4", "Execute", null, late, "B").update();
        sql.sql(insert).params(7, "old/C.xlsx", "ITA", "T5", "Old", "Old", early, "A").update();
        sql.sql(insert).params(8, "new/C.xlsx", "ITB", "T6", "New", "New", late, "B").update();
        sql.sql(insert).params(9, "C.xlsx", null, null, null, null, late, "C").update();
        sql.sql("INSERT INTO test_file(epic_key,name,blocks,uploaded_at,uploaded_by) VALUES ('F','A.xlsx',1,'then','D')").update();
        sql.sql("INSERT INTO test_case SELECT id,'S','Phone',3,'1','FPT','NG',NULL,'','','case'||id FROM test_file").update();

        Flyway.configure().dataSource(ds).load().migrate();

        assertThat(sql.sql("PRAGMA foreign_key_check").query().listOfRows()).isEmpty();
        assertThat(sql.sql("SELECT note FROM test_case ORDER BY file_id").query(String.class).list())
                .containsExactly("case2", "case4", "case6", "case9", "case10");
        assertThat(sql.sql("SELECT id FROM test_file WHERE id=2 AND name_key='ガ.xlsx' AND uploaded_by='B' "
                + "AND phase='ITA' AND task_key='T1' AND task_name='Execute' AND function_name='Login'")
                .query(Integer.class).single()).isEqualTo(2);
        assertThat(sql.sql("SELECT id FROM test_file WHERE phase='ITB' AND task_key IS NULL AND function_name IS NULL")
                .query(Integer.class).single()).isEqualTo(4);
        assertThat(sql.sql("SELECT id FROM test_file WHERE phase='ITB' AND task_key='T3' AND function_name='Card'")
                .query(Integer.class).single()).isEqualTo(6);
        assertThat(sql.sql("SELECT id FROM test_file WHERE phase='ITB' AND task_key='T6' AND function_name='New'")
                .query(Integer.class).single()).isEqualTo(9);
        assertThatThrownBy(() -> sql.sql("UPDATE test_file SET name_key='a.xlsx' WHERE id=6").update())
                .isInstanceOf(DataAccessException.class);
    }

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
        assertThatThrownBy(() -> sql.sql("INSERT INTO test_file(epic_key,name,name_key,task_key,function_name,blocks,uploaded_at,uploaded_by) "
                + "VALUES ('E','B.xlsx','b.xlsx','T1','Login',1,'then','Lan')").update()).isInstanceOf(DataAccessException.class);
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
        String keyed = "INSERT INTO test_file(epic_key,name,task_key,task_name,function_name,blocks,uploaded_at,uploaded_by,name_key) "
                + "VALUES ('E',?,?,'ITA Execute','Login',1,'then','Lan',?)";
        sql.sql(keyed).params("B.xlsx", "T2", "b.xlsx").update();
        assertThat(sql.sql("SELECT id FROM test_file WHERE name='B.xlsx'").query(Long.class).single()).isGreaterThan(45);
        assertThatThrownBy(() -> sql.sql(keyed).params("C.xlsx", "T1", "c.xlsx").update()).isInstanceOf(DataAccessException.class);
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
        sql.sql("INSERT INTO test_file(epic_key,name,name_key,blocks,uploaded_at,uploaded_by) VALUES('E','new','new',0,'now','Lan')").update();
        assertThat(sql.sql("SELECT id FROM test_file").query(Long.class).single()).isEqualTo(46);
        assertThat(sql.sql("SELECT seq FROM sqlite_sequence WHERE name='test_file'").query(Long.class).list()).containsExactly(46L);
    }
}
