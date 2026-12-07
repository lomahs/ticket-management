import { Link, useRouterState } from '@tanstack/react-router';
import { useMe } from '../shared/api/queries';
import { visibleTabs } from '../shared/nav';

/** TanStack marks a link current by its own (prefix) match; exact keeps that in step with each item's `active` rule. */
const EXACT = { exact: true, includeSearch: false };

/** The screens of the anken in the switcher (or of all of them), one tab each; none is current on My Work, Calendar or an admin screen. */
export function TabRow() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const me = useMe().data;
  return (
    <nav aria-label="Anken screens" className="tt-tabs">
      {visibleTabs(me).map((n) => (
        <Link key={n.to} to={n.to} activeOptions={EXACT} className="tt-tab" aria-current={n.active(path) ? 'page' : undefined}>{n.label}</Link>
      ))}
    </nav>
  );
}
