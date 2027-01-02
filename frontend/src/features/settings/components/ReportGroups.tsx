import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../../../shared/api/errors';
import { useVisibleAnken } from '../../../shared/api/queries';
import type { Schemas } from '../../../shared/api/types';
import { Button, Icon, IconButton, Select, TextField } from '../../../shared/ds';
import { affectedAnken, memberLabel } from '../../../shared/format/labels';
import { useEscape } from '../../../shared/ui/useEscape';
import { Loading, QueryError } from '../../../shared/ui/states';
import { moveItem, RowMoves } from '../../../shared/ui/RowMoves';
import { groupSettingsPreviewQuery, reportGroupsQuery, useDeleteReportGroup, useSaveReportGroup } from '../api';
import { ErrText, Section } from './common';

type Group = Schemas['ReportGroup'];

/** The groups of anken that Testing and the Daily Overview report on together. */
export function ReportGroups() {
  const groups = useQuery(reportGroupsQuery);
  const [editing, setEditing] = useState<Group | null>(null);
  const [deleting, setDeleting] = useState<Group | null>(null);
  if (groups.isPending) return <Loading />;
  if (groups.isError) return <QueryError error={groups.error} />;
  return (
    <Section title="Report groups" sub="Several anken reported together in Testing and on the Daily Overview.">
      {deleting && <DeleteGroupDialog group={deleting} close={() => setDeleting(null)} />}
      {editing ? <GroupEditor group={editing} groups={groups.data} close={() => setEditing(null)} /> : (
        <div style={{ border: '1px solid var(--border-subtle)', borderRadius: 12 }}>
          {groups.data.map((g) => (
            <div key={g.id} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,3fr) auto', gap: 12, alignItems: 'center', padding: '6px 8px 6px 14px', borderBottom: '1px solid var(--border-subtle)', overflowWrap: 'anywhere' }}>
              <b className="heading">{g.name}</b>
              <span>{g.members.map(memberLabel).join(', ') || 'No tracked anken'}</span>
              <span style={{ display: 'inline-flex', gap: 2 }}>
                <IconButton size="sm" icon="pencil" label={`Edit ${g.name}`} onClick={() => setEditing(g)} />
                <IconButton size="sm" icon="trash-2" label={`Delete ${g.name}`} onClick={() => setDeleting(g)} />
              </span>
            </div>
          ))}
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '10px 14px' }}>
            <Button appearance="secondary" iconBefore="plus" onClick={() => setEditing({ id: 0, name: '', members: [] })}>New group</Button>
            {!groups.data.length && <span className="muted">No group yet.</span>}
          </div>
        </div>
      )}
    </Section>
  );
}

function DeleteGroupDialog({ group, close }: { group: Group; close: () => void }) {
  const remove = useDeleteReportGroup();
  useEscape(close, !remove.isPending);
  return (
    <div className="scrim" onClick={remove.isPending ? undefined : close}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label="Delete report group"
        onClick={(e) => e.stopPropagation()} style={{ width: 'min(440px,100%)', overflowWrap: 'anywhere' }}>
        <span className="dialog-title">Delete report group</span>
        <div>Delete the report group “{group.name}”? Uploaded files will be kept.</div>
        {remove.isError && <ErrText>{errorMessage(remove.error)}</ErrText>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button autoFocus appearance="subtle" disabled={remove.isPending} onClick={close}>Cancel</Button>
          <Button disabled={remove.isPending} onClick={() => remove.mutate(group.id, { onSuccess: close })}>Confirm delete</Button>
        </div>
      </div>
    </div>
  );
}

function GroupEditor({ group, groups, close }: { group: Group; groups: Group[]; close: () => void }) {
  const tracked = useVisibleAnken();
  const [name, setName] = useState(group.name);
  const [members, setMembers] = useState(group.members);
  const save = useSaveReportGroup();
  const epics = members.map((m) => m.key);
  const preview = useQuery(groupSettingsPreviewQuery(group.id, epics));
  const impact = preview.data;
  const taken = new Set(groups.filter((g) => g.id !== group.id).flatMap((g) => g.members.map((m) => m.key)));
  const choices = tracked.filter((a) => !taken.has(a.key) && !epics.includes(a.key))
    .map((a) => ({ key: a.key, title: a.title, prefix: a.anken_prefix ?? null }));
  const move = (from: number, to: number) => {
    const next = [...members];
    moveItem(next, from, to);
    setMembers(next);
  };
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <b className="heading">{group.id ? `Edit ${group.name}` : 'New group'}</b>
      <TextField autoFocus label="Group name" value={name} onChange={setName} style={{ maxWidth: 440 }} />
      <Select label="Add anken" value="" style={{ maxWidth: 440 }} disabled={!choices.length}
        options={[{ value: '', label: 'Choose an anken' }, ...choices.map((m) => ({ value: m.key, label: memberLabel(m) }))]}
        onChange={(key) => {
          const chosen = choices.find((m) => m.key === key);
          if (chosen) setMembers([...members, chosen]);
        }} />
      <span className="eyebrow">Choose at least two anken in report order. An anken can be in one group only.</span>
      {members.map((m, i) => <div key={m.key} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <RowMoves name={m.key} i={i} count={members.length} move={move} removeLabel={`Remove ${m.key} from group`}
          remove={() => setMembers(members.filter((x) => x.key !== m.key))} />
        {memberLabel(m)}
      </div>)}
      {preview.isError && <ErrText>{errorMessage(preview.error)}</ErrText>}
      <div role="status">
        {preview.isSuccess && impact && (impact.changed.length > 0 || impact.off > 0) && (
          <div className="pm-note warn">
            <b><Icon name="triangle-alert" size={16} />Saving applies the Testing settings of {impact.source} to {affectedAnken(impact.changed, impact.off)}.</b>
          </div>
        )}
      </div>
      {save.isError && <ErrText>{errorMessage(save.error)}</ErrText>}
      <div style={{ display: 'flex', gap: 8 }}>
        <Button disabled={!name.trim() || members.length < 2 || !preview.isSuccess || preview.isFetching || save.isPending}
          onClick={() => save.mutate({ id: group.id, body: { name: name.trim(), epics } }, { onSuccess: close })}>
          Save group
        </Button>
        <Button appearance="subtle" disabled={save.isPending} onClick={close}>Cancel</Button>
      </div>
    </div>
  );
}
