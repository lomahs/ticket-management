-- The order of the functions of a sub-phase (a Task) on the Detail plan, as dragged there; a function not here comes after them.
-- function_name is in lower case: a function is its name under its Task, whatever its case.
CREATE TABLE plan_function_order (
    epic_key      VARCHAR NOT NULL,
    task_key      VARCHAR NOT NULL,
    function_name VARCHAR NOT NULL,
    position      INTEGER NOT NULL,
    PRIMARY KEY (epic_key, task_key, function_name)
);
