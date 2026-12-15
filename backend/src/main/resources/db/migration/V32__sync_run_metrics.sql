-- Historical and interrupted runs have no measurements.
ALTER TABLE sync_runs ADD COLUMN duration_ms INTEGER;
ALTER TABLE sync_runs ADD COLUMN requests INTEGER;
ALTER TABLE sync_runs ADD COLUMN retries INTEGER;
ALTER TABLE sync_runs ADD COLUMN rate_limited INTEGER;
ALTER TABLE sync_runs ADD COLUMN server_errors INTEGER;
ALTER TABLE sync_runs ADD COLUMN timeouts INTEGER;
