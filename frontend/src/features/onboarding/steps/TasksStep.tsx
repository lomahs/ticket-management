import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../../../shared/api/errors';
import { useMe } from '../../../shared/api/queries';
import { Button, DateField, Select, TextField } from '../../../shared/ds';
import { useToast } from '../../../shared/state/toast';
import { Loading, QueryError } from '../../../shared/ui/states';
import { StructureEditor } from '../../../shared/ui/StructureEditor';
import {
  draftStructureQuery, onboardingMembersQuery, onboardingQuery, templateTasksQuery, useCreateTasks, useImportDraftStructure, usePreviewTasks,
  useSaveDraftStructure, useSaveProgress,
} from '../api';
import { StepShell } from '../components/StepShell';
import { useDebounced } from '../../../shared/state/debounce';

/** Step 2, Setting Phase: the anken's template Tasks; the missing ones are named by the Task pattern and created in one go. */
export function TasksStep({ epic }: { epic: string }) {
  const o = useQuery(onboardingQuery(epic));
  if (o.isPending) return <Loading />;
  if (o.isError) return <QueryError error={o.error} />;
  return <Tasks epic={epic} draft={o.data.draft} savedPrefix={o.data.anken_prefix} savedLabels={o.data.labels} />;
}

function Tasks({ epic, draft, savedPrefix, savedLabels }: { epic: string; draft: boolean; savedPrefix: string; savedLabels: string[] }) {
  const toast = useToast();
  const me = useMe().data;
  const [prefix, setPrefix] = useState(savedPrefix);
  const [names, setNames] = useState<Record<string, string>>({});
  const q = useQuery(templateTasksQuery(epic, useDebounced(prefix.trim(), 250)));
  const people = (useQuery(onboardingMembersQuery(epic)).data ?? []).filter((m) => m.in_anken);
  const [assignee, setAssignee] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [labels, setLabels] = useState(savedLabels.join(' '));
  const mine = me?.member_id;
  const who = assignee || (mine && people.some((m) => m.member_id === mine) ? mine : people[0]?.member_id ?? '');
  const progress = useSaveProgress(epic);
  const preview = usePreviewTasks(epic);
  const create = useCreateTasks(epic);
  const rows = q.data?.tasks ?? [];
  const missing = rows.filter((t) => !t.existing_key);
  const labelList = labels.split(/[\s,]+/).filter(Boolean);
  const body = () => ({
    anken_prefix: prefix.trim(), assignee_id: who, planned_start: start || null, planned_end: end || null, labels: labelList,
    tasks: missing.map((t) => ({ match: t.match, name: names[t.match] ?? t.name })),
  });
  return (
    <StepShell epic={epic} step="tasks" title="Setting Phase"
      sub={draft ? 'The anken has no epic yet, so its Phases & tasks are set here (they start as Settings › Phases & tasks for new anken and become the epic\'s once you link it). Its Tasks are named by the Task pattern (Settings › Name rules › Phase); the estimation and the plan use them as named here, and they are created in Jira once you link the epic.'
        : 'Every anken carries the Tasks of its template (Settings › Phases & tasks), named by the Task pattern (Settings › Name rules › Phase). Create the missing ones in one go. The labels go on the new Tasks and on the sub-tasks pushed from the Detail plan.'}
      canContinue={!draft || !!prefix.trim()}
      onSave={() => progress.mutateAsync({ step: 2, anken_prefix: prefix.trim(), labels: labelList })}>
      {draft && <DraftStructure epic={epic} />}
      <section className="card card-clip" aria-label="Setting Phase">
        <div style={{ padding: '12px 16px', display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 16, borderBottom: '1px solid var(--border-subtle)' }}>
          <TextField mono label="Anken prefix" placeholder="e.g. BookUI" value={prefix} onChange={setPrefix} style={{ width: 180 }} />
          <TextField mono label="Labels" placeholder="e.g. BookUI" value={labels} onChange={setLabels} style={{ width: 200 }} />
          <span className="eyebrow" style={{ paddingBottom: 10 }}>{q.data ? `Task pattern: ${q.data.task_rule}` : ''}</span>
          <span className="spacer" />
          <span className="eyebrow" style={{ paddingBottom: 10 }}>{draft ? (prefix.trim() ? `${rows.length} Tasks, created once the epic is linked` : 'Enter the anken prefix to name the Tasks')
            : `${rows.length - missing.length} found · ${missing.length} missing`}</span>
        </div>
        {q.isError ? <div style={{ padding: 16 }}><QueryError error={q.error} /></div> : !q.data ? <Loading /> : rows.length === 0 ? (
          <div style={{ padding: 16, color: 'var(--text-muted)' }}>The anken's template has no Tasks (Settings › Phases &amp; tasks).</div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', minWidth: 760, borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: 'left', fontSize: 11, color: 'var(--text-muted)' }}>
                  <th scope="col" style={{ padding: '8px 16px', fontWeight: 500 }}>Template Task</th>
                  <th scope="col" style={{ padding: 8, fontWeight: 500 }}>Phase</th>
                  <th scope="col" style={{ padding: 8, fontWeight: 500 }}>In the epic</th>
                  <th scope="col" style={{ padding: '8px 16px', fontWeight: 500 }}>Task to create</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => (
                  <tr key={t.match} style={{ borderTop: '1px solid var(--border-subtle)' }}>
                    <td style={{ padding: '8px 16px', fontWeight: 600 }}>{t.match}</td>
                    <td style={{ padding: 8 }}>{t.phase}</td>
                    <td style={{ padding: 8 }}>{t.existing_key ? <span style={{ font: '600 12px/1 var(--font-mono)' }}>{t.existing_key}</span>
                      : draft ? <span className="status-pill" style={{ background: 'var(--hl-amber)', color: 'var(--hl-amber-fg)' }}>No epic yet</span>
                      : <span className="status-pill" style={{ background: 'var(--hl-red)', color: 'var(--hl-red-fg)' }}>Missing</span>}</td>
                    <td style={{ padding: '6px 16px' }}>
                      {/* a draft's Tasks are named when they are created, after the epic is linked */}
                      {t.existing_key || draft ? <span className="muted">{t.name}</span> : (
                        <>
                          <input aria-label={`Name, ${t.match}`} value={names[t.match] ?? t.name} onChange={(e) => setNames((n) => ({ ...n, [t.match]: e.target.value }))}
                            style={{ height: 30, width: '100%', boxSizing: 'border-box', padding: '0 8px', border: `1px solid ${t.recognised ? 'var(--border-strong)' : 'var(--hl-red-fg)'}`, borderRadius: 6, font: '500 13px/1 var(--font-text)', background: 'var(--surface-card)', color: 'var(--text-heading)' }} />
                          {!t.recognised && (
                            <div role="alert" style={{ fontSize: 12, marginTop: 4, color: 'var(--hl-red-fg)' }}>
                              The template does not recognise this name: fix the template or the name before creating.
                            </div>
                          )}
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!draft && missing.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 10, padding: '12px 16px', borderTop: '1px solid var(--border-subtle)' }}>
            <Select label="Assignee of the new Tasks" value={who} onChange={setAssignee} style={{ minWidth: 200 }}
              options={people.length ? people.map((m) => ({ value: m.member_id, label: m.name })) : [{ value: '', label: 'No member yet' }]} />
            <DateField label="Planned Start" value={start} onChange={setStart} max={end || undefined} style={{ width: 160 }} />
            <DateField label="Planned End (Due date)" value={end} onChange={setEnd} min={start || undefined} style={{ width: 160 }} />
            <span className="eyebrow" style={{ paddingBottom: 10 }}>Nothing reaches Jira until you review and create.</span>
            <span className="spacer" />
            <Button appearance="secondary" iconBefore="eye" disabled={!prefix.trim() || !who || preview.isPending} aria-busy={preview.isPending || undefined}
              onClick={() => preview.mutateAsync(body()).catch((e: unknown) => toast(errorMessage(e), true))}>
              {preview.isPending ? 'Reviewing…' : `Review ${missing.length} Tasks`}
            </Button>
          </div>
        )}
        {preview.data && (
          <div role="region" aria-label="Tasks to create" style={{ borderTop: '1px solid var(--border-subtle)', background: 'var(--surface-hover)', padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <b className="heading">{`${preview.data.creates.length} Tasks to create under ${epic}`}</b>
            <span className="muted" style={{ fontSize: 12 }}>
              {`Planned ${start || '—'} → ${end || '—'} · Due date ${end || '—'} · Labels ${labelList.length ? labelList.join(', ') : '—'}`}
            </span>
            {preview.data.creates.map((c) => <span key={c.ref} style={{ fontSize: 13 }}>{c.summary}</span>)}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <Button appearance="subtle" size="sm" onClick={() => preview.reset()}>Cancel</Button>
              {/* the promise, not mutate()'s callbacks: those are dropped when the step is left before Jira answers; it settles
                  once every screen has refetched, so the toast comes with the new Task listed */}
              <Button size="sm" iconBefore="upload" disabled={create.isPending} aria-busy={create.isPending || undefined}
                onClick={() => create.mutateAsync(body()).then(
                  (r) => { toast(`Created ${Object.keys(r.created).length} Tasks in Jira`, 'success'); preview.reset(); setNames({}); },
                  (e: unknown) => toast(errorMessage(e), true),
                )}>{create.isPending ? 'Creating in Jira…' : 'Create in Jira'}</Button>
            </div>
          </div>
        )}
      </section>
    </StepShell>
  );
}

/** The Phases & tasks of an anken without its epic, which Settings cannot pick; they become the epic's once it is linked. */
function DraftStructure({ epic }: { epic: string }) {
  const q = useQuery(draftStructureQuery(epic));
  const save = useSaveDraftStructure(epic);
  const importFile = useImportDraftStructure(epic);
  if (q.isPending) return <Loading />;
  if (q.isError) return <QueryError error={q.error} />;
  return (
    <StructureEditor key={epic} v={q.data} onSave={save.mutateAsync} onImport={importFile.mutateAsync} saving={save.isPending}
      importing={importFile.isPending} saved="Phases & tasks saved" />
  );
}
