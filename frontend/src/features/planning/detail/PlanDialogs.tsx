import { useState } from 'react';
import { errorMessage } from '../../../shared/api/errors';
import { useMeta } from '../../../shared/api/queries';
import { Button, DateField, Icon, IconButton, Select, TextField } from '../../../shared/ds';
import { f2 } from '../../../shared/format/dates';
import { useToast } from '../../../shared/state/toast';
import { useEscape } from '../../../shared/ui/useEscape';
import { useAutoAllocate, useSaveVersion, type DetailPlanView } from './api';
import { left } from './StepLine';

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

/** The problems Auto allocate refuses a phase for, as the plan has them: a row of the phase without its Task or one of its people. */
const ROW_FIELDS = new Set(['task', 'pic_ba', 'pic_bal', 'pic_jm']);

/**
 * Auto allocate of one phase: what is not planned yet of its lines is filled from the start date entered. The dialog says what it
 * would fill, and what the phase lacks first (Auto allocate is refused until each of its functions has its people).
 */
export function AutoAllocateDialog({ epic, phases, v, close }: { epic: string; phases: string[]; v: DetailPlanView; close: () => void }) {
  const toast = useToast();
  const auto = useAutoAllocate(epic);
  const today = useMeta().data?.today ?? '';
  const [phase, setPhase] = useState(phases[0] ?? '');
  // today until a date is entered: the meta may come after the dialog opens
  const [typed, setStart] = useState<string | null>(null);
  const start = typed ?? today;
  const rows = new Set(v.rows.filter((r) => !r.pushed_at && r.phase === phase).map((r) => r.id));
  const missing = [...new Set(v.issues.filter((i) => i.ref == null && ROW_FIELDS.has(i.field) && (i.row_id == null || rows.has(i.row_id)))
    .map((i) => i.message))];
  const open = v.lines.filter((l) => l.phase === phase && left(l));
  const hours = open.reduce((a, l) => a + l.plan_not_yet_h, 0);
  const run = () => auto.mutate({ phase, start }, {
    onSuccess: () => { toast(`${phase} planned from ${start.replaceAll('-', '/')}`); close(); },
    onError: (e) => toast(errorMessage(e), true),
  });
  return (
    <Dialog label="Auto allocate" close={close}>
      <span className="eyebrow">Fills what is not planned yet of the phase's lines from the start date, keeping members within their hours and steps in order. Hours you typed and people you picked stay; nobody is picked for an empty BA / BAL / JM.</span>
      <Select label="Phase" value={phase} onChange={setPhase} options={phases.map((p) => ({ value: p, label: p }))} />
      <DateField label="Start" value={start} onChange={setStart} />
      {missing.length > 0 ? (
        <div className="pm-note bad" role="note" aria-label="Needed first">
          <b><Icon name="circle-alert" size={14} />Fix these first: Auto allocate is refused until then</b>
          {missing.map((m) => <span key={m}>{m}</span>)}
        </div>
      ) : (
        <span className="pm-note" role="note">
          {open.length ? `Fills ${f2(hours)}h not planned yet on ${open.length} step${open.length === 1 ? '' : 's'} of ${phase}.` : `Every hour of ${phase} is planned already.`}
        </span>
      )}
      <div style={{ display: 'flex', gap: 8 }}>
        <span className="spacer" />
        <Button appearance="subtle" onClick={close}>Cancel</Button>
        <Button disabled={!phase || !start || missing.length > 0 || auto.isPending} onClick={run}>{auto.isPending ? 'Allocating…' : 'Auto allocate'}</Button>
      </div>
    </Dialog>
  );
}

/**
 * Save version: a snapshot of the plan, and of the Master schedule made from it, with why it is saved. What is not in Jira yet is
 * said before (the save is refused until every line is pushed); whether Jira still has what the app has is checked on saving.
 */
export function SaveVersionDialog({ epic, v, close }: { epic: string; v: DetailPlanView; close: () => void }) {
  const toast = useToast();
  const version = useSaveVersion(epic);
  const [reason, setReason] = useState('');
  const rows = v.rows.filter((r) => !r.pushed_at).length;
  const changed = v.lines.filter((l) => l.issue_key != null && l.pending).length;
  const save = () => version.mutate({ reason }, {
    onSuccess: () => { toast('Version saved'); close(); },
    onError: (e) => toast(errorMessage(e), true),
  });
  return (
    <Dialog label="Save version" close={close}>
      <span className="eyebrow">Keeps a snapshot of the plan and of the Master schedule. The first one is the anken's Baseline plan; every line must be in Jira, pushed and up to date.</span>
      {(rows > 0 || changed > 0) && (
        <div className="pm-note warn" role="note" aria-label="Push first">
          <b><Icon name="triangle-alert" size={14} />Push first: the version is refused until the plan is in Jira</b>
          {rows > 0 && <span>{`${rows} function${rows === 1 ? '' : 's'} not in Jira yet`}</span>}
          {changed > 0 && <span>{`${changed} sub-task${changed === 1 ? '' : 's'} changed here, not pushed`}</span>}
        </div>
      )}
      <TextField label="Reason" value={reason} onChange={setReason} placeholder="e.g. Kick-off" autoFocus />
      <div style={{ display: 'flex', gap: 8 }}>
        <span className="spacer" />
        <Button appearance="subtle" onClick={close}>Cancel</Button>
        <Button disabled={!reason.trim() || version.isPending} onClick={save}>{version.isPending ? 'Saving…' : 'Save version'}</Button>
      </div>
    </Dialog>
  );
}
