import { useId, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../ds';

const GAP = 6;
const EDGE = 8;

/** Where the tip goes: under the (i), its left edge (start) or its right edge (end) lined up with the button's. */
function place(at: DOMRect, align: 'start' | 'end'): CSSProperties {
  const top = at.bottom + GAP;
  if (align === 'end') return { top, right: Math.max(EDGE, document.documentElement.clientWidth - at.right) };
  return { top, left: Math.max(EDGE, at.left) };
}

/**
 * An (i) that explains how to read a section: its text opens on hover or focus and closes on leaving, a blur or Escape, so it
 * takes no room until it is asked for. The text is drawn on the page's body, fixed under the (i), so no card that clips
 * (`overflow: hidden`), sticky cell or scrolling table covers or cuts it, however short the section is.
 *
 * @param className    the button's class (its size and hover)
 * @param tipClassName the text's class: its look; it must be `position: fixed` with a z-index above the screen's layers
 * @param align        which edge of the (i) the text lines up with
 */
export function InfoButton({ label, className, tipClassName, align = 'start', iconSize = 16, visibleLabel, children }: {
  label: string; className: string; tipClassName: string; align?: 'start' | 'end'; iconSize?: number; visibleLabel?: ReactNode; children: ReactNode;
}) {
  const [at, setAt] = useState<DOMRect | null>(null);
  const id = useId();
  const show = (e: { currentTarget: Element }) => setAt(e.currentTarget.getBoundingClientRect());
  return (
    <button type="button" className={className} aria-label={label} aria-expanded={at != null} aria-describedby={at ? id : undefined}
      onClick={visibleLabel ? show : undefined} onMouseEnter={show} onMouseLeave={() => setAt(null)} onFocus={show} onBlur={() => setAt(null)}
      onKeyDown={(e) => { if (e.key === 'Escape') setAt(null); }}>
      {visibleLabel ?? <Icon name="info" size={iconSize} />}
      {at && createPortal(
        <span id={id} role="tooltip" className={tipClassName} style={{ ...place(at, align), maxHeight: `calc(100vh - ${at.bottom + GAP + EDGE}px)` }}>
          {children}
        </span>,
        document.body,
      )}
    </button>
  );
}
