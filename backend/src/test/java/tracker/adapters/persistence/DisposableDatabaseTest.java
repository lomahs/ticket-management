package tracker.adapters.persistence;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.file.Files;
import java.nio.file.Path;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.sqlite.SQLiteDataSource;

/** A disposable database (the demo) made by other code, e.g. on another branch, is started over instead of failing the start. */
class DisposableDatabaseTest {

    private static JdbcClient migrated(Path file) {
        SQLiteDataSource ds = new SQLiteDataSource();
        ds.setUrl("jdbc:sqlite:" + file);
        Flyway.configure().dataSource(ds).load().migrate();
        return JdbcClient.create(ds);
    }

    @Test
    void aDatabaseWithAMigrationThisCodeDoesNotHaveDoesNotMatch(@TempDir Path dir) {
        Path file = dir.resolve("tracker.db");
        migrated(file).sql("INSERT INTO flyway_schema_history (installed_rank, version, description, type, script, checksum, "
                + "installed_by, execution_time, success) VALUES (999, '27', 'devices', 'SQL', 'V27__devices.sql', 1, 'x', 0, 1)").update();

        assertThat(SqliteDataSourceConfig.matchesMigrations(file)).isFalse();
    }

    @Test
    void aMigrationThatChangedDoesNotMatch(@TempDir Path dir) {
        Path file = dir.resolve("tracker.db");
        migrated(file).sql("UPDATE flyway_schema_history SET checksum = 1 WHERE version = '28'").update();

        assertThat(SqliteDataSourceConfig.matchesMigrations(file)).isFalse();
    }

    @Test
    void aDatabaseOfThisCodeOrAnOlderOneMatches(@TempDir Path dir) {
        Path file = dir.resolve("tracker.db");
        JdbcClient jdbc = migrated(file);
        assertThat(SqliteDataSourceConfig.matchesMigrations(file)).isTrue();

        // older code: the last migrations are not applied yet, so they are only pending
        jdbc.sql("""
                DELETE FROM flyway_schema_history WHERE installed_rank IN (
                    SELECT installed_rank FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 2
                )
                """).update();
        assertThat(SqliteDataSourceConfig.matchesMigrations(file)).isTrue();
    }

    @Test
    void aMissingOrEmptyFileMatches(@TempDir Path dir) throws Exception {
        assertThat(SqliteDataSourceConfig.matchesMigrations(dir.resolve("none.db"))).isTrue();
        Path empty = Files.createFile(dir.resolve("empty.db"));
        assertThat(SqliteDataSourceConfig.matchesMigrations(empty)).isTrue();
    }
}
