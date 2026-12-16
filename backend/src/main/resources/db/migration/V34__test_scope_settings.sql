CREATE TABLE test_scope_settings (
    epic_key     TEXT PRIMARY KEY,
    manage_scope INTEGER NOT NULL DEFAULT 1 CHECK (manage_scope IN (0, 1))
);
