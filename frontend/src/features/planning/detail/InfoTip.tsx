import { useState, type ReactNode } from 'react';
import { Icon } from '../../../shared/ds';

/**
 * An (i) that explains how to read a section: its text opens on hover or focus and closes on leaving, a blur or Escape, so it
 * takes no room on the screen until it is asked for.
 */
export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="pm-info" tabIndex={0} role="button" aria-label={label} aria-expanded={open}
      onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setOpen(false);
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen((o) => !o); }
      }}>
      <Icon name="info" size={16} />
      {open && (
        <span className="pm-tip" role="tooltip">
          <span className="pm-tip-h">{label}</span>
          {children}
        </span>
      )}
    </span>
  );
}
