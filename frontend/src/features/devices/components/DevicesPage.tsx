import { useQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../../../shared/api/errors';
import { can, membersQuery, useMe } from '../../../shared/api/queries';
import { Button, IconButton, Select, TextField } from '../../../shared/ds';
import { useToast } from '../../../shared/state/toast';
import { PageHead } from '../../../shared/ui/bits';
import { Loading, QueryError } from '../../../shared/ui/states';
import { catalogQuery, devicesQuery, useHideDevice, type DeviceRow } from '../api';
import { ExpiredChip, OverdueChip } from './Chips';
import { ConfirmDialog } from './ConfirmDialog';
import { DeviceDialog } from './DeviceDialog';
import { RequestDialog } from './RequestDialog';
import { dateTime, projectLabel, SOURCE_LABEL } from './labels';

const route = getRouteApi('/app/devices');

/** The devices of the team: what each is, where it comes from, which project uses it and who borrows it now. */
export function DevicesPage() {
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const me = useMe().data;
  const write = can(me, 'devices', 'write');
  const list = useQuery(devicesQuery);
  const catalog = useQuery(catalogQuery);
  const members = useQuery(membersQuery(null)).data ?? [];
  const hide = useHideDevice();
  const toast = useToast();
  const [editing, setEditing] = useState<DeviceRow | 'new' | null>(null);
  const [deleting, setDeleting] = useState<DeviceRow | null>(null);
  const [asking, setAsking] = useState<DeviceRow | null>(null);
  if (list.isPending || catalog.isPending) return <Loading />;
  if (list.isError) return <QueryError error={list.error} />;
  if (catalog.isError) return <QueryError error={catalog.error} />;
  const c = catalog.data;
  const name = (id?: string | null) => (id ? members.find((m) => m.id === id)?.name ?? id : '');
  const q = (search.q ?? '').trim().toLowerCase();
  const shown = list.data.filter((r) => (search.type == null || r.device.type_id === search.type)
    && (search.source == null || r.device.source === search.source)
    && (search.project == null || r.device.using_project_id === search.project)
    && (!q || r.device.asset_code.toLowerCase().includes(q) || r.device.name.toLowerCase().includes(q)));
  const setSearch = (p: Partial<typeof search>) => navigate({ search: (s) => ({ ...s, ...p }), replace: true });
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHead title="Devices" named>
        <TextField size="sm" iconBefore="search" aria-label="Find a device" placeholder="Asset code or name" value={search.q ?? ''}
          onChange={(v) => setSearch({ q: v || undefined })} />
        <Select aria-label="Type" value={search.type == null ? '' : String(search.type)} onChange={(v) => setSearch({ type: v ? Number(v) : undefined })}
          options={[{ value: '', label: 'All types' }, ...c.types.map((t) => ({ value: String(t.id), label: t.name }))]} />
        <Select aria-label="Source" value={search.source ?? ''} onChange={(v) => setSearch({ source: (v || undefined) as typeof search.source })}
          options={[{ value: '', label: 'All sources' }, { value: 'customer', label: 'Customer' }, { value: 'admin', label: 'Admin' }]} />
        <Select aria-label="Using project" value={search.project == null ? '' : String(search.project)}
          onChange={(v) => setSearch({ project: v ? Number(v) : undefined })}
          options={[{ value: '', label: 'All projects' }, ...c.projects.map((p) => ({ value: String(p.id), label: p.name }))]} />
        {write && <Button iconBefore="plus" onClick={() => setEditing('new')}>Add device</Button>}
      </PageHead>
      <div className="card card-clip dv-scroll">
        <table className="dv-table" aria-label="Devices">
          <thead>
            <tr>
              <th>Asset code</th><th>Device</th><th>Type</th><th>iOS / paper</th><th>Source</th><th>Imported</th><th>Expires</th>
              <th>Responsible project</th><th>Using project</th><th>Person using</th><th>Borrowed</th><th><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const d = r.device;
              const type = c.types.find((t) => t.id === d.type_id);
              const papers = d.paper_size_ids.map((id) => c.paper_sizes.find((p) => p.id === id)?.name ?? `#${id}`).join(', ');
              return (
                <tr key={d.id}>
                  <td className="mono">{d.asset_code}</td>
                  <td><div className="heading">{d.name}</div>{d.brand && <div className="eyebrow">{d.brand}</div>}{d.other_info && <div className="eyebrow">{d.other_info}</div>}</td>
                  <td>{type?.name}</td>
                  <td>{type?.kind === 'ios' ? (d.ios_version ? `iOS ${d.ios_version}` : '') : papers}</td>
                  <td>{SOURCE_LABEL[d.source]}</td>
                  <td className="mono">{d.imported_on}</td>
                  <td><span className="mono">{d.expires_on ?? ''}</span>{r.expired && <> <ExpiredChip /></>}</td>
                  <td>{projectLabel(d.responsible, c)}</td>
                  <td>{c.projects.find((p) => p.id === d.using_project_id)?.name}</td>
                  <td>{name(d.using_member_id)}</td>
                  <td>
                    {r.open && (
                      <>
                        <div>{name(r.open.borrower_id)} · {projectLabel(r.open.project, c)}</div>
                        <div className="eyebrow">{r.open.status === 'handed_over' ? 'until' : 'from'} {dateTime(r.open.status === 'handed_over' ? r.open.to : r.open.from)}</div>
                        {r.overdue && <OverdueChip />}
                      </>
                    )}
                  </td>
                  <td>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <IconButton icon="send" size="sm" label={`Request ${d.asset_code}`} onClick={() => setAsking(r)} />
                      {write && (<>
                        <IconButton icon="pencil" size="sm" label={`Edit ${d.asset_code}`} onClick={() => setEditing(r)} />
                        <IconButton icon="trash-2" size="sm" label={`Delete ${d.asset_code}`} onClick={() => setDeleting(r)} />
                      </>)}
                    </div>
                  </td>
                </tr>
              );
            })}
            {!shown.length && <tr><td colSpan={12} className="muted">No device matches.</td></tr>}
          </tbody>
        </table>
      </div>
      {editing && <DeviceDialog row={editing === 'new' ? undefined : editing} catalog={c} members={members} close={() => setEditing(null)} />}
      {asking && <RequestDialog row={asking} devices={list.data} catalog={c} members={members} write={write} close={() => setAsking(null)} />}
      {deleting && (
        <ConfirmDialog title={`Delete ${deleting.device.asset_code}`} action="Delete" busy={hide.isPending} close={() => setDeleting(null)}
          onConfirm={() => hide.mutate(deleting.device.id, { onSuccess: () => setDeleting(null), onError: (e) => toast(errorMessage(e), true) })}>
          {deleting.device.name} leaves the list. Its borrowings stay in History.
        </ConfirmDialog>
      )}
    </div>
  );
}
