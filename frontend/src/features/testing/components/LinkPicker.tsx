import { useEffect, useId, useRef, useState } from 'react';
import type { Schemas } from '../../../shared/api/types';
import { Button, IconButton, Select } from '../../../shared/ds';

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
  const available = tasks.filter((t) => t.phase === common);
  return (
    <>
      <span className="eyebrow">{count} uploaded</span>
      <div className="tc-link-pair">
        <Select size="sm" aria-label="Phase for selected files" disabled={busy} value={phase} onChange={setPhase}
          style={{ width: 144 }} options={[{ value: '', label: 'Pick a Phase' }, ...phases.map((p) => ({ value: p, label: p }))]} />
        <IconButton size="sm" icon="link" label="Link Phase"
          disabled={busy || !phases.includes(phase)} onClick={() => onPhase(phase)} />
      </div>
      <div className="tc-link-pair">
        <Select size="sm" aria-label="Task for selected files" disabled={busy || !common} value={task} onChange={setTask}
          style={{ width: 212 }} title={available.find((t) => t.key === task)?.summary}
          options={[{ value: '', label: common ? 'Pick a Task' : 'Select files in one Phase' },
            ...available.map((t) => ({ value: t.key, label: taskLabel(t, available) }))]} />
        <IconButton size="sm" icon="link" label="Link Task"
          disabled={busy || !common || !available.some((t) => t.key === task)} onClick={() => onTask(task)} />
      </div>
    </>
  );
}

export function UploadQuestion({ count, tasks, phases, busy, link, close }: Options & {
  count: number; link: (phase: string, task: string) => void; close: () => void;
}) {
  const [phase, setPhase] = useState('');
  const [task, setTask] = useState('');
  const phaseId = useId();
  const taskId = useId();
  const prompt = useRef<HTMLElement>(null);
  useEffect(() => { prompt.current?.querySelector('select')?.focus(); }, []);
  const available = tasks.filter((t) => t.phase === phase);
  return (
    <section ref={prompt} className="tc-tool-line tc-ask" aria-label="Link the files just uploaded" style={{ padding: 'var(--space-2) var(--space-3)' }}
      onKeyDown={(e) => { if (e.key === 'Escape' && !busy) close(); }}>
      <span>Link the {count === 1 ? 'file' : `${count} files`} just uploaded</span>
      <div className="tc-link-pair">
        <label htmlFor={phaseId}>Phase</label>
        <Select size="sm" id={phaseId} aria-label="Phase of the files just uploaded" disabled={busy} value={phase}
          style={{ width: 144 }} onChange={(value) => { setPhase(value); setTask(''); }}
          options={[{ value: '', label: 'Pick a phase' }, ...phases.map((p) => ({ value: p, label: p }))]} />
      </div>
      <div className="tc-link-pair">
        <label htmlFor={taskId}>Task</label>
        <Select size="sm" id={taskId} aria-label="Task of the files just uploaded" disabled={busy || !phase} value={task}
          style={{ width: 212 }} title={available.find((t) => t.key === task)?.summary} onChange={setTask}
          options={[{ value: '', label: 'Task (optional)' }, ...available.map((t) => ({ value: t.key, label: taskLabel(t, available) }))]} />
      </div>
      <Button size="sm" disabled={busy || !phases.includes(phase)} onClick={() => link(phase, task)}>Link</Button>
      <Button appearance="subtle" size="sm" disabled={busy} onClick={close}>Not now</Button>
      {!phases.length && <span className="eyebrow">Declare phases in Settings › Phase &amp; Task first.</span>}
    </section>
  );
}
