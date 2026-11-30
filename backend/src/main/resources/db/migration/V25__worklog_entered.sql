-- the day a worklog was entered in Jira: a log entered after the day it was done moves the burndown's past days (docs/rules.md);
-- filled by the next full sync
ALTER TABLE worklogs ADD COLUMN entered VARCHAR;
