import { getRouteApi, useLocation, useMatch, useNavigate, useParams } from '@tanstack/react-router';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useDraftAnken, useVisibleAnken } from '../shared/api/queries';
import { Icon } from '../shared/ds';
import { ankenLabel, storeAnken, useAnkenScope } from '../shared/state/anken';
import { useEscape } from '../shared/ui/useEscape';

const root = getRouteApi('__root__');
const ALL = '';
const DRAFTS = 'Draft · no epic';

interface Choice { key: string; label: string; title: string; prefix: string | null; tile: string; plain: boolean; draft: boolean; project: string; status: Lozenge | null }
interface Lozenge { text: string; tone: string; title: string }

/** The Jira project of a key: what comes before its last dash, in full (APYDEV-12345 → APYDEV). */
const projectOf = (key: string) => (key.includes('-') ? key.slice(0, key.lastIndexOf('-')) : key);
const tileOf = (key: string) => (key === ALL ? 'All' : key.startsWith('draft-') ? 'Draft' : projectOf(key));

/** The epic's own status in Jira: Resolved and Closed are both Done, as on Detail plan. */
const STATUS: Record<string, Lozenge> = {
  N: { text: 'NYS', tone: 'nys', title: 'Not yet started in Jira' },
  W: { text: 'WIP', tone: 'wip', title: 'In progress in Jira' },
  R: { text: 'Done', tone: 'done', title: 'Resolved in Jira' },
  C: { text: 'Done', tone: 'done', title: 'Closed in Jira' },
};

/**
 * The global anken switcher: one anken, or "All my anken". The anken are grouped by Jira project (the whole key prefix, APYDEV
 * for APYDEV-12345) in the order they come, and each shows its epic's status (NYS / WIP / Done). The chip and the options show the
 * ticket ID and the anken prefix (Settings › Jira), or the name while no prefix is set. For the admin, the draft anken being onboarded come last, in their own
 * group (only Planning's plan screens can show them, AppShell says so on the others). A chip in the top bar that opens a list in the
 * app's menu style, with a box to find an anken by key or name (arrow keys move, Enter picks, Escape closes). Mounted once in the shell,
 * it also keeps this browser's stored anken in step with the URL: an explicit `?anken=` is stored, and opening an anken's screen
 * (`/anken/$epic/matrix...`) selects it. The Overview's detail (`/anken/$epic`) and its ticket lists (`/anken/$epic/tickets`) do not:
 * it shows one anken among the others and leaves the switcher alone.
 */
export function AnkenSwitcher() {
  const { anken, setAnken } = useAnkenScope();
  const tracked = useVisibleAnken();
  const drafts = useDraftAnken();
  const visible = [...tracked, ...drafts];
  useFollowUrl(anken, visible);
  const [open, setOpen] = useState(false);
  const [find, setFind] = useState('');
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const key = anken ?? ALL;
  const choice = (a: { key: string; title: string; project?: string; status?: string | null; anken_prefix?: string | null }, draft: boolean): Choice => (
    { key: a.key, label: ankenLabel(a), title: a.title || a.key, prefix: a.anken_prefix || null, tile: tileOf(a.key), plain: draft, draft,
      project: a.project || projectOf(a.key), status: a.status ? STATUS[a.status] ?? null : null });
  const projects = [...new Set(tracked.map((a) => a.project || projectOf(a.key)))];
  const all: Choice[] = [
    { key: ALL, label: 'All my anken', title: 'All my anken', prefix: null, tile: 'All', plain: true, draft: false, project: '', status: null },
    // in the order the list shows them, so the arrow keys move down the groups
    ...projects.flatMap((p) => tracked.filter((a) => (a.project || projectOf(a.key)) === p).map((a) => choice(a, false))),
    ...drafts.map((a) => choice(a, true)),
  ];
  const q = find.trim().toLowerCase();
  const shown = q ? all.filter((c) => c.key !== ALL && `${c.label} ${c.prefix ?? ''}`.toLowerCase().includes(q)) : all;
  const picked = all.find((c) => c.key === key)
    ?? { key, label: key, title: key, prefix: null, tile: tileOf(key), plain: true, draft: false, project: '', status: null };
  const close = (focus: boolean) => { setOpen(false); setFind(''); if (focus) buttonRef.current?.focus(); };
  const path = useLocation({ select: (l) => l.pathname });
  const dailyGroup = useMatch({ from: '/app/daily', shouldThrow: false, select: (m) => m.search.group });
  const pick = (c: Choice) => {
    const clear: string[] = [];
    // Stored anken to All can leave the URL's anken unchanged, bypassing dropOnAnkenChange.
    if (path.replace(/\/$/, '') === '/daily') {
      clear.push('group', 'epic');
      if (dailyGroup || c.key !== key) clear.push('date', 'phase');
    }
    if (path === '/testing' || path.startsWith('/testing/')) {
      clear.push('group', 'epic', 'phase', 'pic', 'device', 'family', 'phased');
      const workbook = path.replace(/\/$/, '') === '/testing/file';
      if (!workbook || c.key !== key) clear.push('file', 'sheet');
      if (workbook && c.key !== key) clear.push('scope', 'status', 'missing', 'by', 'reach');
    }
    setAnken(c.key || null, clear);
    close(true);
  };
  useEscape(() => close(true), open);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!rootRef.current?.contains(e.target as Node)) close(false); };
    document.addEventListener('mousedown', down);
    return () => document.removeEventListener('mousedown', down);
  }, [open]);
  const toggle = () => {
    if (open) { close(false); return; }
    setActive(Math.max(0, all.findIndex((c) => c.key === key)));
    setOpen(true);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => (shown.length ? (i + step + shown.length) % shown.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const c = shown[Math.min(active, shown.length - 1)];
      if (c) pick(c);
    }
  };
  const optionId = (c: Choice) => `${listId}-${c.key || 'all'}`;
  const row = (c: Choice) => {
    const i = shown.indexOf(c);
    return (
      <div key={c.key || 'all'} id={optionId(c)} role="option" aria-label={c.label} aria-selected={c.key === key} data-value={c.key}
        className={`tt-option${i === active ? ' active' : ''}`} onMouseEnter={() => setActive(i)} onClick={() => pick(c)}>
        <span className={`tt-chip-tile${c.plain ? ' plain' : ''}`} aria-hidden="true">{c.tile}</span>
        <span className="tt-option-text">
          <span className="ellipsis" title={c.prefix ? c.title : undefined}>{c.prefix ?? c.title}</span>
          {c.key !== ALL && <span className="tt-option-key">{c.key}</span>}
        </span>
        {c.status && <span className={`status-pill tt-epic-status ${c.status.tone}`} title={c.status.title}>{c.status.text}</span>}
        {c.key === key && <Icon name="check" size={16} />}
      </div>
    );
  };
  const allRow = shown.filter((c) => c.key === ALL);
  const groups = projects.map((p) => ({ p, rows: shown.filter((c) => c.key !== ALL && !c.draft && c.project === p) })).filter((g) => g.rows.length);
  const draftRows = shown.filter((c) => c.draft);
  return (
    <div ref={rootRef} className="tt-chip-root">
      <button ref={buttonRef} type="button" className="tt-chip" role="combobox" aria-label="Anken" aria-haspopup="listbox"
        aria-expanded={open} aria-controls={open ? listId : undefined} data-value={key} onClick={toggle}>
        <span className={`tt-chip-tile${picked.plain ? ' plain' : ''}`} aria-hidden="true">{picked.tile}</span>
        {/* the ticket ID and the anken prefix; the name until a prefix is set */}
        <span className="tt-chip-label ellipsis" title={picked.label}>{picked.prefix ? `${picked.key} · ${picked.prefix}` : picked.label}</span>
        <Icon name="chevron-down" size={16} />
      </button>
      {open && (
        <div className="tt-menu start tt-anken-menu">
          <div className="tt-find">
            <Icon name="search" size={14} />
            <input type="search" role="searchbox" aria-label="Find an anken" placeholder="Find an anken" value={find} autoFocus
              aria-controls={listId} aria-activedescendant={shown[active] ? optionId(shown[active]) : undefined}
              onChange={(e) => { setFind(e.target.value); setActive(0); }} onKeyDown={onKey} />
          </div>
          <div id={listId} role="listbox" aria-label="Anken" className="tt-options">
            {allRow.map(row)}
            {groups.map((g) => (
              <div key={g.p} role="group" aria-label={g.p}>
                <div className="tt-menu-group" aria-hidden="true">{g.p}<span className="tt-menu-count">{g.rows.length}</span></div>
                {g.rows.map(row)}
              </div>
            ))}
            {draftRows.length > 0 && (
              <div role="group" aria-label={DRAFTS}>
                <div className="tt-menu-group" aria-hidden="true">{DRAFTS}</div>
                {draftRows.map(row)}
              </div>
            )}
            {!shown.length && <div className="tt-menu-group">No anken matches “{find.trim()}”.</div>}
          </div>
        </div>
      )}
    </div>
  );
}

function useFollowUrl(anken: string | null, visible: { key: string }[]) {
  const explicit = root.useSearch({ select: (s) => s.anken });
  const epic = useParams({ strict: false, select: (p) => (p as { epic?: string }).epic });
  const detail = useMatch({ from: '/app/anken/$epic', shouldThrow: false });
  // Like the detail, a ticket list opened from a card does not switch the anken.
  const tickets = useMatch({ from: '/app/anken/$epic/tickets', shouldThrow: false });
  const navigate = useNavigate();
  // Only an anken the viewer may see is followed: a hidden one answers 404 and must not become the stored one.
  const opened = epic && !detail && !tickets && visible.some((a) => a.key === epic) ? epic : undefined;
  // These react to the URL only, not to the stored value, so resetting a hidden anken is not undone while the URL catches up.
  useEffect(() => { if (explicit) storeAnken(explicit); }, [explicit]);
  useEffect(() => {
    if (!opened || opened === anken) return;
    storeAnken(opened);
    if (explicit) void navigate({ to: '.', search: (prev) => ({ ...prev, anken: opened }), replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when another anken is opened
  }, [opened]);
}
