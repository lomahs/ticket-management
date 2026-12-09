-- The master schedule now comes from the detail plan: the versions saved the old way are deleted, and a version keeps each
-- phase's planned dates (none without planned hours) and its Planned effort for BA and for BAL; plan MD is gone.
DELETE FROM master_schedule_phases;
DELETE FROM master_schedule_versions;
DROP TABLE master_schedule_phases;
CREATE TABLE master_schedule_phases (
    version_id   INTEGER NOT NULL REFERENCES master_schedule_versions (id) ON DELETE CASCADE,
    position     INTEGER NOT NULL,
    phase        VARCHAR NOT NULL,
    member_ids   TEXT    NOT NULL, -- JSON array
    start_date   VARCHAR,
    end_date     VARCHAR,
    ba_effort_h  REAL    NOT NULL,
    bal_effort_h REAL    NOT NULL,
    PRIMARY KEY (version_id, phase)
);
