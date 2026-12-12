import { useState, type ReactNode } from 'react';
import { errorMessage } from '../../../../shared/api/errors';
import { Button, Icon } from '../../../../shared/ds';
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
  const [draft, setDraft] = useState<T>(() => JSON.parse(json) as T);
  const [error, setError] = useState<string | null>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(JSON.parse(json));
  const edit: Edit<T> = (change) => setDraft((d) => {
    const copy = structuredClone(d);
    change(copy);
    return copy;
  });
  const run = () => {
    setError(null);
    save.mutateAsync({ name, json: draft }).then(() => toast(`${title} saved`, 'success'), (e: unknown) => setError(errorMessage(e)));
  };
  return (
    <section className="card" aria-label={title} style={{ minWidth: 0 }}>
      <div className="tc-bar">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, flex: 1 }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="title">{title}</span>
            {dirty && <span className="tc-chip" style={{ background: 'var(--hl-amber)', color: 'var(--hl-amber-fg)' }}><Icon name="pencil" size={12} />Unsaved</span>}
          </span>
          <span className="eyebrow">{sub}</span>
        </div>
        {editable ? (
          <>
            <Button appearance="subtle" size="sm" iconBefore="undo-2" disabled={!dirty && !error} onClick={() => { setDraft(JSON.parse(json) as T); setError(null); }}>Revert</Button>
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
