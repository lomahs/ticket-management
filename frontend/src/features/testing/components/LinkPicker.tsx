import { useState } from 'react';
import type { Schemas } from '../../../shared/api/types';
import { Button, IconButton } from '../../../shared/ds';

type TaskOption = Schemas['ExecuteTask'];
type Options = { tasks: TaskOption[]; phases: string[]; busy: boolean };

function taskLabel(task: TaskOption, tasks: TaskOption[]) {
  return tasks.some((other) => other.key !== task.key && other.name === task.name)
    ? task.name + ' (' + task.key + ')' : task.name;
}

function taskOptions(tasks: TaskOption[], phase?: string | null) {
  const available = tasks.filter((t) => t.phase === phase);
  return available.map((t) => <option key={t.key} value={t.key} title={t.summary}>{taskLabel(t, available)}</option>);
}

export function LinkPicker({ file, phases, tasks, busy, onPhase, onTask, onFunction, close }: Options & {
  file: Schemas['FileRow']; close: () => void;
  onPhase: (phase: string | null) => void; onTask: (task: string | null) => void; onFunction: (fn: string | null) => void;
}) {
  const task = tasks.find((t) => t.key === file.task_key && t.phase === file.phase);
  const legacy = file.function && !task?.functions.some((f) => f.function === file.function);
  return (
    <div className="tc-tool-line" onKeyDown={(e) => { if (e.key === 'Escape') close(); }}>
      <select autoFocus={!file.phase} className="tc-select" aria-label={`Phase of ${file.name}`} value={file.phase ?? ''}
        disabled={busy} onChange={(e) => onPhase(e.target.value || null)}>
        <option value="">No phase</option>
        {phases.map((p) => <option key={p}>{p}</option>)}
      </select>
      <select autoFocus={!!file.phase && !task} className="tc-select" aria-label={`Task of ${file.name}`} value={file.task_key ?? ''}
        disabled={busy || (!file.phase && !file.task_key)} onChange={(e) => onTask(e.target.value || null)}>
        <option value="">{file.phase || file.task_key ? 'Not linked' : 'Pick the Phase first'}</option>
        {file.task_key && !task && <option value={file.task_key} disabled>{file.task ?? file.task_key} (unavailable)</option>}
        {taskOptions(tasks, file.phase)}
      </select>
      <select autoFocus={!!task} className="tc-select" aria-label={`Function of ${file.name}`}
        value={file.function ?? ''} disabled={busy || (!task && !file.function)}
        onChange={(e) => { onFunction(e.target.value || null); close(); }}>
        <option value="">{task || file.function ? 'Not linked' : 'Pick the Task first'}</option>
        {legacy && <option value={file.function ?? ''} disabled>{file.function} (unavailable)</option>}
        {task?.functions.map((f) => (
          <option key={f.function} value={f.function} disabled={f.file_id != null && f.file_id !== file.id}>{f.function}</option>
        ))}
      </select>
      <IconButton size="sm" icon="x" label="Close the link picker" onClick={close} />
    </div>
  );
}

export function BulkLinks({ count, common, tasks, phases, busy, onPhase, onTask }: Options & {
  count: number; common?: string | null; onPhase: (phase: string) => void; onTask: (task: string) => void;
}) {
  const [phase, setPhase] = useState('');
  const [task, setTask] = useState('');
  return (
    <>
      <span>{count} uploaded</span>
      <select aria-label="Phase for selected files" className="tc-select" disabled={busy} value={phase} onChange={(e) => setPhase(e.target.value)}>
        <option value="">Pick a Phase</option>
        {phases.map((p) => <option key={p}>{p}</option>)}
      </select>
      <Button size="sm" disabled={busy || !phases.includes(phase)} onClick={() => onPhase(phase)}>Link Phase</Button>
      <select aria-label="Task for selected files" className="tc-select" disabled={busy || !common} value={task} onChange={(e) => setTask(e.target.value)}>
        <option value="">{common ? 'Pick a Task' : 'Select files in one Phase'}</option>
        {taskOptions(tasks, common)}
      </select>
      <Button size="sm" disabled={busy || !common || !tasks.some((t) => t.phase === common && t.key === task)}
        onClick={() => onTask(task)}>Link Task</Button>
    </>
  );
}

export function UploadQuestion({ count, tasks, phases, busy, link, close }: Options & {
  count: number; link: (phase: string, task: string) => void; close: () => void;
}) {
  const [phase, setPhase] = useState('');
  const [task, setTask] = useState('');
  return (
    <section className="tc-tool-line tc-ask" aria-label="Link the files just uploaded" style={{ padding: '8px 12px' }}
      onKeyDown={(e) => { if (e.key === 'Escape' && !busy) close(); }}>
      <span>Link the {count === 1 ? 'file' : `${count} files`} just uploaded</span>
      <select autoFocus className="tc-select" aria-label="Phase of the files just uploaded" disabled={busy} value={phase}
        onChange={(e) => { setPhase(e.target.value); setTask(''); }}>
        <option value="">Pick a Phase</option>
        {phases.map((p) => <option key={p}>{p}</option>)}
      </select>
      <select className="tc-select" aria-label="Task of the files just uploaded" disabled={busy || !phase} value={task}
        onChange={(e) => setTask(e.target.value)}>
        <option value="">Task (optional)</option>
        {taskOptions(tasks, phase)}
      </select>
      <Button size="sm" disabled={busy || !phases.includes(phase)} onClick={() => link(phase, task)}>Link</Button>
      <Button appearance="subtle" size="sm" disabled={busy} onClick={close}>Not now</Button>
      {!phases.length && <span className="eyebrow">Declare phases in Settings › Phase &amp; Task first.</span>}
    </section>
  );
}
