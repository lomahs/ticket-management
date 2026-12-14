import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { Toast } from '../ds';

/**
 * `true` is an error; `'success'` reports a write that finished, on green; `'progress'` is work still running (a full sync):
 * it stays until a toast with the same `key` replaces it.
 */
type Tone = boolean | 'success' | 'progress';
interface ToastState { id: number; key: string; msg: string; tone: Tone }
type Show = (msg: string, tone?: Tone, key?: string) => void;

const Ctx = createContext<Show>(() => {});
/** The most toasts on screen at once; an older one goes when a newer one comes. */
const MAX = 3;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastState[]>([]);
  const timers = useRef(new Map<string, number>());
  const seq = useRef(0);
  const close = useCallback((key: string) => {
    clearTimeout(timers.current.get(key));
    timers.current.delete(key);
    setToasts((ts) => ts.filter((t) => t.key !== key));
  }, []);
  const show = useCallback<Show>((msg, tone = false, key) => {
    const id = ++seq.current;
    const k = key ?? `toast-${id}`;
    clearTimeout(timers.current.get(k));
    timers.current.delete(k);
    if (tone !== 'progress') timers.current.set(k, window.setTimeout(() => close(k), tone === false ? 3200 : 5000));
    setToasts((ts) => [...ts.filter((t) => t.key !== k), { id, key: k, msg, tone }].slice(-MAX));
  }, [close]);
  return (
    <Ctx.Provider value={show}>
      {children}
      {toasts.length > 0 && (
        <div style={{ position: 'fixed', left: '50%', bottom: 24, transform: 'translateX(-50%)', zIndex: 80, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {toasts.map((t) => (
            <Toast key={t.id} icon={t.tone === true ? 'circle-alert' : t.tone === 'progress' ? 'refresh-cw' : 'circle-check'} title={t.msg}
              onClose={() => close(t.key)}
              style={t.tone === 'success' ? { background: 'var(--toast-ok-bg)', color: 'var(--toast-ok-fg)' } : undefined} />
          ))}
        </div>
      )}
    </Ctx.Provider>
  );
}

export const useToast = () => useContext(Ctx);
