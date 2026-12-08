import { useState, type ReactNode } from 'react';
import { ApiError, errorMessage } from '../../../shared/api/errors';
import type { Schemas } from '../../../shared/api/types';
import { Button, IconButton, Select, TextField } from '../../../shared/ds';
import { f2 } from '../../../shared/format/dates';
import { useToast } from '../../../shared/state/toast';
import { useEscape } from '../../../shared/ui/useEscape';
import { useAddFunctions, useAddRow } from './api';

type Tasks = Schemas['TaskOption'][];

const taskOptions = (tasks: Tasks) => tasks.map((t) => ({ value: t.key, label: `${t.key} · ${t.summary}` }));
const NOTE = 'It is added to the estimation, so it counts in the phase\'s BA effort; save the master schedule again to move its End.';

/**
 * Functions (3 or 5 steps, each with its Create effort) or a ticket (its effort) the plan is missing; they go into the estimation.
 * Several functions of one Task are added at once, with the same number of steps.
 */
export function AddRowDialog({ epic, kind, tasks, close }: { epic: string; kind: 'function' | 'task'; tasks: Tasks; close: () => void }) {
  return kind === 'function' ? <AddFunctions epic={epic} tasks={tasks} close={close} /> : <AddTask epic={epic} tasks={tasks} close={close} />;
}

function Frame({ title, busy, close, children }: { title: string; busy: boolean; close: () => void; children: ReactNode }) {
  useEscape(close, !busy);
  return (
    <div className="scrim" onClick={close}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()} style={{ width: 'min(560px,100%)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="dialog-title" style={{ flex: 1 }}>{title}</span>
          <IconButton icon="x" label="Close" size="sm" onClick={close} />
        </div>
        {children}
      </div>
    </div>
  );
}

const Alert = ({ err }: { err: ApiError | null }) => (err
  ? <div role="alert" style={{ fontSize: 12, fontWeight: 600, color: 'var(--hl-red-fg)' }}>{err.errors.map((x) => x.message).join(' ')}</div> : null);

let nextId = 0;
const blank = () => ({ id: ++nextId, name: '', effort: '' });

function AddFunctions({ epic, tasks, close }: { epic: string; tasks: Tasks; close: () => void }) {
  const toast = useToast();
  const add = useAddFunctions(epic);
  const [task, setTask] = useState(tasks[0]?.key ?? '');
  const [steps, setSteps] = useState('5');
  const [fns, setFns] = useState(() => [blank()]);
  const [err, setErr] = useState<ApiError | null>(null);
  const edit = (id: number, p: Partial<{ name: string; effort: string }>) => { setErr(null); setFns((x) => x.map((f) => (f.id === id ? { ...f, ...p } : f))); };
  const remove = (id: number) => { setErr(null); setFns((x) => x.filter((f) => f.id !== id)); };
  // a row left empty is not one to add; a row half filled must be finished
  const filled = fns.filter((f) => f.name.trim() || f.effort.trim());
  const good = (f: { name: string; effort: string }) => !!f.name.trim() && Number(f.effort) > 0;
  const ok = !!task && filled.length > 0 && filled.every(good);
  const total = filled.reduce((s, f) => s + (Number(f.effort) || 0), 0);
  const submit = () => add.mutate({
    task_key: task, steps: Number(steps), functions: filled.map((f) => ({ function_name: f.name.trim(), create_effort_h: Number(f.effort) })),
  }, {
    onSuccess: () => { toast(filled.length === 1 ? `${filled[0].name.trim()} added to the estimation` : `${filled.length} functions added to the estimation`); close(); },
    onError: (e) => (e instanceof ApiError && e.errors.length ? setErr(e) : toast(errorMessage(e), true)),
  });
  return (
    <Frame title="Add function" busy={add.isPending} close={close}>
      <Select label="Task" value={task} onChange={(v) => { setErr(null); setTask(v); }} options={taskOptions(tasks)} />
      <Select label="Steps" value={steps} onChange={(v) => { setErr(null); setSteps(v); }}
        options={[{ value: '5', label: '5 steps (with JM)' }, { value: '3', label: '3 steps' }]} />
      <span className="eyebrow">Every function below takes these steps.</span>
      <div role="group" aria-label="Functions" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 130px 28px', gap: 8, fontSize: 12, fontWeight: 600, color: 'var(--text-heading)' }}>
          <span>Function</span><span>Create effort (h)</span><span />
        </div>
        {fns.map((f, i) => (
          <div key={f.id} style={{ display: 'grid', gridTemplateColumns: '1fr 130px 28px', gap: 8, alignItems: 'center' }}>
            <TextField aria-label={`Function ${i + 1}`} value={f.name} autoFocus={i > 0 && i === fns.length - 1}
              onChange={(v) => edit(f.id, { name: v })} aria-invalid={!!f.effort.trim() && !f.name.trim()} />
            <TextField aria-label={`Create effort (h), function ${i + 1}`} type="number" value={f.effort}
              onChange={(v) => edit(f.id, { effort: v })} aria-invalid={!!f.effort.trim() && !(Number(f.effort) > 0)}
              onKeyDown={(e) => { if (e.key === 'Enter' && i === fns.length - 1 && good(f)) setFns((x) => [...x, blank()]); }} />
            {fns.length > 1 ? <IconButton icon="trash-2" label={`Remove function ${i + 1}`} size="sm" onClick={() => remove(f.id)} /> : <span />}
          </div>
        ))}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Button appearance="subtle" size="sm" iconBefore="plus" onClick={() => setFns((x) => [...x, blank()])}>Add another function</Button>
          <span className="spacer" />
          {filled.length > 0 && <span className="eyebrow">{`${filled.length} function${filled.length === 1 ? '' : 's'} · ${f2(total)}h Create effort`}</span>}
        </div>
      </div>
      <Alert err={err} />
      <span className="eyebrow">{NOTE}</span>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span className="spacer" />
        <Button appearance="subtle" onClick={close}>Cancel</Button>
        <Button disabled={add.isPending || !ok} onClick={submit}>{filled.length > 1 ? `Add ${filled.length} functions` : 'Add'}</Button>
      </div>
    </Frame>
  );
}

function AddTask({ epic, tasks, close }: { epic: string; tasks: Tasks; close: () => void }) {
  const toast = useToast();
  const add = useAddRow(epic);
  const [f, setF] = useState({ task: tasks[0]?.key ?? '', name: '', effort: '' });
  const [err, setErr] = useState<ApiError | null>(null);
  const edit = (p: Partial<typeof f>) => { setErr(null); setF((x) => ({ ...x, ...p })); };
  const effort = Number(f.effort);
  const ok = f.task && f.name.trim() && f.effort.trim() && effort > 0;
  const submit = () => add.mutate({ task_key: f.task, function_name: f.name.trim(), steps: null, effort_h: effort }, {
    onSuccess: () => { toast(`${f.name.trim()} added to the estimation`); close(); },
    onError: (e) => (e instanceof ApiError && e.errors.length ? setErr(e) : toast(errorMessage(e), true)),
  });
  return (
    <Frame title="Add task" busy={add.isPending} close={close}>
      <Select label="Task" value={f.task} onChange={(v) => edit({ task: v })} options={taskOptions(tasks)} />
      <TextField label="Name" value={f.name} onChange={(v) => edit({ name: v })} aria-invalid={!!err?.field('function_name')} />
      <TextField label="Effort (h)" type="number" value={f.effort} onChange={(v) => edit({ effort: v })} aria-invalid={!!err?.field('effort_h')} />
      <Alert err={err} />
      <span className="eyebrow">{NOTE}</span>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span className="spacer" />
        <Button appearance="subtle" onClick={close}>Cancel</Button>
        <Button disabled={add.isPending || !ok} onClick={submit}>Add</Button>
      </div>
    </Frame>
  );
}
