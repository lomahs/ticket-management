-- Existing runs covered all tracked epics. Scoped imports must not move the incremental checkpoint.
ALTER TABLE sync_runs ADD COLUMN global_scope BOOLEAN NOT NULL DEFAULT 1;
