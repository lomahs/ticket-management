import { Link } from '@tanstack/react-router';
import { useEffect, useRef, useState, type ComponentPropsWithRef, type ReactNode } from 'react';
import { useEscape } from './useEscape';

type TriggerProps = Pick<ComponentPropsWithRef<'button'>,
  'ref' | 'disabled' | 'aria-label' | 'aria-haspopup' | 'aria-expanded' | 'title' | 'onClick'>;

/**
 * A button that opens a small menu under it (the top bar's admin and account menus). It closes on Escape (focus goes back to
 * the button), on a press outside, when focus leaves it, and when an item calls `close`.
 */
export function Menu({ label, button, badge, align = 'end', title, disabled = false, children }: {
  label: string; button: ReactNode | ((props: TriggerProps) => ReactNode); badge?: ReactNode; align?: 'start' | 'end';
  title?: string; disabled?: boolean; children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  useEscape(() => { setOpen(false); btn.current?.focus(); }, open);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', down);
    return () => document.removeEventListener('mousedown', down);
  }, [open]);
  if (disabled && open) setOpen(false);
  const trigger: TriggerProps = {
    ref: btn, disabled, 'aria-label': label, title: title ?? label, 'aria-haspopup': 'menu',
    'aria-expanded': open, onClick: () => setOpen((o) => !o),
  };
  return (
    <div ref={root} className="tt-menu-root"
      onBlur={(e) => { if (open && e.relatedTarget && !root.current?.contains(e.relatedTarget as Node)) setOpen(false); }}>
      {typeof button === 'function' ? button(trigger) : (
        <button type="button" className="tt-menu-btn hv-bg" {...trigger}>{button}{badge}</button>
      )}
      {open && (
        <div role="menu" aria-label={label} className={`tt-menu${align === 'start' ? ' start' : ''}`}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

/** One entry of a Menu: a link when `to` is given, else a button. */
export function MenuItem({ children, onSelect, to, current = false, disabled }: { children: ReactNode; onSelect?: () => void; to?: string; current?: boolean; disabled?: boolean }) {
  if (to) {
    return (
      <Link to={to} activeOptions={{ exact: true, includeSearch: false }} role="menuitem" className="tt-menu-item" aria-current={current ? 'page' : undefined} onClick={onSelect}>{children}</Link>
    );
  }
  return <button type="button" role="menuitem" className="tt-menu-item" disabled={disabled} onClick={onSelect}>{children}</button>;
}

/** A non-interactive row of a Menu: a heading or a piece of information. */
export function MenuGroup({ children }: { children: ReactNode }) {
  return <div className="tt-menu-group">{children}</div>;
}
