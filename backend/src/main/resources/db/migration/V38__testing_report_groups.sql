CREATE TABLE test_report_group (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE CHECK (length(trim(name)) > 0),
    updated_by TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE test_report_group_member (
    group_id INTEGER NOT NULL REFERENCES test_report_group(id) ON DELETE CASCADE,
    epic_key TEXT NOT NULL,
    position INTEGER NOT NULL,
    PRIMARY KEY (group_id, epic_key),
    UNIQUE (group_id, position)
);
