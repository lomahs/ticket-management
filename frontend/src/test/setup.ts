import { configure } from '@testing-library/react';

// Node 25 ships its own `localStorage` global, which hides jsdom's and has no methods without --localstorage-file.
// Tests get an in-memory Storage instead; browsers are unaffected.
if (typeof globalThis.localStorage?.setItem !== 'function') {
  const data = new Map<string, string>();
  const storage: Storage = {
    get length() { return data.size; },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => { data.delete(k); },
    setItem: (k, v) => { data.set(k, String(v)); },
  };
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
}

// The React Compiler runs in tests too (they check the code the browser gets), so a screen's first lazy import takes
// longer to transform than Testing Library's default 1 s wait: about 2.5 s for Planning or Onboarding in a file of its own,
// and over 5 s in a full run, where every test file transforms at once. 10 s stays under the 15 s test timeout.
configure({ asyncUtilTimeout: 10_000 });
