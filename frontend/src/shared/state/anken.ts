import { getRouteApi, useNavigate, useParams, useRouter } from '@tanstack/react-router';
import { readPref, usePref, writePref } from './prefs';

const root = getRouteApi('__root__');
const KEY = 'anken';

/** The anken this browser last picked in the switcher; null: "All my anken". */
export const storedAnken = (): string | null => readPref(KEY) || null;

/** Picks "All my anken" in this browser (the stored anken is no longer visible). */
export const forgetAnken = () => writePref(KEY, '');

/** Remembers `key` as this browser's anken. */
export const storeAnken = (key: string) => writePref(KEY, key);

/** A draft anken: planned before its epic exists (backend `DraftAnken.KEY_PREFIX`); only Planning's plan screens can show it. */
export const isDraftKey = (key: string | null | undefined): key is string => !!key?.startsWith('draft-');

/** How the switcher and the anken pickers name an anken. */
export const ankenLabel = (a: { key: string; title: string }) => (a.title ? `${a.key} · ${a.title}` : a.key);

/** The `anken` query parameter of a scoped request: sent only for one anken. */
export const ankenParam = (anken: string | null): { anken?: string } => (anken ? { anken } : {});

/**
 * The anken every screen shows (the global switcher); null means "All my anken".
 * An explicit `?anken=` in the URL wins, else the one stored in this browser.
 * `setAnken` stores the choice and puts it in the URL. On a route that carries an epic (`/anken/$epic/...`) it opens
 * the same screen of the picked anken; "All" there goes to the Overview of every anken.
 */
export function useAnkenScope(): { anken: string | null; setAnken: (k: string | null, clear?: string[]) => void } {
  const inUrl = root.useSearch({ select: (s) => s.anken });
  const [stored] = usePref(KEY, '');
  const epic = useParams({ strict: false, select: (p) => (p as { epic?: string }).epic });
  // Not root.useNavigate(): that resolves '.' from '/' (see useOpenTicket).
  const navigate = useNavigate();
  const router = useRouter();
  const setAnken = (k: string | null, clear: string[] = []) => {
    // AnkenSwitcher follows explicit keys after navigation. All has no URL key, so
    // clear the fallback when the router commits the new search, before rendering it.
    const stop = k === null ? router.subscribe('onLoad', () => {
      if (!router.state.location.search.anken) forgetAnken();
    }) : undefined;
    const navigation = epic === undefined
      ? navigate({ to: '.', search: (prev) => ({ ...prev, ...Object.fromEntries(clear.map((key) => [key, undefined])), anken: k ?? undefined }) })
      : k ? navigate({ to: '.', params: (p: Record<string, string>) => ({ ...p, epic: k }), search: { anken: k } })
        : navigate({ to: '/anken', search: {} });
    void navigation.finally(stop);
  };
  return { anken: inUrl || stored || null, setAnken };
}
