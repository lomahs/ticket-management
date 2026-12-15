-- Test case management: the folder of each anken, the uploaded test case files with their function link, their cases
-- (raw cells; statuses are classified on read, so a config change needs no new upload) and the app-wide testing config.
CREATE TABLE test_folder (epic_key TEXT PRIMARY KEY, path TEXT NOT NULL);

CREATE TABLE test_file (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    epic_key      TEXT    NOT NULL,
    name          TEXT    NOT NULL,
    task_name     TEXT,
    function_name TEXT,
    blocks        INTEGER NOT NULL,
    uploaded_at   TEXT    NOT NULL,
    uploaded_by   TEXT    NOT NULL,
    UNIQUE (epic_key, name),
    UNIQUE (epic_key, task_name, function_name)
);

CREATE TABLE test_case (
    file_id   INTEGER NOT NULL REFERENCES test_file (id) ON DELETE CASCADE,
    sheet     TEXT    NOT NULL,
    device    TEXT    NOT NULL,
    row_no    INTEGER NOT NULL,
    case_no   TEXT    NOT NULL,
    scope     TEXT    NOT NULL,
    result    TEXT    NOT NULL,
    test_date TEXT,
    pic       TEXT    NOT NULL,
    ticket_id TEXT    NOT NULL,
    note      TEXT    NOT NULL,
    PRIMARY KEY (file_id, sheet, device, row_no)
);
CREATE INDEX test_case_date ON test_case (file_id, test_date);

CREATE TABLE test_config (name TEXT PRIMARY KEY, json TEXT NOT NULL, updated_by TEXT NOT NULL, updated_at TEXT NOT NULL);
