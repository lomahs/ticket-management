-- A test case file is linked to a Jira Task first, then to a function of the Task's sub-tasks (spec 2026-12-18). The links
-- made before, from the Detail plan, are cleared: the user links every file again (rule 8).
ALTER TABLE test_file ADD COLUMN task_key TEXT;
UPDATE test_file SET task_name = NULL, function_name = NULL;
