import { useState } from 'react';
import type { Schemas } from '../../../shared/api/types';
import { Button, IconButton } from '../../../shared/ds';

type TaskOption = Schemas['ExecuteTask'];

function taskLabel(task: TaskOption, tasks: TaskOption[]) {
  return tasks.some((other) => other.key !== task.key && other.name === task.name)
    ? task.name + ' (' + task.key + ')' : task.name;
}

/**
 * What a test case file is linked to (spec 2026-12-18): an Execute Task in Jira, then one function of the Task's sub-tasks
 * (one function ↔ one file); a function linked to another file cannot be picked. A new Task drops the function.
 */
export function LinkPicker({ file, tasks, busy, onTask, onFunction, close }: {
  file: Schemas['FileRow']; tasks: TaskOption[]; busy: boolean; close: () => void;
  onTask: (task: string | null) => void; onFunction: (fn: string | null) => void;
}) {
  const task = tasks.find((t) => t.key === file.task_key);
  const escape = (e: React.KeyboardEvent) => { if (e.key === 'Escape') close(); };
  return (
    <div className="tc-tool-line">
      <select autoFocus={!task} className="tc-select" onKeyDown={escape} aria-label={`Task of ${file.name}`} value={file.task_key ?? ''}
        disabled={busy} onChange={(e) => onTask(e.target.value || null)}>
        <option value="">Not linked</option>
        {tasks.map((t) => <option key={t.key} value={t.key} title={t.summary}>{taskLabel(t, tasks)}</option>)}
      </select>
      <select autoFocus={!!task} className="tc-select" onKeyDown={escape} aria-label={`Function of ${file.name}`}
        value={file.function ?? ''} disabled={busy || !task} title={task ? undefined : 'Pick the Task first'}
        onChange={(e) => { onFunction(e.target.value || null); close(); }}>
        <option value="">{task ? 'Not linked' : 'Pick the Task first'}</option>
        {task?.functions.map((f) => (
          <option key={f.function} value={f.function} disabled={f.file_id != null && f.file_id !== file.id}>{f.function}</option>
        ))}
      </select>
      <IconButton size="sm" icon="x" label="Close the link picker" onClick={close} />
    </div>
  );
}

/** After an Upload: the files just uploaded are linked to one Execute Task (spec 2026-12-18, rule 1), or left for later. */
export function TaskQuestion({ count, tasks, busy, link, close }: {
  count: number; tasks: TaskOption[]; busy: boolean; link: (task: string) => void; close: () => void;
}) {
  const [task, setTask] = useState('');
  return (
    <section className="tc-tool-line tc-ask" aria-label="Link the files just uploaded" style={{ padding: '8px 12px' }}>
      <span>Link the {count === 1 ? 'file' : `${count} files`} just uploaded to an Execute Task</span>
      <select autoFocus className="tc-select" aria-label="Execute Task of the files just uploaded" value={task}
        onChange={(e) => setTask(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') close(); }}>
        <option value="">Pick a Task</option>
        {tasks.map((t) => <option key={t.key} value={t.key} title={t.summary}>{taskLabel(t, tasks)}</option>)}
      </select>
      <Button size="sm" disabled={busy || !task} onClick={() => link(task)}>Link</Button>
      <Button appearance="subtle" size="sm" onClick={close}>Not now</Button>
      {!tasks.length && <span className="eyebrow">No Task with “Execute” in its name is in Jira for this anken.</span>}
    </section>
  );
}
