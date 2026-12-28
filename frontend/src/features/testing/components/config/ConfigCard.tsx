import { useState, type ReactNode } from 'react';
import { errorMessage } from '../../../../shared/api/errors';
import { Button, Icon } from '../../../../shared/ds';
import { InfoButton } from '../../../../shared/ui/InfoButton';
import { useToast } from '../../../../shared/state/toast';
import { useSaveConfig } from '../../api';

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
  const save = useSaveConfig();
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
  const run = () => {
    setError(null);
    save.mutateAsync({ name, json: draft }).then(() => {
      setEdits((current) => current === draft ? null : current);
      toast(`${title} saved`, 'success');
    }, (e: unknown) => setError(errorMessage(e)));
  };
  return (
    <section className="card" aria-label={title} style={{ minWidth: 0 }}>
      <div className="tc-bar">
        <span className="title">{title}</span>
        <InfoButton className="tc-config-info" tipClassName="tc-fresh-tip" label={`About ${title}`}>{sub}</InfoButton>
        {dirty && <span className="tc-chip" style={{ background: 'var(--tr-warn-bg)', color: 'var(--tr-warn)' }}><Icon name="pencil" size={12} />Unsaved</span>}
        <span className="spacer" />
        {editable ? (
          <>
            <Button appearance="subtle" size="sm" iconBefore="undo-2" disabled={!dirty && !error} onClick={() => { setEdits(null); setError(null); }}>Revert</Button>
            <Button size="sm" iconBefore="save" disabled={!dirty || save.isPending} onClick={run}>Save</Button>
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
