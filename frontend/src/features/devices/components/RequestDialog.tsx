import { useState } from 'react';
import { ApiError, errorMessage } from '../../../shared/api/errors';
import type { Member } from '../../../shared/api/types';
import { Button, IconButton, Select, TextField } from '../../../shared/ds';
import { useEscape } from '../../../shared/ui/useEscape';
import { useRequestBorrowing, type Catalog, type DeviceRow } from '../api';
import { parseProject, projectOptions } from './labels';

/**
 * Asks to borrow a device for another project from one time to another. The device's responsible project is not offered: a
 * borrowing is only for lending to another project. Only a write user picks the borrower; anyone else asks for themselves.
 */
export function RequestDialog({ row, devices, catalog, members, write, close }: {
  row?: DeviceRow; devices: DeviceRow[]; catalog: Catalog; members: Member[]; write: boolean; close: () => void;
}) {
  const request = useRequestBorrowing();
  const [deviceId, setDeviceId] = useState(row ? String(row.device.id) : '');
  const [project, setProject] = useState('');
  const [borrower, setBorrower] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<ApiError | null>(null);
  useEscape(close);
  const device = devices.find((r) => String(r.device.id) === deviceId)?.device;
  const title = row ? `Request ${row.device.asset_code}` : 'New request';
  const ref = parseProject(project);
  const ready = device && ref && from && to;
  const submit = () => {
    if (!device || !ref) return;
    request.mutate(
      { device_id: device.id, borrower_id: write && borrower ? borrower : null, project: ref, from, to, note },
      { onSuccess: close, onError: (e) => setError(e instanceof ApiError ? e : new ApiError(0, 'error', errorMessage(e))) },
    );
  };
  const err = (name: string) => error?.field(name) && <span role="alert" className="dv-error">{error.field(name)}</span>;
  return (
    <div className="scrim" onClick={close}>
      <div className="dialog dv-dialog" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()} style={{ width: 'min(560px,100%)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="dialog-title" style={{ flex: 1 }}>{title}</span>
          <IconButton icon="x" label="Close" size="sm" onClick={close} />
        </div>
        <div className="dv-form">
          {!row && (
            <div style={{ gridColumn: '1 / -1' }}>
              <Select label="Device" value={deviceId} onChange={(v) => { setDeviceId(v); setProject(''); }}
                options={[{ value: '', label: 'Pick a device', disabled: true }, ...devices.map((r) => ({ value: String(r.device.id), label: `${r.device.asset_code} · ${r.device.name}` }))]} />
              {err('device_id')}
            </div>
          )}
          {write && (
            <div>
              <Select label="Borrower" value={borrower} onChange={setBorrower}
                options={[{ value: '', label: 'Me' }, ...members.map((m) => ({ value: m.id, label: m.full_name || m.name }))]} />
              {err('borrower_id')}
            </div>
          )}
          <div style={write ? undefined : { gridColumn: '1 / -1' }}>
            <Select label="Project" value={project} onChange={setProject} disabled={!device}
              options={[{ value: '', label: 'Pick a project', disabled: true }, ...projectOptions(catalog, device?.responsible)]} />
            {err('project')}
          </div>
          <div><TextField label="From" type="datetime-local" value={from} onChange={setFrom} />{err('from')}</div>
          <div><TextField label="Expected return" type="datetime-local" value={to} min={from || undefined} onChange={setTo} />{err('to')}</div>
          <TextField label="Note" value={note} onChange={setNote} style={{ gridColumn: '1 / -1' }} />
        </div>
        {error && !error.errors.some((e) => e.field) && <div role="alert" className="dv-error">{error.message}</div>}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="spacer" />
          <Button appearance="subtle" onClick={close}>Cancel</Button>
          <Button disabled={!ready || request.isPending} onClick={submit}>Send request</Button>
        </div>
      </div>
    </div>
  );
}
