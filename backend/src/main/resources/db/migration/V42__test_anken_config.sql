CREATE TABLE test_anken_config (
    epic_key TEXT NOT NULL,
    name TEXT NOT NULL,
    json TEXT NOT NULL,
    updated_by TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (epic_key, name)
);
