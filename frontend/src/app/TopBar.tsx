import { useQuery } from '@tanstack/react-query';
import { Link, useRouterState } from '@tanstack/react-router';
import { useLogout } from '../features/auth';
import { SyncButton } from '../features/sync';
import { pendingRequestsQuery } from '../features/users';
import { can, useMe, useMemberMap, useMeta } from '../shared/api/queries';
import { Icon } from '../shared/ds';
import { ROLE_LABEL } from '../shared/format/labels';
import { homeOf, inDevices, visibleAdmin, visibleGlobal } from '../shared/nav';
import { Avatar, av } from '../shared/ui/bits';
import { Menu, MenuGroup, MenuItem } from '../shared/ui/Menu';
import { AnkenSwitcher } from './AnkenSwitcher';

/**
 * The top bar: home, the anken switcher and Sync Jira, My Work, Calendar and the switch to Devices, the admin's gear menu and the
 * account menu. In the Devices area: its name in place of the switcher, and the switch back to Team Tracker.
 */
export function TopBar({ theme, toggleTheme }: { theme: string; toggleTheme: () => void }) {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const me = useMe().data;
  const meta = useMeta().data;
  const members = useMemberMap();
  const logout = useLogout();
  const pending = useQuery({ ...pendingRequestsQuery, enabled: !!me?.admin, refetchInterval: 60_000 }).data?.length ?? 0;
  const meM = me?.member_id ? members[me.member_id] : undefined;
  const home = homeOf(me) ?? '/my-work';
  const admin = visibleAdmin(me);
  const devices = inDevices(path);
  const connection = !meta ? '' : meta.mode === 'demo' ? `Demo data · ${meta.projects.join(', ')}`
    : meta.projects.length ? `Connected to Jira · ${meta.projects.join(', ')}` : 'Jira not set up yet';
  return (
    <header className="tt-top">
      <Link to={home} className="tt-logo" aria-label="Team Tracker" title="Team Tracker">TT</Link>
      <span className="tt-slash" aria-hidden="true">/</span>
      {devices ? <span className="title">Devices</span> : <><AnkenSwitcher /><SyncButton /></>}
      <span className="spacer" />
      <nav aria-label="Global" className="tt-global">
        {devices ? <Link to={home} className="tt-global-link">Team Tracker</Link> : (
          <>
            {visibleGlobal(me).map((n) => (
              <Link key={n.to} to={n.to} activeOptions={{ exact: true, includeSearch: false }} className="tt-global-link" aria-current={n.active(path) ? 'page' : undefined}>{n.label}</Link>
            ))}
            {can(me, 'devices', 'read') && <Link to="/devices" className="tt-global-link">Devices</Link>}
          </>
        )}
      </nav>
      {admin.length > 0 && (
        <Menu label="Admin" button={<Icon name="settings" size={18} />}
          badge={pending > 0 ? <span className="tt-badge">{pending}</span> : undefined}>
          {(close) => admin.map((n) => (
            <MenuItem key={n.to} to={n.to} current={n.active(path)} onSelect={close}>
              <Icon name={n.icon} size={16} />
              <span className="spacer">{n.label}</span>
              {n.to === '/admin/users' && pending > 0 && <span className="tt-badge inline">{pending}</span>}
            </MenuItem>
          ))}
        </Menu>
      )}
      <Menu label="Account" button={<Avatar a={av(meM, me?.name ?? '')} size={28} />}>
        {(close) => (
          <>
            <MenuGroup>
              <div className="title">{me?.name}</div>
              <div>{me?.role ? ROLE_LABEL[me.role] : 'No role'}</div>
              {connection && <div className="ellipsis" style={{ marginTop: 4 }}>{connection}</div>}
            </MenuGroup>
            <hr />
            <MenuItem onSelect={() => { toggleTheme(); close(); }}>
              <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={16} />{theme === 'dark' ? 'Light theme' : 'Dark theme'}
            </MenuItem>
            <hr />
            <MenuItem onSelect={() => { close(); logout.mutate(); }}><Icon name="log-out" size={16} />Sign out</MenuItem>
          </>
        )}
      </Menu>
    </header>
  );
}
