import type { IconName } from './ds';
import type { Feature, Me } from './api/types';
import { can } from './api/queries';

export interface NavItem { to: string; label: string; icon: IconName; feature?: Feature; admin?: boolean; active: (p: string) => boolean }

const MY_WORK: NavItem = { to: '/my-work', label: 'My Work', icon: 'list-todo', feature: 'my_work', active: (p) => p.startsWith('/my-work') };
const MATRIX: NavItem = { to: '/matrix', label: 'Function matrix', icon: 'grid-3x3', feature: 'matrix', active: (p) => /^\/anken\/[^/]+\/matrix/.test(p) };
const TICKETS: NavItem = { to: '/tickets', label: 'Tickets', icon: 'list-todo', feature: 'ticket', active: (p) => p.startsWith('/tickets') };
const OVERVIEW: NavItem = { to: '/anken', label: 'Overview', icon: 'layout-dashboard', feature: 'overview', active: (p) => p.startsWith('/anken') && !/\/matrix/.test(p) };
const DAILY: NavItem = { to: '/daily', label: 'Daily', icon: 'camera', feature: 'overview', active: (p) => p.startsWith('/daily') };
const TICKET_CHECK: NavItem = { to: '/ticket-check', label: 'Ticket check', icon: 'scan-search', feature: 'overview', active: (p) => p.startsWith('/ticket-check') };
const PLANNING: NavItem = { to: '/planning', label: 'Planning', icon: 'chart-gantt', feature: 'planning', active: (p) => p.startsWith('/planning') };
const EFFORT: NavItem = { to: '/effort/timesheet', label: 'Effort', icon: 'timer', feature: 'effort', active: (p) => p.startsWith('/effort') };
const TESTING: NavItem = { to: '/testing', label: 'Testing', icon: 'flask-conical', feature: 'testing', active: (p) => p.startsWith('/testing') };
const CALENDAR: NavItem = { to: '/calendar', label: 'Calendar', icon: 'calendar-days', feature: 'calendar', active: (p) => p.startsWith('/calendar') };

/** The Devices area: a part of the app of its own, with its own tab row under the top bar. */
export const inDevices = (p: string) => p === '/devices' || p.startsWith('/devices/');
const DEVICES: NavItem = { to: '/devices', label: 'Devices', icon: 'smartphone', feature: 'devices', active: (p) => p === '/devices' };
export const DEVICE_TABS: NavItem[] = [
  DEVICES,
  { to: '/devices/requests', label: 'Requests', icon: 'list-todo', feature: 'devices', active: (p) => p.startsWith('/devices/requests') },
  { to: '/devices/history', label: 'History', icon: 'scroll-text', feature: 'devices', active: (p) => p.startsWith('/devices/history') },
  { to: '/devices/settings', label: 'Settings', icon: 'settings', feature: 'devices', active: (p) => p.startsWith('/devices/settings') },
];

/** The tab row under the top bar: the screens of the anken picked in the switcher (or of all of them), in this order. */
export const TABS: NavItem[] = [OVERVIEW, DAILY, MATRIX, TICKETS, TICKET_CHECK, PLANNING, EFFORT, TESTING];

/** The top bar's links: the screens about people rather than one anken. */
export const GLOBAL_LINKS: NavItem[] = [MY_WORK, CALENDAR];

/** The admin's gear menu. */
export const ADMIN_LINKS: NavItem[] = [
  { to: '/onboarding', label: 'Onboarding', icon: 'sunrise', admin: true, active: (p) => p.startsWith('/onboarding') },
  { to: '/admin/users', label: 'Users', icon: 'users', admin: true, active: (p) => p.startsWith('/admin/users') },
  { to: '/settings/jira', label: 'Settings', icon: 'settings', admin: true, active: (p) => p.startsWith('/settings') },
];

/** The order the old sidebar had: a user's home is the first screen of it they may read, and moving the tabs must not change it. */
const HOME_ORDER: NavItem[] = [MY_WORK, MATRIX, TICKETS, OVERVIEW, DAILY, TICKET_CHECK, PLANNING, EFFORT, CALENDAR, TESTING];

const visible = (items: NavItem[], me: Me | undefined) => items.filter((n) => (n.admin ? !!me?.admin : !n.feature || can(me, n.feature, 'read')));
export const visibleTabs = (me: Me | undefined): NavItem[] => visible(TABS, me);
export const visibleGlobal = (me: Me | undefined): NavItem[] => visible(GLOBAL_LINKS, me);
export const visibleDeviceTabs = (me: Me | undefined): NavItem[] => visible(DEVICE_TABS, me);
export const visibleAdmin = (me: Me | undefined): NavItem[] => visible(ADMIN_LINKS, me);

/** The first screen the user may read (the old sidebar order), or null when there is none. */
export function homeOf(me: Me | undefined): string | null {
  return HOME_ORDER.find((n) => n.feature && can(me, n.feature, 'read'))?.to ?? null;
}
