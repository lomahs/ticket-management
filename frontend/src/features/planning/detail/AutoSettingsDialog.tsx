import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError, errorMessage } from '../../../shared/api/errors';
import { Button, DateField, IconButton, TextField } from '../../../shared/ds';
import { useToast } from '../../../shared/state/toast';
import { Loading, QueryError } from '../../../shared/ui/states';
import { useEscape } from '../../../shared/ui/useEscape';
import { masterScheduleQuery } from '../schedule/api';
import { autoSettingsQuery, useSaveAutoSettings, type AutoAllocSettings } from './api';

const GROUPS: [string, string][] = [['create', 'Create'], ['balr', 'BAL Review'], ['jmr', 'JM Review'], ['fix', 'Fix comment']];

interface Draft { starts: Record<string, string>; ba: string; bal: string; tasks: Record<string, string>; under: string }

const text = (n: number | null | undefined) => (n == null ? '' : String(n));
const draftOf = (s: AutoAllocSettings): Draft => ({
  starts: { ...s.phase_start }, ba: text(s.max_effort_ba), bal: text(s.max_effort_bal),
  tasks: Object.fromEntries(GROUPS.map(([k]) => [k, text(s.max_tasks[k])])), under: text(s.under_effort_h),
});
const num = (v: string) => (v.trim() === '' ? null : Number(v));

/** How Auto allocate fills the plan of this anken: where each phase starts, how much a day holds, and the most tasks of a day. */
export function AutoSettingsDialog({ epic, close }: { epic: string; close: () => void }) {
  const q = useQuery(autoSettingsQuery(epic));
  const master = useQuery(masterScheduleQuery(epic));
  useEscape(close);
  return (
    <div className="scrim" onClick={close}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label="Auto allocate settings" onClick={(e) => e.stopPropagation()}
        style={{ width: 'min(560px,100%)', maxHeight: 'calc(100vh - 48px)', overflowY: 'auto' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="dialog-title" style={{ flex: 1 }}>Auto allocate settings</span>
          <IconButton icon="x" label="Close" size="sm" onClick={close} />
        </div>
        {q.isPending || master.isPending ? <Loading />
          : q.isError ? <QueryError error={q.error} />
            : <Form epic={epic} saved={q.data} phases={(master.data?.current?.phases ?? []).map((p) => ({ name: p.phase, start: p.start }))} close={close} />}
      </div>
    </div>
  );
}

function Form({ epic, saved, phases, close }: { epic: string; saved: AutoAllocSettings; phases: { name: string; start: string }[]; close: () => void }) {
  const toast = useToast();
  const save = useSaveAutoSettings(epic);
  const [d, setD] = useState<Draft>(() => draftOf(saved));
  const [err, setErr] = useState<ApiError | null>(null);
  const edit = (p: Partial<Draft>) => { setErr(null); setD((x) => ({ ...x, ...p })); };
  const submit = () => save.mutate({
    phase_start: d.starts, max_effort_ba: num(d.ba), max_effort_bal: num(d.bal),
    max_tasks: Object.fromEntries(GROUPS.map(([k]) => [k, num(d.tasks[k] ?? '')])), under_effort_h: num(d.under),
  }, {
    onSuccess: () => { toast('Auto allocate settings saved · run Auto allocate to plan with them'); close(); },
    onError: (e) => (e instanceof ApiError && e.errors.length ? setErr(e) : toast(errorMessage(e), true)),
  });
  return (
    <>
      <span className="eyebrow">Auto allocate starts a step the day after the step before it ends. Empty fields keep the master schedule and the allocation.</span>
      <div className="title">Start of each phase</div>
      {phases.length === 0 && <span className="eyebrow">Save a master schedule first.</span>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(200px,1fr))', gap: 10 }}>
        {phases.map((p) => (
          <DateField key={p.name} label={`${p.name} · master ${p.start.replaceAll('-', '/')}`} value={d.starts[p.name] ?? ''}
            onChange={(v) => edit({ starts: { ...d.starts, [p.name]: v } })} aria-invalid={!!err?.field(`phase_start.${p.name}`)} />
        ))}
      </div>
      <div className="title">Max plan effort a day (h)</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <TextField label="BA" type="number" value={d.ba} onChange={(v) => edit({ ba: v })} placeholder="Allocation" aria-invalid={!!err?.field('max_effort_ba')} />
        <TextField label="BAL" type="number" value={d.bal} onChange={(v) => edit({ bal: v })} placeholder="Allocation" aria-invalid={!!err?.field('max_effort_bal')} />
      </div>
      <div className="title">Max tasks a day, per member</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 10 }}>
        {GROUPS.map(([k, label]) => (
          <TextField key={k} label={label} type="number" value={d.tasks[k] ?? ''} placeholder="No cap"
            onChange={(v) => edit({ tasks: { ...d.tasks, [k]: v } })} aria-invalid={!!err?.field(`max_tasks.${k}`)} />
        ))}
      </div>
      <TextField label="Mark a day under effort when it is this many hours below the max (h)" type="number" value={d.under}
        onChange={(v) => edit({ under: v })} aria-invalid={!!err?.field('under_effort_h')} />
      {err && <div role="alert" style={{ fontSize: 12, fontWeight: 600, color: 'var(--hl-red-fg)' }}>{err.errors.map((x) => x.message).join(' ')}</div>}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span className="spacer" />
        <Button appearance="subtle" onClick={close}>Cancel</Button>
        <Button disabled={save.isPending} onClick={submit}>{save.isPending ? 'Saving…' : 'Save'}</Button>
      </div>
    </>
  );
}
