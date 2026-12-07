import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../ds';

/** One row of the list: an option of the select, under its optgroup if it has one. */
interface Item { value: string; label: string; group: string | null; disabled: boolean }
interface Open { select: HTMLSelectElement; items: Item[]; active: number; top: number; left: number; width: number; up: boolean; maxH: number }

const GAP = 4;
const MAX_H = 320;
const OPEN_KEYS = new Set(['ArrowDown', 'ArrowUp', 'Enter', ' ', 'F4']);

const usable = (t: EventTarget | null): t is HTMLSelectElement =>
  t instanceof HTMLSelectElement && !t.disabled && !t.multiple && t.size <= 1 && !t.closest('[data-native-select]');

const itemsOf = (s: HTMLSelectElement): Item[] => [...s.options].map((o) => ({
  value: o.value, label: o.label || o.text, disabled: o.disabled,
  group: o.parentElement instanceof HTMLOptGroupElement ? o.parentElement.label : null,
}));

const nameOf = (s: HTMLSelectElement) =>
  s.getAttribute('aria-label') ?? (s.labels?.[0]?.textContent?.trim() || s.title || 'Options');

/** Sets the select's value the way a user's pick does, so React's onChange runs. */
function choose(s: HTMLSelectElement, value: string) {
  if (s.value === value) return;
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(s, value);
  s.dispatchEvent(new Event('change', { bubbles: true }));
}

/** The next enabled row from `from`, moving by `by`; stays put at the ends. */
function step(items: Item[], from: number, by: number) {
  for (let i = from + by; i >= 0 && i < items.length; i += by) if (!items[i].disabled) return i;
  return from;
}

/**
 * Every select in the app opens this list in the app's style instead of the browser's own: mounted once at the root, it
 * takes over the press (and Space, Enter, the arrows, F4) on any single select that is not disabled, builds the list from its
 * options, and on a pick sets the select's value and fires its change, so screens keep their plain selects and onChange.
 * A select inside `[data-native-select]` keeps the browser's list.
 */
export function SelectMenus() {
  const [open, setOpen] = useState<Open | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const openRef = useRef<Open | null>(null);
  const id = useId();
  useEffect(() => { openRef.current = open; }, [open]);

  const close = (refocus: boolean) => {
    const o = openRef.current;
    if (!o) return;
    openRef.current = null;
    setOpen(null);
    if (refocus) o.select.focus();
  };
  const pick = (o: Open, i: number) => {
    const it = o.items[i];
    if (!it || it.disabled) return;
    close(true);
    choose(o.select, it.value);
  };

  useEffect(() => {
    const show = (s: HTMLSelectElement) => {
      const r = s.getBoundingClientRect();
      const items = itemsOf(s);
      const below = window.innerHeight - r.bottom - GAP - 8;
      const above = r.top - GAP - 8;
      const up = below < Math.min(MAX_H, items.length * 36 + 12) && above > below;
      const at = items.findIndex((i) => i.value === s.value);
      const next: Open = {
        select: s, items, active: at >= 0 ? at : step(items, -1, 1),
        top: up ? r.top - GAP : r.bottom + GAP, left: r.left, width: Math.max(r.width, 160), up, maxH: Math.max(120, Math.min(MAX_H, up ? above : below)),
      };
      openRef.current = next;
      setOpen(next);
    };
    const move = (o: Open, active: number) => { const next = { ...o, active }; openRef.current = next; setOpen(next); };

    const down = (e: MouseEvent) => {
      const o = openRef.current;
      if (o && listRef.current?.contains(e.target as Node)) return;
      if (usable(e.target) && e.button === 0) {
        e.preventDefault();
        e.target.focus();
        if (o?.select === e.target) close(false); else show(e.target);
        return;
      }
      if (o) close(false);
    };
    const key = (e: KeyboardEvent) => {
      const o = openRef.current;
      if (!o) {
        if (usable(e.target) && (OPEN_KEYS.has(e.key) || (e.altKey && e.key === 'ArrowDown'))) { e.preventDefault(); show(e.target); }
        return;
      }
      if (e.target !== o.select) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
      else if (e.key === 'Tab') close(false);
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move(o, step(o.items, o.active, e.key === 'ArrowDown' ? 1 : -1)); }
      else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); move(o, e.key === 'Home' ? step(o.items, -1, 1) : step(o.items, o.items.length, -1)); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(o, o.active); }
    };
    const away = (e: Event) => { if (openRef.current && !listRef.current?.contains(e.target as Node)) close(false); };
    const resize = () => close(false);

    document.addEventListener('mousedown', down, true);
    document.addEventListener('keydown', key, true);
    document.addEventListener('scroll', away, true);
    window.addEventListener('resize', resize);
    return () => {
      document.removeEventListener('mousedown', down, true);
      document.removeEventListener('keydown', key, true);
      document.removeEventListener('scroll', away, true);
      window.removeEventListener('resize', resize);
    };
  });

  // the select names the list and points at the active row while it is open
  useEffect(() => {
    if (!open) return;
    const s = open.select;
    s.setAttribute('aria-expanded', 'true');
    s.setAttribute('aria-controls', `${id}-list`);
    s.setAttribute('aria-activedescendant', `${id}-${open.active}`);
    listRef.current?.querySelector(`[data-i="${open.active}"]`)?.scrollIntoView?.({ block: 'nearest' });
    return () => { s.removeAttribute('aria-expanded'); s.removeAttribute('aria-controls'); s.removeAttribute('aria-activedescendant'); };
  }, [open, id]);

  if (!open) return null;
  const row = (it: Item, i: number) => {
    const on = it.value === open.select.value;
    return (
      <div key={i} id={`${id}-${i}`} data-i={i} role="option" aria-selected={on} aria-disabled={it.disabled || undefined}
        className={`sm-opt${i === open.active ? ' active' : ''}`} onMouseEnter={() => !it.disabled && setOpen({ ...open, active: i })}
        onClick={() => pick(open, i)}>
        <span className="sm-opt-label">{it.label}</span>
        {on && <Icon name="check" size={14} />}
      </div>
    );
  };
  const groups = [...new Set(open.items.flatMap((it) => (it.group ? [it.group] : [])))];
  return createPortal(
    <div ref={listRef} id={`${id}-list`} role="listbox" aria-label={nameOf(open.select)} className="sm-list"
      style={{ top: open.top, left: open.left, minWidth: open.width, maxHeight: open.maxH, transform: open.up ? 'translateY(-100%)' : undefined }}>
      {open.items.map((it, i) => (it.group ? null : row(it, i)))}
      {groups.map((g) => (
        <div key={g} role="group" aria-label={g}>
          <div className="sm-group">{g}</div>
          {open.items.map((it, i) => (it.group === g ? row(it, i) : null))}
        </div>
      ))}
    </div>,
    document.body,
  );
}
