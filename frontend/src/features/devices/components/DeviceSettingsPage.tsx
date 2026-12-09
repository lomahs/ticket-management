import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../../../shared/api/errors';
import { can, useMe } from '../../../shared/api/queries';
import { Button, IconButton, Select, TextField } from '../../../shared/ds';
import { PageHead, Section } from '../../../shared/ui/bits';
import { Loading, QueryError } from '../../../shared/ui/states';
import { catalogQuery, useDeleteCatalogItem, useSaveCatalogItem, type CatalogKind } from '../api';

type Kind = 'ios' | 'printer' | 'other';
const KINDS: { value: Kind; label: string }[] = [{ value: 'ios', label: 'iOS' }, { value: 'printer', label: 'Printer' }, { value: 'other', label: 'Other' }];
const KIND_LABEL = Object.fromEntries(KINDS.map((k) => [k.value, k.label])) as Record<Kind, string>;

interface Item { id: number; name: string; kind?: Kind }

/** The lists the Devices area picks from: device types (each of a kind), paper sizes and projects. */
export function DeviceSettingsPage() {
  const write = can(useMe().data, 'devices', 'write');
  const catalog = useQuery(catalogQuery);
  if (catalog.isPending) return <Loading />;
  if (catalog.isError) return <QueryError error={catalog.error} />;
  const c = catalog.data;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <PageHead title="Device settings" named />
      <div className="dv-settings">
        <CatalogList kind="types" title="Types" sub="The kind decides the fields: iOS version for iOS, paper sizes for Printer" noun="type"
          items={c.types} write={write} />
        <CatalogList kind="paper-sizes" title="Paper sizes" sub="What a printer can print on" noun="paper size" items={c.paper_sizes} write={write} />
        <CatalogList kind="projects" title="Projects" sub="Projects that are not anken, for using and borrowing a device" noun="project"
          items={c.projects} write={write} />
      </div>
    </div>
  );
}

function CatalogList({ kind, title, sub, noun, items, write }: {
  kind: CatalogKind; title: string; sub: string; noun: string; items: Item[]; write: boolean;
}) {
  const save = useSaveCatalogItem();
  const remove = useDeleteCatalogItem();
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Item | null>(null);
  const [draft, setDraft] = useState<{ name: string; kind: Kind }>({ name: '', kind: 'other' });
  const [added, setAdded] = useState<{ name: string; kind: Kind }>({ name: '', kind: 'other' });
  const typed = kind === 'types';
  const fail = (e: unknown) => setError(errorMessage(e));
  const busy = save.isPending || remove.isPending;
  const add = () => {
    if (!added.name.trim()) return;
    setError(null);
    save.mutate({ kind, name: added.name.trim(), typeKind: added.kind }, { onSuccess: () => setAdded({ name: '', kind: 'other' }), onError: fail });
  };
  const rename = () => {
    if (!editing || !draft.name.trim()) return;
    setError(null);
    save.mutate({ kind, id: editing.id, name: draft.name.trim(), typeKind: draft.kind }, { onSuccess: () => setEditing(null), onError: fail });
  };
  return (
    <Section title={title} sub={sub} pad={false}>
      <ul className="dv-list" style={{ margin: 0, padding: 0, listStyle: 'none' }}>
        {items.map((it) => (
          <li key={it.id}>
            {editing?.id === it.id ? (
              <>
                <TextField size="sm" aria-label={`Name of ${it.name}`} value={draft.name} onChange={(v) => setDraft({ ...draft, name: v })}
                  onKeyDown={(e) => { if (e.key === 'Enter') rename(); if (e.key === 'Escape') setEditing(null); }} style={{ flex: 1 }} />
                {typed && <Select aria-label={`Kind of ${it.name}`} value={draft.kind} onChange={(v) => setDraft({ ...draft, kind: v as Kind })} options={KINDS} />}
                <Button size="sm" disabled={busy || !draft.name.trim()} onClick={rename}>Save</Button>
                <Button size="sm" appearance="subtle" onClick={() => setEditing(null)}>Cancel</Button>
              </>
            ) : (
              <>
                <span className="heading" style={{ flex: 1 }}>{it.name}</span>
                {typed && it.kind && <span className="muted">{KIND_LABEL[it.kind]}</span>}
                {write && (
                  <>
                    <IconButton icon="pencil" size="sm" label={`Rename ${it.name}`}
                      onClick={() => { setError(null); setEditing(it); setDraft({ name: it.name, kind: it.kind ?? 'other' }); }} />
                    <IconButton icon="trash-2" size="sm" label={`Delete ${it.name}`} disabled={busy}
                      onClick={() => { setError(null); remove.mutate({ kind, id: it.id }, { onError: fail }); }} />
                  </>
                )}
              </>
            )}
          </li>
        ))}
        {!items.length && <li className="muted">No {noun} yet.</li>}
        {write && (
          <li>
            <TextField size="sm" aria-label={`New ${noun}`} placeholder={`New ${noun}`} value={added.name} onChange={(v) => setAdded({ ...added, name: v })}
              onKeyDown={(e) => { if (e.key === 'Enter') add(); }} style={{ flex: 1 }} />
            {typed && <Select aria-label={`Kind of the new ${noun}`} value={added.kind} onChange={(v) => setAdded({ ...added, kind: v as Kind })} options={KINDS} />}
            <Button size="sm" appearance="secondary" iconBefore="plus" disabled={busy || !added.name.trim()} onClick={add}>Add</Button>
          </li>
        )}
      </ul>
      {error && <div role="alert" className="dv-error" style={{ padding: '0 16px 12px' }}>{error}</div>}
    </Section>
  );
}
