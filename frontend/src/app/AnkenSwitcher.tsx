import { getRouteApi, useMatch, useNavigate, useParams } from '@tanstack/react-router';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useDraftAnken, useVisibleAnken } from '../shared/api/queries';
import { Icon } from '../shared/ds';
import { ankenLabel, storeAnken, useAnkenScope } from '../shared/state/anken';
import { useEscape } from '../shared/ui/useEscape';

const root = getRouteApi('__root__');
const ALL = '';
const DRAFTS = 'Draft · no epic';

interface Choice { key: string; label: string; title: string; tile: string; plain: boolean; draft: boolean }

const tileOf = (key: string) => (key === ALL ? 'All' : key.startsWith('draft-') ? 'Draft' : key.split('-')[0]);

/**
 * The global anken switcher: one anken, or "All my anken"; for the admin, the draft anken being onboarded come last, in their own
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
  const choice = (a: { key: string; title: string }, draft: boolean): Choice => (
    { key: a.key, label: ankenLabel(a), title: a.title || a.key, tile: tileOf(a.key), plain: draft, draft });
  const all: Choice[] = [
    { key: ALL, label: 'All my anken', title: 'All my anken', tile: 'All', plain: true, draft: false },
    ...tracked.map((a) => choice(a, false)), ...drafts.map((a) => choice(a, true)),
  ];
  const q = find.trim().toLowerCase();
  const shown = q ? all.filter((c) => c.key !== ALL && c.label.toLowerCase().includes(q)) : all;
  const picked = all.find((c) => c.key === key) ?? { key, label: key, title: key, tile: tileOf(key), plain: true, draft: false };
  const close = (focus: boolean) => { setOpen(false); setFind(''); if (focus) buttonRef.current?.focus(); };
  const pick = (c: Choice) => { setAnken(c.key || null); close(true); };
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
          <span className="ellipsis">{c.title}</span>
          {c.key !== ALL && <span className="tt-option-key">{c.key}</span>}
        </span>
        {c.key === key && <Icon name="check" size={16} />}
      </div>
    );
  };
  const main = shown.filter((c) => !c.draft);
  const draftRows = shown.filter((c) => c.draft);
  return (
    <div ref={rootRef} className="tt-chip-root">
      <button ref={buttonRef} type="button" className="tt-chip" role="combobox" aria-label="Anken" aria-haspopup="listbox"
        aria-expanded={open} aria-controls={open ? listId : undefined} data-value={key} onClick={toggle}>
        <span className={`tt-chip-tile${picked.plain ? ' plain' : ''}`} aria-hidden="true">{picked.tile}</span>
        <span className="tt-chip-label ellipsis">{picked.label}</span>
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
            {main.map(row)}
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
