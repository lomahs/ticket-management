package tracker.adapters.persistence;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;

import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.output.ValidateResult;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.jdbc.DataSourceProperties;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import org.sqlite.SQLiteDataSource;

import com.zaxxer.hikari.HikariDataSource;

/**
 * The connection pool, from the usual {@code spring.datasource.*} settings. SQLite creates the database file but not its
 * directory, so the directory is created first; with {@code tracker.reset-database} (the demo) the file is deleted first.
 * With {@code tracker.disposable-database} (the demo) the file is also deleted when code other than this one migrated it
 * (another branch): an applied migration this code does not have, or one that changed, would fail the start.
 *
 * <p>The JDBC URL sets {@code transaction_mode=IMMEDIATE}: a transaction takes the write lock when it begins, so a
 * {@code @Transactional} method that reads and then writes cannot fail because another one committed in between.
 * Reads therefore run without a transaction (each statement sees the latest committed data).
 */
@Configuration(proxyBeanMethods = false)
class SqliteDataSourceConfig {

    private static final Logger log = LoggerFactory.getLogger(SqliteDataSourceConfig.class);

    @Bean
    @ConfigurationProperties("spring.datasource.hikari")
    HikariDataSource dataSource(DataSourceProperties properties, @Value("${tracker.reset-database:false}") boolean reset,
                                @Value("${tracker.disposable-database:false}") boolean disposable) {
        String url = properties.determineUrl();
        if (url != null && url.startsWith("jdbc:sqlite:") && !url.contains(":memory:")) {
            Path file = Path.of(url.substring("jdbc:sqlite:".length()).split("\\?", 2)[0]).toAbsolutePath();
            try {
                Files.createDirectories(file.getParent());
                if (!reset && disposable && !matchesMigrations(file)) {
                    log.warn("The database {} was made by other code (another branch); starting it over", file);
                    reset = true;
                }
                if (reset) {
                    for (String suffix : new String[]{"", "-wal", "-shm"}) {
                        Files.deleteIfExists(Path.of(file + suffix));
                    }
                }
            } catch (IOException e) {
                throw new UncheckedIOException("Cannot prepare the database file " + file, e);
            }
        }
        return properties.initializeDataSourceBuilder().type(HikariDataSource.class).build();
    }

    /**
     * Whether the migrations applied to the database are this code's: each one is resolved here with the same checksum.
     * Migrations not applied yet (a database of older code) match; a missing or empty file matches.
     */
    static boolean matchesMigrations(Path file) {
        try {
            if (!Files.exists(file) || Files.size(file) == 0) {
                return true;
            }
        } catch (IOException e) {
            throw new UncheckedIOException("Cannot read the database file " + file, e);
        }
        SQLiteDataSource ds = new SQLiteDataSource();
        ds.setUrl("jdbc:sqlite:" + file);
        ValidateResult result = Flyway.configure().dataSource(ds).ignoreMigrationPatterns("*:pending").load().validateWithResult();
        return result.validationSuccessful;
    }
}
