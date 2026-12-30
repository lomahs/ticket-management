-- The Done sub-tasks whose hours per day (issue_plan_days) were typed on the Detail plan: they stand whatever the Planned Start and
-- End in Jira, which are not changed. A sub-task here with no row in issue_plan_days has no planned day left.
CREATE TABLE issue_plan_days_own (
    issue_key VARCHAR NOT NULL PRIMARY KEY
);
