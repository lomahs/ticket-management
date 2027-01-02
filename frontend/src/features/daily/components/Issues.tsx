import { useContext, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { errorMessage } from '../../../shared/api/errors';
import { useCan } from '../../../shared/api/queries';
import type { Schemas } from '../../../shared/api/types';
import { Button, IconButton } from '../../../shared/ds';
import { dm } from '../../../shared/format/dates';
import { statusOf } from '../../../shared/format/labels';
import { useOpenTicket } from '../../../shared/state/ticket';
import { useToast } from '../../../shared/state/toast';
import { InfoButton } from '../../../shared/ui/InfoButton';
import { useEscape } from '../../../shared/ui/useEscape';
import { useSaveNote } from '../api';
import { DailyScope, OwnerTag } from './DailyScope';
import { Dot, Initial } from './metro';

type Typed = Schemas['DailyTyped'];

const TYPES = [
  { k: 'qna', label: 'QnA', what: 'questions' },
  { k: 'work_request', label: 'WR', what: 'work requests' },
  { k: 'bug', label: 'Bugs', what: 'bugs' },
] as const;
/** Who holds an open ticket that is not with JM (the client). */
const TEAM = 'FPT';
const COLS = '96px minmax(220px,1.5fr) 190px 64px minmax(220px,1.6fr)';
const DOT: Record<string, string> = { N: 'var(--st-nys)', W: 'var(--st-wip)', R: 'var(--st-res)', C: 'var(--st-clo)' };
/** Which of the tab's tickets show, picked by clicking a total. */
type Filter = 'all' | 'open' | 'jm' | 'team' | 'closed';
const KEEP: Record<Filter, (t: Typed) => boolean> = {
  all: () => true,
  open: (t) => !t.closed_on,
  jm: (t) => !t.closed_on && t.with_jm,
  team: (t) => !t.closed_on && !t.with_jm,
  closed: (t) => !!t.closed_on,
};

/**
 * The QnA, WorkRequest and Bug tickets of the anken, one tab each: totals (open with JM or with the team, closed in the last 7
 * days), then one row per ticket with its status and holder, and its note. Clicking a total shows only those tickets. Notes
 * are edited on the live day only; a past day shows the notes it was captured with.
 */
export function Issues({ typed, anken, editable }: { typed: Typed[]; anken: string | null; editable: boolean }) {
  const [tab, setTab] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const id = useId();
  const [filter, setFilter] = useState<Filter>('all');
  const ty = TYPES[tab];
  const select = (index: number) => {
    if (index !== tab) setFilter('all');
    setTab(index);
  };
  const all = typed.filter((t) => t.type === ty.k)
    .sort((a, b) => Number(!!a.closed_on) - Number(!!b.closed_on) || Number(b.with_jm) - Number(a.with_jm) || b.held_days - a.held_days);
  const rows = all.filter(KEEP[filter]);
  return (
    <section className="card" aria-label="Issues" style={{ overflow: 'hidden', minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 16px 0', borderBottom: '1px solid var(--border-subtle)', flexWrap: 'wrap' }}>
        <div role="tablist" aria-label="Issue type" style={{ display: 'flex', gap: 4 }}>
          {TYPES.map((t, i) => (
            <button key={t.k} ref={(el) => { tabs.current[i] = el; }} type="button" role="tab" className="do-itab"
              id={`${id}-${t.k}`} aria-controls={id} aria-selected={i === tab} tabIndex={i === tab ? 0 : -1}
              onClick={() => select(i)} onKeyDown={(e) => {
                const n = TYPES.length;
                const next = e.key === 'ArrowRight' ? (i + 1) % n : e.key === 'ArrowLeft' ? (i + n - 1) % n
                  : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : null;
                if (next === null) return;
                e.preventDefault();
                select(next);
                tabs.current[next]?.focus();
              }}>
              {t.label}<span className="do-icount">{typed.filter((x) => x.type === t.k).length}</span>
            </button>
          ))}
        </div>
        <InfoButton label="About issues" className="do-help" tipClassName="do-tip">
          Questions, work requests and bugs stay here for 7 days after closing.
        </InfoButton>
      </div>
      <div role="tabpanel" id={id} aria-labelledby={`${id}-${ty.k}`}>
        <Totals rows={all} filter={filter} pick={(f) => setFilter(f === filter ? 'all' : f)} />
        {all.length && !rows.length ? (
          <div style={{ margin: '4px 16px 16px', fontSize: 12, color: 'var(--text-muted)' }}>No {ty.what} match this filter.</div>
        ) : rows.length ? (
          <div style={{ overflowX: 'auto' }}>
            <div style={{ minWidth: 1000 }}>
              <div style={{ display: 'grid', gridTemplateColumns: COLS, gap: 12, padding: '8px 32px', borderTop: '1px solid var(--border-subtle)', borderBottom: '1px solid var(--border-subtle)', font: '700 12px/1 var(--font-text)', color: 'var(--text-body)' }}>
                <span>Ticket</span><span>Content · assignee</span><span>Status · held by</span><span>Created</span><span>Note to share</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '12px 16px 16px' }}>
                {rows.map((t) => <Row key={t.key} t={t} anken={t.epic ?? anken} editable={editable} />)}
              </div>
            </div>
          </div>
        ) : (
          <div className="muted" style={{ padding: '4px 16px 16px' }}>No open {ty.what} right now</div>
        )}
      </div>
    </section>
  );
}

/** Total | Open (with JM · with the team) | Closed; each one a filter on the rows. */
function Totals({ rows, filter, pick }: { rows: Typed[]; filter: Filter; pick: (f: Filter) => void }) {
  const open = rows.filter((t) => !t.closed_on);
  const jm = open.filter((t) => t.with_jm).length;
  const label = (t: string) => <span style={{ font: '600 12px/1 var(--font-text)', color: 'var(--text-muted)' }}>{t}</span>;
  const big = (n: number) => <b style={{ font: '800 20px/1 var(--font-display)', color: 'var(--text-heading)' }}>{n}</b>;
  const sep = <span aria-hidden="true" style={{ width: 1, height: 28, background: 'var(--border-subtle)' }} />;
  const cell = (f: Filter, t: string, n: number) => (
    <button type="button" className="do-tot" aria-pressed={filter === f} onClick={() => pick(f)}>{label(t)}{big(n)}</button>
  );
  const sub = (f: Filter, n: number, t: string, bg: string, fg: string) => (
    <button type="button" className="do-pill" aria-pressed={filter === f} onClick={() => pick(f)} style={{ background: bg, color: fg, fontSize: 12 }}>
      {t}<b style={{ fontWeight: 800 }}>{n}</b>
    </button>
  );
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', padding: '12px 16px' }}>
      {cell('all', 'Total', rows.length)}{sep}
      <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {cell('open', 'Open', open.length)}
        {sub('jm', jm, 'JM', 'color-mix(in oklch, var(--do-jm) 14%, var(--surface-card))', 'var(--do-jm)')}
        {sub('team', open.length - jm, TEAM, 'var(--do-team-bg)', 'var(--do-team)')}
      </span>{sep}
      {cell('closed', 'Closed', rows.length - open.length)}
    </div>
  );
}

/** The ticket's status and who holds it, in one pill: "● WIP · JM · 3d". */
function Held({ t }: { t: Typed }) {
  const st = statusOf(t.status);
  if (t.closed_on) {
    return <span className="do-pill" style={{ background: 'var(--surface-hover)', color: 'var(--text-muted)', fontWeight: 600, fontSize: 12 }}><Dot color={DOT.C} />{st.label} · {dm(t.closed_on)}</span>;
  }
  const held = t.held_days ? `${t.held_days}d` : 'today';
  return (
    <span className="do-pill" title={t.with_jm ? 'With JM (the client)' : 'With the team'} style={{
      fontWeight: 600, fontSize: 12,
      ...(t.with_jm ? { background: 'color-mix(in oklch, var(--do-jm) 14%, var(--surface-card))', color: 'var(--do-jm)' } : { background: 'var(--do-team-bg)', color: 'var(--do-team)' }),
    }}>
      <Dot color={DOT[t.status] ?? DOT.N} /><span style={{ color: 'var(--text-body)' }}>{st.label}</span> · <b>{t.with_jm ? 'JM' : TEAM}</b> · {held}
    </span>
  );
}

function Row({ t, anken, editable }: { t: Typed; anken: string | null; editable: boolean }) {
  const members = useContext(DailyScope).people;
  const openTicket = useOpenTicket();
  const m = members[t.assignee_id ?? ''];
  return (
    <div className="do-irow" style={{ gridTemplateColumns: COLS }}>
      <button type="button" className="key hv-underline" onClick={() => openTicket(t.key)}
        style={{ justifySelf: 'start', padding: 0, border: 0, background: 'none', cursor: 'pointer', font: '600 12px/1 var(--font-mono)', color: 'var(--text-heading)' }}>
        {t.key}
      </button>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
        <Initial m={m} id={t.assignee_id} size={24} />
        <div style={{ minWidth: 0 }}>
          <div style={{ font: '700 13px/1.35 var(--font-text)', color: 'var(--text-heading)' }}>{t.summary}</div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', font: '500 12px/1.3 var(--font-text)', color: 'var(--text-muted)' }}>
            {m?.name ?? t.assignee_id ?? 'Unassigned'}<OwnerTag epic={t.epic} />
          </div>
        </div>
      </div>
      <span><Held t={t} /></span>
      <span style={{ font: '500 12px var(--font-mono)', color: 'var(--text-body)' }}>{dm(t.created)}</span>
      {anken && <Note t={t} anken={anken} editable={editable} />}
    </div>
  );
}

/** The note, two lines until expanded; on the live day the pencil opens an editor. */
function Note({ t, anken, editable }: { t: Typed; anken: string; editable: boolean }) {
  const canWrite = useCan('overview', 'write');
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);
  const can = editable && canWrite;
  const actions = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);
  useLayoutEffect(() => {
    if (editing) {
      restoreFocus.current = true;
    } else if (restoreFocus.current) {
      // The refreshed note can replace Add with the pencil just after the editor closes.
      actions.current?.querySelector<HTMLButtonElement>('[aria-haspopup="dialog"]')?.focus({ preventScroll: true });
    }
  }, [editing, t.note]);
  const label = `Edit note on ${t.key}`;
  const trigger = {
    'aria-haspopup': 'dialog',
    onClick: () => setEditing(true),
    onBlur: () => { restoreFocus.current = false; },
  } as const;
  return (
    <div className="do-note-wrap" ref={actions}>
      {t.note ? (
        <>
          <button type="button" className="do-note" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {t.note}
          </button>
          {can && <IconButton size="sm" icon="pencil" label={label} {...trigger} />}
        </>
      ) : can ? (
        <button type="button" className="do-note empty" aria-label={label} {...trigger}>
          Add a note…
        </button>
      ) : <span className="do-note empty">—</span>}
      {editing && createPortal(<NoteEditor t={t} anken={anken} close={() => setEditing(false)} />, document.body)}
    </div>
  );
}

function NoteEditor({ t, anken, close }: { t: Typed; anken: string; close: () => void }) {
  const save = useSaveNote(anken, useContext(DailyScope).today);
  useEscape(close, !save.isPending);
  const toast = useToast();
  const [text, setText] = useState(t.note);
  const submit = () => {
    if (text.trim() === t.note) { close(); return; }
    save.mutate({ key: t.key, note: text }, { onSuccess: close, onError: (e) => toast(errorMessage(e), true) });
  };
  return (
    <div className="scrim" onClick={close}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={`Note on ${t.key}`} onClick={(e) => e.stopPropagation()} style={{ width: 'min(560px, calc(100vw - 32px))' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ font: '600 12px var(--font-mono)', color: 'var(--text-muted)' }}>{t.key}</span>
          <span className="dialog-title">{t.summary}</span>
        </div>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, font: '600 12px/1 var(--font-text)', color: 'var(--text-muted)' }}>
          Note to share with the client
          <textarea
            className="do-note-input"
            aria-label={`Note on ${t.key}`}
            autoFocus
            rows={6}
            value={text}
            placeholder="What the client should know about this ticket…"
            disabled={save.isPending}
            onChange={(e) => setText(e.target.value)}
            style={{ boxSizing: 'border-box', width: '100%', padding: '8px 12px', border: '1px solid var(--border-strong)', background: 'var(--surface-card)',
              color: 'var(--text-heading)', font: '400 14px/1.5 var(--font-text)', resize: 'vertical' }}
          />
        </label>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Shown on the Daily Overview and kept in its captures.</span>
          <span className="spacer" />
          <Button appearance="subtle" onClick={close}>Cancel</Button>
          <Button onClick={submit} disabled={save.isPending}>Save note</Button>
        </div>
      </div>
    </div>
  );
}
