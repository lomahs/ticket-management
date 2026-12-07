import { useEffect, useRef } from 'react';

/** Calls {@code close} on Escape while {@code active} (e.g. not while a dialog is saving): for a dialog that opens alone. */
export function useEscape(close: () => void, active = true) {
  const latest = useRef(close);
  useEffect(() => { latest.current = close; });
  useEffect(() => {
    if (!active) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') latest.current(); };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [active]);
}
