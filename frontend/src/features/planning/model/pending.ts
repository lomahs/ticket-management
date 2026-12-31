import { useSyncExternalStore } from 'react';

/** Planning moves waiting to be pushed to Jira; kept per browser tab (sessionStorage) so a reload keeps them. */
export interface PendingMove { key: string; start: string; member_id: string }

const keyFor = (anken: string | null) => 'tt.planning.pending:' + (anken ?? 'all');
const listeners = new Set<() => void>();
let cache: string | null = null;
let parsed: PendingMove[] = [];

function read(key: string): PendingMove[] {
  let raw: string | null = null;
  try { raw = sessionStorage.getItem(key); } catch { /* unavailable */ }
  if (raw !== cache) {
    cache = raw;
    try { parsed = raw ? JSON.parse(raw) : []; } catch { parsed = []; }
  }
  return parsed;
}

function write(key: string, moves: PendingMove[]) {
  try { sessionStorage.setItem(key, JSON.stringify(moves)); } catch { /* unavailable */ }
  listeners.forEach((l) => l());
}

/** A completed push owns only its submitted values, even if the viewer switched anken meanwhile. */
export function clearSubmitted(anken: string | null, submitted: PendingMove[]) {
  const key = keyFor(anken);
  const sent = new Map(submitted.map((m) => [m.key, m]));
  write(key, read(key).filter((move) => {
    const original = sent.get(move.key);
    return !original || original.start !== move.start || original.member_id !== move.member_id;
  }));
}

export function usePendingMoves(anken: string | null) {
  const key = keyFor(anken);
  const moves = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => read(key));
  return {
    moves,
    /** Adds or replaces the move for an item; moving it back where Jira has it removes the move. */
    set: (m: PendingMove, original: { start: string; member_id: string | null }) => {
      const rest = read(key).filter((x) => x.key !== m.key);
      write(key, m.start === original.start && m.member_id === original.member_id ? rest : [...rest, m]);
    },
    revert: (ticket: string) => write(key, read(key).filter((x) => x.key !== ticket)),
    clear: () => write(key, []),
  };
}
