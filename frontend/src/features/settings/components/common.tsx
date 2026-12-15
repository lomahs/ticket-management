import type { ReactNode } from 'react';
import { errorMessage } from '../../../shared/api/errors';
import { Button } from '../../../shared/ds';
import type { ButtonProps } from '../../../shared/ds/Button';
import { useToast } from '../../../shared/state/toast';
export { useDebounced } from '../../../shared/state/debounce';

export { Section } from '../../../shared/ui/bits';

export const ErrText = ({ children }: { children: ReactNode }) => (
  <span role="alert" style={{ fontSize: 12, fontWeight: 600, color: 'var(--hl-red-fg)', alignSelf: 'center' }}>{children}</span>
);

export const Busy = ({ children }: { children: ReactNode }) => (
  <span role="status" style={{ fontSize: 12, color: 'var(--text-muted)', alignSelf: 'center' }}>{children}</span>
);

/**
 * Says how a Settings write ended: a green toast once it and the refetch of every screen are done (then `then`), or the
 * error. A save that needs data from Jira queues a sync on the server; the top bar shows it running. It waits on the write's promise, not on mutate()'s callbacks, which React Query drops when the form re-mounts or the tab is left.
 */
export function useDone() {
  const toast = useToast();
  return <R,>(write: Promise<R>, done: string | ((r: R) => string), then?: (r: R) => void): Promise<void> =>
    write.then((r) => { toast(typeof done === 'string' ? done : done(r), 'success'); then?.(r); },
      (e: unknown) => toast(errorMessage(e), true));
}

/** A button that says what it is doing while its write runs, and cannot be clicked again meanwhile. */
export function SaveButton({ pending, busy = 'Saving…', disabled, children = 'Save', ...rest }: ButtonProps & { pending: boolean; busy?: string }) {
  return <Button {...rest} disabled={disabled || pending} aria-busy={pending || undefined}>{pending ? busy : children}</Button>;
}
