import { useContext, useRef, useState, type ReactNode } from 'react';
import { errorMessage } from '../../../../shared/api/errors';
import { Button, Icon } from '../../../../shared/ds';
import { InfoButton } from '../../../../shared/ui/InfoButton';
import { useEscape } from '../../../../shared/ui/useEscape';
import { useToast } from '../../../../shared/state/toast';
import { useSaveConfig } from '../../api';
import { toneOf } from '../../model/tone';
import { ConfigContext } from './ConfigContext';

/** Changes a copy of the draft in place: `edit((d) => { d.statuses[0].label = 'OK'; })`. */
export type Edit<T> = (change: (draft: T) => void) => void;

/**
 * One setting of the Testing config: a draft of its JSON, edited by `children`, saved whole. Keys the screen does not show
 * (the old app's badge classes) are kept as they are. The server checks the setting on Save and its message shows here.
 */
export function ConfigCard<T>({ name, title, sub, json, editable, children }: {
  name: string; title: string; sub: ReactNode; json: string; editable: boolean;
  children: (draft: T, edit: Edit<T>) => ReactNode;
}) {
  const toast = useToast();
  const { anken, affected, own, conflict } = useContext(ConfigContext);
  const save = useSaveConfig(anken);
  const [confirm, setConfirm] = useState(false);
  const card = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const cancel = () => {
    setConfirm(false);
    trigger.current?.focus();
  };
  useEscape(cancel, confirm && !save.isPending);
  const neutral = toneOf('neutral');
  const isOwn = own.includes(name);
  const [edits, setEdits] = useState<T | null>(null);
  const saved = JSON.parse(json) as T;
  const draft = edits ?? saved;
  const [error, setError] = useState<string | null>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const edit: Edit<T> = (change) => setEdits((d) => {
    const copy = structuredClone(d ?? saved);
    change(copy);
    return copy;
  });
  const run = (reset: boolean) => {
    setError(null);
    save.mutateAsync(reset ? { name } : { name, json: draft }).then(() => {
      setConfirm(false);
      setEdits((current) => reset || current === draft ? null : current);
      if (reset) card.current?.focus();
      toast(reset ? `${title} now uses the shared setting` : `${title} saved`, 'success');
    }, (e: unknown) => { setConfirm(false); setError(errorMessage(e)); });
  };
  return (
    <section ref={card} tabIndex={-1} className="card" aria-label={title} style={{ minWidth: 0 }}>
      {confirm && (
        <div className="scrim" onClick={save.isPending ? undefined : cancel}>
          <div className="dialog" role="dialog" aria-modal="true" aria-label="Use shared setting"
            onClick={(e) => e.stopPropagation()} style={{ width: 'min(440px,100%)', overflowWrap: 'anywhere' }}>
            <span className="dialog-title">Use shared setting?</span>
            <div>{affected} will use the shared setting. The saved one is removed.</div>
            {dirty && <div>Unsaved changes will be discarded.</div>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <Button autoFocus appearance="subtle" disabled={save.isPending} onClick={cancel}>Cancel</Button>
              <Button disabled={save.isPending || conflict} onClick={() => run(true)}>Use shared setting</Button>
            </div>
          </div>
        </div>
      )}
      <div className="tc-bar">
        <span className="title">{title}</span>
        <InfoButton className="tc-config-info" tipClassName="tc-fresh-tip" label={`About ${title}`}>{sub}</InfoButton>
        {anken && <span className="tc-chip" style={{ background: neutral.bg, color: neutral.fg }}>{isOwn ? 'Own setting' : 'Shared setting'}</span>}
        {dirty && <span className="tc-chip" style={{ background: 'var(--tr-warn-bg)', color: 'var(--tr-warn)' }}><Icon name="pencil" size={12} />Unsaved</span>}
        <span className="spacer" />
        {editable ? (
          <>
            {anken && isOwn && <Button appearance="subtle" size="sm" disabled={conflict || save.isPending}
              onClick={(e) => { trigger.current = e.currentTarget; setConfirm(true); }}>Use shared setting</Button>}
            <Button appearance="subtle" size="sm" iconBefore="undo-2" disabled={!dirty && !error} onClick={() => { setEdits(null); setError(null); }}>Revert</Button>
            <Button size="sm" iconBefore="save" disabled={conflict || !dirty || save.isPending} onClick={() => run(false)}>Save</Button>
          </>
        ) : (
          <span className="eyebrow" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Icon name="lock" size={12} />Only admins change these settings.</span>
        )}
      </div>
      {error && <div role="alert" className="tc-error" style={{ padding: '10px 16px 0' }}><Icon name="triangle-alert" size={14} />{error}</div>}
      <fieldset disabled={!editable} className="tc-fieldset">{children(draft, edit)}</fieldset>
    </section>
  );
}
