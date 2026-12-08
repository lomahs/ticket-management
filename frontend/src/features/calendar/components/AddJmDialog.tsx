import { useState } from 'react';
import { ApiError, errorMessage } from '../../../shared/api/errors';
import type { Schemas } from '../../../shared/api/types';
import { Button, IconButton, Select, TextField } from '../../../shared/ds';
import { useToast } from '../../../shared/state/toast';
import { useAddJm } from '../api';

type Country = NonNullable<Schemas['NewPersonIn']['country']>;

/** Adds the anken's JM as a person of the anken, so their leave is kept here like everyone else's (a JM never signs in). */
export function AddJmDialog({ epic, close }: { epic: string; close: () => void }) {
  const toast = useToast();
  const add = useAddJm();
  const [name, setName] = useState('');
  const [country, setCountry] = useState<Country>('JP');
  const [err, setErr] = useState<ApiError | null>(null);
  const submit = () => add.mutate({ name: name.trim(), role: 'JM', epics: [epic], country }, {
    onSuccess: (m) => { toast(`${m.name} (JM) added to ${epic}`); close(); },
    onError: (e) => (e instanceof ApiError && e.errors.length ? setErr(e) : toast(errorMessage(e), true)),
  });
  const nameErr = err?.field('name');
  return (
    <div className="scrim" onClick={close}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label="Add JM" onClick={(e) => e.stopPropagation()} style={{ width: 'min(420px,100%)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="dialog-title" style={{ flex: 1 }}>Add JM to <span className="mono">{epic}</span></span>
          <IconButton icon="x" label="Close" size="sm" onClick={close} />
        </div>
        <TextField label="Name" value={name} onChange={(v) => { setErr(null); setName(v); }} aria-invalid={!!nameErr} />
        {nameErr && <div role="alert" style={{ fontSize: 12, fontWeight: 600, color: 'var(--hl-red-fg)' }}>{nameErr}</div>}
        <Select label="Country (public holidays)" value={country} options={[{ value: 'JP', label: 'JP' }, { value: 'VN', label: 'VN' }]}
          onChange={(v) => setCountry(v as Country)} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="spacer" />
          <Button appearance="subtle" onClick={close}>Cancel</Button>
          <Button disabled={add.isPending || !name.trim()} onClick={submit}>Add</Button>
        </div>
      </div>
    </div>
  );
}
