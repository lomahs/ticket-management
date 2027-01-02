import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../../../../shared/api/errors';
import { useVisibleAnken } from '../../../../shared/api/queries';
import type { Schemas } from '../../../../shared/api/types';
import { Button, Icon, IconButton, Select, TextField } from '../../../../shared/ds';
import { memberLabel } from '../../../../shared/format/labels';
import { useEscape } from '../../../../shared/ui/useEscape';
import { Loading, QueryError } from '../../../../shared/ui/states';
import { groupsQuery, useDeleteGroup, useSaveGroup } from '../../api';
import { moveItem, RowMoves } from './fields';

type Group = Schemas['ReportGroup'];

export function ReportGroupsCard() {
  const groups = useQuery(groupsQuery);
  const [editing, setEditing] = useState<Group | null>(null);
  const [deleting, setDeleting] = useState<Group | null>(null);
  if (groups.isPending) return <Loading />;
  if (groups.isError) return <QueryError error={groups.error} />;
  if (editing) return <GroupEditor group={editing} close={() => setEditing(null)} />;
  return (
    <section className="card" aria-label="Report groups">
      <div className="tc-bar">
        <span className="title">Report groups</span><span className="spacer" />
        <Button size="sm" iconBefore="plus" disabled={!!deleting}
          onClick={() => setEditing({ id: 0, name: '', members: [] })}>New group</Button>
      </div>
      {deleting && <DeleteGroupDialog group={deleting} close={() => setDeleting(null)} />}
      {!groups.data.length ? <div className="empty-row">Create a group to report on several anken together.</div> :
        <div className="tc-tool-scroll"><table className="tc-table">
          <thead><tr><th>Name</th><th>Anken</th><th>Actions</th></tr></thead>
          <tbody>{groups.data.map((g) => (
            <tr key={g.id}><td>{g.name}</td><td>{g.members.map(memberLabel).join(', ') || 'No tracked anken'}</td>
              <td>
                <IconButton size="sm" icon="pencil" label={`Edit ${g.name}`} disabled={!!deleting} onClick={() => setEditing(g)} />
                <IconButton size="sm" icon="trash-2" label={`Delete ${g.name}`} disabled={!!deleting} onClick={() => setDeleting(g)} />
              </td>
            </tr>
          ))}</tbody>
        </table></div>}
    </section>
  );
}

function GroupError({ error }: { error: unknown }) {
  return <div className="tc-error" role="alert"><Icon name="triangle-alert" size={14} />{errorMessage(error)}</div>;
}

function DeleteGroupDialog({ group, close }: { group: Group; close: () => void }) {
  const remove = useDeleteGroup();
  useEscape(close, !remove.isPending);
  return (
    <div className="scrim" onClick={remove.isPending ? undefined : close}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label="Delete report group"
        onClick={(e) => e.stopPropagation()} style={{ width: 'min(440px,100%)', overflowWrap: 'anywhere' }}>
        <span className="dialog-title">Delete report group</span>
        <div>Delete the report group “{group.name}”? Uploaded files will be kept.</div>
        {remove.isError && <GroupError error={remove.error} />}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button autoFocus appearance="subtle" disabled={remove.isPending} onClick={close}>Cancel</Button>
          <Button disabled={remove.isPending} onClick={() => remove.mutate(group.id, { onSuccess: close })}>Confirm delete</Button>
        </div>
      </div>
    </div>
  );
}

function GroupEditor({ group, close }: { group: Group; close: () => void }) {
  const tracked = useVisibleAnken();
  const [name, setName] = useState(group.name);
  const [members, setMembers] = useState(group.members);
  const save = useSaveGroup();
  const choices = tracked.filter((a) => !members.some((m) => m.key === a.key))
    .map((a) => ({ key: a.key, title: a.title, prefix: a.anken_prefix ?? null }));
  const move = (from: number, to: number) => {
    const next = [...members];
    moveItem(next, from, to);
    setMembers(next);
  };
  return (
    <section className="card" style={{ padding: 16, display: 'grid', gap: 12 }}>
      <span className="title">{group.id ? 'Edit report group' : 'New report group'}</span>
      <TextField autoFocus label="Group name" value={name} onChange={setName} style={{ maxWidth: 440 }} />
      <Select label="Add anken" value="" style={{ maxWidth: 440 }} disabled={!choices.length}
        options={[{ value: '', label: 'Choose an anken' }, ...choices.map((m) => ({ value: m.key, label: memberLabel(m) }))]}
        onChange={(key) => {
          const chosen = choices.find((m) => m.key === key);
          if (chosen) setMembers([...members, chosen]);
        }} />
      <span className="eyebrow">Choose at least two anken in report order.</span>
      {members.map((m, i) => <div key={m.key} className="tc-daily-row">
        <RowMoves name={m.key} i={i} count={members.length} move={move} removeLabel={`Remove ${m.key} from group`}
          remove={() => setMembers(members.filter((x) => x.key !== m.key))} />
        {memberLabel(m)}
      </div>)}
      {save.isError && <GroupError error={save.error} />}
      <div className="tc-daily-row">
        <Button disabled={!name.trim() || members.length < 2 || save.isPending}
          onClick={() => save.mutate({ id: group.id, body: { name: name.trim(), epics: members.map((m) => m.key) } }, { onSuccess: close })}>
          Save group
        </Button>
        <Button appearance="subtle" disabled={save.isPending} onClick={close}>Cancel</Button>
      </div>
    </section>
  );
}
