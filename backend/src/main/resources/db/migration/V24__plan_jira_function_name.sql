-- A sub-task in Jira whose function was renamed in the Detail plan: the new name, put in its Summary with the push.
ALTER TABLE plan_jira_edits ADD COLUMN function_name VARCHAR;
