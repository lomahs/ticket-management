import type { ReactNode } from 'react';
import { Button } from '../../../shared/ds';
import { useEscape } from '../../../shared/ui/useEscape';

/** Asks before an action that cannot be taken back from the screen. */
export function ConfirmDialog({ title, children, action, busy, onConfirm, close }: {
  title: string; children: ReactNode; action: string; busy?: boolean; onConfirm: () => void; close: () => void;
}) {
  useEscape(close);
  return (
    <div className="scrim" onClick={close}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()} style={{ width: 'min(440px,100%)' }}>
        <span className="dialog-title">{title}</span>
        <div>{children}</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="spacer" />
          <Button appearance="subtle" onClick={close}>Cancel</Button>
          <Button disabled={busy} onClick={onConfirm}>{action}</Button>
        </div>
      </div>
    </div>
  );
}
