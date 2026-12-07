import { createContext, useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** The header row under the anken tabs where a screen puts its own tabs (set by the app shell). */
export const SubNavSlot = createContext<HTMLElement | null>(null);

/** Shows a screen's tabs in the header's sub-tab row; outside the shell (no row) they stay where they are. */
export function InSubNav({ children }: { children: ReactNode }) {
  const slot = useContext(SubNavSlot);
  return slot ? createPortal(children, slot) : <>{children}</>;
}
