import { useState } from 'react';
import { errorMessage } from '../../../shared/api/errors';
import { useMeta } from '../../../shared/api/queries';
import { Button, DateField, IconButton, Select, TextField } from '../../../shared/ds';
import { useToast } from '../../../shared/state/toast';
import { useEscape } from '../../../shared/ui/useEscape';
import { useAutoAllocate, useSaveVersion } from './api';

function Dialog({ label, close, children }: { label: string; close: () => void; children: React.ReactNode }) {
  useEscape(close);
  return (
    <div className="scrim" onClick={close}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={label} onClick={(e) => e.stopPropagation()} style={{ width: 'min(440px,100%)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="dialog-title" style={{ flex: 1 }}>{label}</span>
          <IconButton icon="x" label="Close" size="sm" onClick={close} />
        </div>
        {children}
      </div>
    </div>
  );
}

/** Auto allocate of one phase: what is not planned yet of its lines is filled from the start date entered. */
export function AutoAllocateDialog({ epic, phases, close }: { epic: string; phases: string[]; close: () => void }) {
  const toast = useToast();
  const auto = useAutoAllocate(epic);
  const today = useMeta().data?.today ?? '';
  const [phase, setPhase] = useState(phases[0] ?? '');
  // today until a date is entered: the meta may come after the dialog opens
  const [typed, setStart] = useState<string | null>(null);
  const start = typed ?? today;
  const run = () => auto.mutate({ phase, start }, {
    onSuccess: () => { toast(`${phase} planned from ${start.replaceAll('-', '/')}`); close(); },
    onError: (e) => toast(errorMessage(e), true),
  });
  return (
    <Dialog label="Auto allocate" close={close}>
      <span className="eyebrow">Fills what is not planned yet of the phase's lines from the start date, keeping members within their hours and steps in order. Hours you typed and people you picked stay; nobody is picked for an empty BA / BAL / JM.</span>
      <Select label="Phase" value={phase} onChange={setPhase} options={phases.map((p) => ({ value: p, label: p }))} />
      <DateField label="Start" value={start} onChange={setStart} />
      <div style={{ display: 'flex', gap: 8 }}>
        <span className="spacer" />
        <Button appearance="subtle" onClick={close}>Cancel</Button>
        <Button disabled={!phase || !start || auto.isPending} onClick={run}>{auto.isPending ? 'Allocating…' : 'Auto allocate'}</Button>
      </div>
    </Dialog>
  );
}

/** Save version: a snapshot of the plan, and of the Master schedule made from it, with why it is saved. */
export function SaveVersionDialog({ epic, close }: { epic: string; close: () => void }) {
  const toast = useToast();
  const version = useSaveVersion(epic);
  const [reason, setReason] = useState('');
  const save = () => version.mutate({ reason }, {
    onSuccess: () => { toast('Version saved'); close(); },
    onError: (e) => toast(errorMessage(e), true),
  });
  return (
    <Dialog label="Save version" close={close}>
      <span className="eyebrow">Keeps a snapshot of the plan and of the Master schedule. The first one is the anken's Baseline plan; every line must be in Jira, pushed and up to date.</span>
      <TextField label="Reason" value={reason} onChange={setReason} placeholder="e.g. Kick-off" autoFocus />
      <div style={{ display: 'flex', gap: 8 }}>
        <span className="spacer" />
        <Button appearance="subtle" onClick={close}>Cancel</Button>
        <Button disabled={!reason.trim() || version.isPending} onClick={save}>{version.isPending ? 'Saving…' : 'Save version'}</Button>
      </div>
    </Dialog>
  );
}
