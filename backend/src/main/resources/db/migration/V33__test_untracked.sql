CREATE TABLE test_untracked (
    epic_key     TEXT NOT NULL,
    name         TEXT NOT NULL,
    untracked_by TEXT NOT NULL,
    untracked_at TEXT NOT NULL,
    PRIMARY KEY (epic_key, name)
);
