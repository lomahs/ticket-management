import { useState } from 'react';
import type { Member, Schemas } from '../../../shared/api/types';
import { Button, DateField, IconButton, Select, TextField } from '../../../shared/ds';
import { useEscape } from '../../../shared/ui/useEscape';
import { useSaveDevice, type Catalog, type DeviceRow } from '../api';
import { useFieldErrors } from './fieldErrors';
import { parseProject, projectOptions, projectValue, SOURCE_LABEL } from './labels';

/** Today in local time (not UTC: east of Greenwich the UTC day is still yesterday early in the morning). */
const today = () => {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
};

/** Adds a device, or edits one: the iOS version and the paper sizes follow the kind of the type picked. */
export function DeviceDialog({ row, catalog, members, close }: { row?: DeviceRow; catalog: Catalog; members: Member[]; close: () => void }) {
  const save = useSaveDevice();
  const d = row?.device;
  const [f, setF] = useState({
    asset_code: d?.asset_code ?? '', name: d?.name ?? '', type_id: d ? String(d.type_id) : '', brand: d?.brand ?? '',
    ios_version: d?.ios_version ?? '', other_info: d?.other_info ?? '', source: d?.source ?? 'customer',
    imported_on: d?.imported_on ?? today(), expires_on: d?.expires_on ?? '', responsible: projectValue(d?.responsible),
    using_project_id: d ? String(d.using_project_id) : '', using_member_id: d?.using_member_id ?? '', paper: d?.paper_size_ids ?? [],
  });
  const errors = useFieldErrors();
  useEscape(close);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const kind = catalog.types.find((t) => String(t.id) === f.type_id)?.kind;
  const title = d ? `Edit ${d.asset_code}` : 'Add device';
  const responsible = parseProject(f.responsible);
  const submit = () => {
    const filled = errors.require([
      ['asset_code', 'Asset code', !!f.asset_code.trim()], ['name', 'Device name', !!f.name.trim()], ['type_id', 'Type', !!f.type_id],
      ['imported_on', 'Import date', !!f.imported_on], ['responsible', 'Responsible project', !!responsible],
      ['using_project_id', 'Using project', !!f.using_project_id],
    ]);
    if (!filled || !responsible) return;
    const body: Schemas['DeviceIn'] = {
      asset_code: f.asset_code.trim(), name: f.name.trim(), type_id: Number(f.type_id), brand: f.brand.trim(),
      ios_version: kind === 'ios' && f.ios_version.trim() ? f.ios_version.trim() : null, other_info: f.other_info,
      source: f.source, imported_on: f.imported_on, expires_on: f.expires_on || null, responsible,
      using_project_id: Number(f.using_project_id), using_member_id: f.using_member_id || null,
      paper_size_ids: kind === 'printer' ? f.paper : [],
    };
    const shown = ['asset_code', 'name', 'type_id', 'imported_on', 'expires_on', 'responsible', 'using_project_id', 'using_member_id',
      ...(kind === 'ios' ? ['ios_version'] : []), ...(kind === 'printer' ? ['paper_size_ids'] : [])];
    save.mutate({ id: d?.id, body }, { onSuccess: close, onError: (e) => errors.fail(e, shown) });
  };
  const toggle = (id: number) => set({ paper: f.paper.includes(id) ? f.paper.filter((x) => x !== id) : [...f.paper, id].sort((a, b) => a - b) });
  const err = errors.text;
  const mark = errors.props;
  return (
    <div className="scrim" onClick={close}>
      <div className="dialog dv-dialog" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="dialog-title" style={{ flex: 1 }}>{title}</span>
          <IconButton icon="x" label="Close" size="sm" onClick={close} />
        </div>
        <div className="dv-form">
          <div><TextField label="Asset code" mono {...mark('asset_code')} value={f.asset_code} onChange={(v) => set({ asset_code: v })} />{err('asset_code')}</div>
          <div><TextField label="Device name" {...mark('name')} value={f.name} onChange={(v) => set({ name: v })} />{err('name')}</div>
          <div>
            <Select label="Type" {...mark('type_id')} value={f.type_id} onChange={(v) => set({ type_id: v })}
              options={[{ value: '', label: 'Pick a type', disabled: true }, ...catalog.types.map((t) => ({ value: String(t.id), label: t.name }))]} />
            {err('type_id')}
          </div>
          <TextField label="Brand" value={f.brand} onChange={(v) => set({ brand: v })} />
          {kind === 'ios' && <div><TextField label="iOS version" {...mark('ios_version')} value={f.ios_version} onChange={(v) => set({ ios_version: v })} />{err('ios_version')}</div>}
          {kind === 'printer' && (
            <fieldset className="dv-fieldset" aria-label="Paper sizes" {...mark('paper_size_ids')}>
              <legend>Paper sizes</legend>
              {catalog.paper_sizes.map((p) => (
                <label key={p.id}><input type="checkbox" checked={f.paper.includes(p.id)} onChange={() => toggle(p.id)} aria-label={p.name} />{p.name}</label>
              ))}
              {err('paper_size_ids')}
            </fieldset>
          )}
          <Select label="Source" value={f.source} onChange={(v) => set({ source: v as typeof f.source })}
            options={(['customer', 'admin'] as const).map((s) => ({ value: s, label: SOURCE_LABEL[s] }))} />
          <DateField label="Import date" {...mark('imported_on')} value={f.imported_on} onChange={(v) => set({ imported_on: v })} />
          <div>
            <DateField label="Expiry date (optional)" {...mark('expires_on')} value={f.expires_on} onChange={(v) => set({ expires_on: v })} />
            {f.expires_on && <Button appearance="link" size="sm" onClick={() => set({ expires_on: '' })}>Clear expiry date</Button>}
            {err('expires_on')}
          </div>
          <div>
            <Select label="Responsible project" {...mark('responsible')} value={f.responsible} onChange={(v) => set({ responsible: v })}
              options={[{ value: '', label: 'Pick a project', disabled: true }, ...projectOptions(catalog, null, d?.responsible)]} />
            {err('responsible')}
          </div>
          <div>
            <Select label="Using project" {...mark('using_project_id')} value={f.using_project_id} onChange={(v) => set({ using_project_id: v })}
              options={[{ value: '', label: 'Pick a project', disabled: true }, ...catalog.projects.map((p) => ({ value: String(p.id), label: p.name }))]} />
            {err('using_project_id')}
          </div>
          <div>
            <Select label="Person using" {...mark('using_member_id')} value={f.using_member_id} onChange={(v) => set({ using_member_id: v })}
              options={[{ value: '', label: 'Nobody' }, ...members.map((m) => ({ value: m.id, label: m.full_name || m.name }))]} />
            {err('using_member_id')}
          </div>
          <TextField label="Other information" value={f.other_info} onChange={(v) => set({ other_info: v })} style={{ gridColumn: '1 / -1' }} />
        </div>
        {errors.general && <div role="alert" className="dv-error">{errors.general}</div>}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="spacer" />
          <Button appearance="subtle" onClick={close}>Cancel</Button>
          <Button disabled={save.isPending} onClick={submit}>Save</Button>
        </div>
      </div>
    </div>
  );
}
