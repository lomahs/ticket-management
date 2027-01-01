import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { ApiError, errorMessage } from '../../../shared/api/errors';
import { useMe } from '../../../shared/api/queries';
import type { Schemas } from '../../../shared/api/types';
import { Button, Icon, type IconName } from '../../../shared/ds';
import { hrs, ymd } from '../../../shared/format/dates';
import { useToast } from '../../../shared/state/toast';
import { onboardingQuery } from '../../onboarding';
import { PUSH_ALL, usePushPlan, usePushPreview, type DetailPlanView, type PushBody } from './api';
import { PushProblems } from './PushProblems';
import { PUSH_REVIEW, pushTable, sentLines } from './pushTable';
import { OverDays } from './Warnings';

/**
 * The push of the plan, for the step's action bar: Review push opens what stands before it when something does (the problems as
 * a table, with Force push), else what the push creates and changes in Jira (with the days above the working hours as a warning).
 */
export function PushControls({ epic, v, name }: { epic: string; v: DetailPlanView; name: (id: string) => string }) {
  const admin = !!useMe().data?.admin;
  // the sub-tasks to create, and the sub-tasks in Jira changed here
  const lines = sentLines(v, null).length;
  if (!admin || (!v.rows.some((r) => !r.pushed_at) && lines === 0)) return null;
  // the bar's one primary action is the next step: Auto allocate while it has hours to plan, then the push
  const toAllocate = v.lines.some((l) => !l.removed && l.row_id != null && l.plan_not_yet_h > 0);
  return (
    <PushFlow epic={epic} v={v} name={name} body={PUSH_ALL} label="Review push" icon="eye" size="sm" disabled={lines === 0} check
      appearance={toAllocate ? 'secondary' : 'primary'}
      title={lines === 0 ? 'Nothing to push' : 'What the push creates and changes in Jira'} />
  );
}

/**
 * A button that opens the review of a push of `body` and pushes it from there.
 *
 * @param forced what the push goes past, shown in the review; null when it is not forced
 * @param check  open what stands before the push first, when something does ({@link PushProblems})
 */
export function PushFlow({ epic, v, name, body, label, icon, appearance, size, disabled = false, title, forced = null, check = false, onStart, onDone }: {
  epic: string; v: DetailPlanView; name: (id: string) => string; body: PushBody; label: string; icon: IconName;
  appearance?: 'primary' | 'secondary'; size?: 'sm' | 'md'; disabled?: boolean; title?: string; forced?: string[] | null; check?: boolean;
  onStart?: () => void; onDone?: () => void;
}) {
  const toast = useToast();
  const preview = usePushPreview(epic);
  const push = usePushPlan(epic);
  const [open, setOpen] = useState(false);
  const [changed, setChanged] = useState(false);
  const [problems, setProblems] = useState(false);
  const blocked = () => { const t = pushTable(v, body.refs ?? null); return t.failing.length > 0 || t.general.length > 0; };
  return (
    <>
      <Button iconBefore={icon} appearance={appearance} size={size} disabled={disabled || preview.isPending} title={title} onClick={() => {
        setChanged(false);
        onStart?.();
        if (check && blocked()) setProblems(true);
        else preview.mutate(body, { onSuccess: () => setOpen(true), onError: (e) => toast(errorMessage(e), true) });
      }}>{label}</Button>
      {problems && <PushProblems epic={epic} v={v} name={name} refs={body.refs ?? null} close={() => setProblems(false)} onDone={onDone} />}
      {open && preview.data && (
        <PushDialog changed={changed} epic={epic} v={v} name={name} creates={preview.data.creates} updates={preview.data.updates} pushing={push.isPending}
          forced={forced ?? (body.force ? [] : null)} close={() => setOpen(false)}
          push={() => push.mutate({ ...body, revision: preview.data.revision }, {
            onSuccess: (r) => { toast(pushed(Object.keys(r.created).length, r.updated.length)); setOpen(false); preview.reset(); onDone?.(); },
            onError: (e) => {
              if (!(e instanceof ApiError) || e.status !== 409) { toast(errorMessage(e), true); return; }
              setChanged(true);
              preview.mutate(body, {
                onSuccess: () => setOpen(true),
                onError: (error) => {
                  setOpen(false);
                  toast(`The plan changed. Review again. ${errorMessage(error)}`, true);
                },
              });
            },
          })} />
      )}
    </>
  );
}

/** What a push did, in words; nothing sent to Jira when only the hours per day changed. */
const pushed = (created: number, updated: number) => (created + updated === 0 ? 'Pushed · the hours per day are kept here'
  : `${[created > 0 || updated === 0 ? `Created ${created} sub-tasks` : null, updated > 0 ? `${created > 0 ? 'updated' : 'Updated'} ${updated}` : null]
    .filter(Boolean).join(' · ')} in Jira`);

type Create = Schemas['PlanReview']['creates'][number];
type Update = Schemas['PlanReview']['updates'][number];
type Field = Schemas['FieldChange']['field'];

const FIELD: Record<Field, string> = {
  summary: 'Summary', status: 'Status', assignee: 'PIC', reporter: 'Reporter', planned_start: 'Start', planned_end: 'End', estimate: 'Original estimate',
  remaining: 'Remaining',
};

/** A field's value in the review: hours, names, dates as yyyy/MM/dd. */
function value(field: Field, x: string | null | undefined, name: (id: string) => string): string {
  if (x == null || x === '') return '–';
  if (field === 'estimate' || field === 'remaining') return hrs(Number(x));
  if (field === 'assignee' || field === 'reporter') return name(x);
  if (field === 'planned_start' || field === 'planned_end') return ymd(x);
  return x;
}

/** All creation values come from the reviewed batch, including the Jira assignee. */
function Creates({ creates, v, name }: { creates: Create[]; v: DetailPlanView; name: (id: string) => string }) {
  const tasks = new Map(v.tasks.map((task) => [task.key, task.name]));
  const groups = new Map<string, Create[]>();
  for (const item of creates) {
    const group = groups.get(item.parent);
    if (group) group.push(item);
    else groups.set(item.parent, [item]);
  }
  return [...groups].map(([key, items]) => (
    <section key={key}>
      <h3 className="pm-create-task">{key}{tasks.has(key) && ` · ${tasks.get(key)}`}</h3>
      <table className="pm-creates" aria-label={`Sub-tasks under ${key}`}>
        <thead><tr><th>Sub-task</th><th>Assignee</th><th>Estimate</th><th>Start</th><th>End</th></tr></thead>
        <tbody>{items.map((item) => (
          <tr key={item.ref}>
            <th scope="row">{item.summary}</th>
            <td>{name(item.assignee_id)}</td>
            <td>{item.estimate_h == null ? '–' : hrs(item.estimate_h)}</td>
            <td>{ymd(item.planned_start) || '–'}</td>
            <td>{ymd(item.planned_end) || '–'}</td>
          </tr>
        ))}</tbody>
      </table>
    </section>
  ));
}

function PushDialog({ changed, epic, v, name, creates, updates, pushing, forced, push, close }: {
  changed: boolean; epic: string; v: DetailPlanView; name: (id: string) => string; creates: Create[]; updates: Update[]; pushing: boolean;
  forced: string[] | null; push: () => void; close: () => void;
}) {
  const labels = useQuery(onboardingQuery(epic)).data?.labels ?? [];
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !pushing) close(); };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [close, pushing]);
  return (
    <div className="scrim" onClick={() => { if (!pushing) close(); }}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={PUSH_REVIEW} onClick={(e) => e.stopPropagation()}
        style={{ width: 'min(720px,100%)', maxHeight: 'calc(100vh - 48px)', boxSizing: 'border-box' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span className="dialog-title">{creates.length + updates.length === 0 ? 'Nothing changes in Jira'
            : [creates.length > 0 && `${creates.length} sub-tasks to create`, updates.length > 0 && `${updates.length} to update`].filter(Boolean).join(' · ')}</span>
          <span className="muted" style={{ fontSize: 12 }}>{`Labels ${labels.length ? labels.join(', ') : '—'} (Setting Phase)`}</span>
        </div>
        {changed && <div role="alert" className="pm-note warn">The plan changed. Review again before pushing.</div>}
        {forced && (
          <div role="note" aria-label="Forced" style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '10px 12px', borderRadius: 10, background: 'var(--hl-red)', color: 'var(--hl-red-fg)', fontSize: 13 }}>
            <b style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Icon name="circle-alert" size={14} />Forced: pushed as it is, past what stands before the push.</b>
            {forced.map((f) => <span key={f}>{f}</span>)}
          </div>
        )}
        {v.over_day.length > 0 && (
          <div role="note" aria-label="Days above the working hours" style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '10px 12px', borderRadius: 10, background: 'var(--hl-amber)', color: 'var(--hl-amber-fg)', fontSize: 13 }}>
            <b style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Icon name="triangle-alert" size={14} />Some days are above the working hours (planned on every anken / working hours): the push keeps them</b>
            <OverDays v={v} name={name} />
          </div>
        )}
        {creates.length + updates.length === 0 && (
          <span style={{ fontSize: 13 }}>The push keeps the hours per day of the sub-tasks in Jira here: Jira has no field for them.</span>
        )}
        {creates.length + updates.length > 0 && (
          <div style={{ overflowY: 'auto', border: '1px solid var(--border-subtle)', borderRadius: 10, minHeight: 0 }}>
            {creates.length > 0 && <Creates creates={creates} v={v} name={name} />}
            {updates.length > 0 && (
              <ul aria-label="Changes to sub-tasks in Jira" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {updates.map((u, i) => (
                  <li key={u.key} aria-label={u.key} style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '6px 12px', fontSize: 13,
                    borderTop: i || creates.length ? '1px solid var(--border-subtle)' : undefined }}>
                    <span style={{ display: 'flex', gap: 10 }}><span className="key">{u.key}</span><span className="heading">{u.summary}</span></span>
                    <span style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {u.changes.map((c) => (
                        <span key={c.field} style={{ padding: '2px 8px', borderRadius: 4, background: 'var(--surface-hover)', fontSize: 12 }}>
                          {FIELD[c.field]} {value(c.field, c.before, name)} <Icon name="arrow-right" size={12} /> {value(c.field, c.after, name)}
                        </span>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="spacer" />
          <Button appearance="subtle" disabled={pushing} onClick={close}>Cancel</Button>
          <Button iconBefore="upload" disabled={pushing} onClick={push}>{pushing ? 'Pushing…' : 'Push to Jira'}</Button>
        </div>
      </div>
    </div>
  );
}
