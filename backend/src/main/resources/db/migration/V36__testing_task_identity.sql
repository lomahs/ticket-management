-- Rebuild both tables together so the FK stays enabled throughout the migration.
CREATE TABLE test_file_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    epic_key TEXT NOT NULL,
    name TEXT NOT NULL,
    task_name TEXT,
    function_name TEXT,
    blocks INTEGER NOT NULL,
    uploaded_at TEXT NOT NULL,
    uploaded_by TEXT NOT NULL,
    task_key TEXT,
    UNIQUE (epic_key, name),
    UNIQUE (epic_key, task_key, function_name)
);
-- V35 allowed a second link after a Task rename. Keep the oldest file linked.
INSERT INTO test_file_new (id, epic_key, name, task_name, function_name, blocks, uploaded_at, uploaded_by, task_key)
SELECT id, epic_key, name, task_name,
       CASE WHEN task_key IS NULL OR id = min(id) OVER (PARTITION BY epic_key, task_key, function_name)
            THEN function_name END,
       blocks, uploaded_at, uploaded_by, task_key
FROM test_file;

-- sqlite_sequence.name is not unique. Remove the copy's entry if SQLite made one.
DELETE FROM sqlite_sequence WHERE name = 'test_file_new';
INSERT OR REPLACE INTO sqlite_sequence(name, seq)
SELECT 'test_file_new', max(coalesce((SELECT seq FROM sqlite_sequence WHERE name = 'test_file'), 0),
                            coalesce((SELECT max(id) FROM test_file_new), 0));

CREATE TABLE test_case_new (
    file_id INTEGER NOT NULL REFERENCES test_file_new(id) ON DELETE CASCADE,
    sheet TEXT NOT NULL,
    device TEXT NOT NULL,
    row_no INTEGER NOT NULL,
    case_no TEXT NOT NULL,
    scope TEXT NOT NULL,
    result TEXT NOT NULL,
    test_date TEXT,
    pic TEXT NOT NULL,
    ticket_id TEXT NOT NULL,
    note TEXT NOT NULL,
    PRIMARY KEY (file_id, sheet, device, row_no)
);
INSERT INTO test_case_new (rowid, file_id, sheet, device, row_no, case_no, scope, result, test_date, pic, ticket_id, note)
SELECT rowid, file_id, sheet, device, row_no, case_no, scope, result, test_date, pic, ticket_id, note FROM test_case;
DROP TABLE test_case;
DROP TABLE test_file;
ALTER TABLE test_file_new RENAME TO test_file;
ALTER TABLE test_case_new RENAME TO test_case;
CREATE INDEX test_case_date ON test_case (file_id, test_date);
