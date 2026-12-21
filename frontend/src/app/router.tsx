import type { QueryClient } from '@tanstack/react-query';
import { createRootRouteWithContext, createRoute, createRouter, lazyRouteComponent, Outlet, redirect, type RouterHistory } from '@tanstack/react-router';
import { z } from 'zod';
// Search schemas and the tab list are imported directly so each screen's code can load lazily.
import { LoginPage, NoAccessPage } from '../features/auth';
import { calendarSearch, newLeaveSearch } from '../features/calendar/search';
import { dailySearch } from '../features/daily/search';
import { devicesSearch } from '../features/devices/search';
import { ticketCheckSearch } from '../features/ticket-check/search';
import { burndownSearch, timesheetSearch } from '../features/effort/search';
import { SCHEDULE_FILTERS } from '../features/overview/search';
import { matrixSearch } from '../features/matrix/search';
import { ticketsSearch } from '../features/tickets/search';
import { myWorkSearch } from '../features/my-work/search';
import { UsersPage } from '../features/users';
import { detailSearch, planningSearch } from '../features/planning/search';
import { isSettingsTab, settingsSearch } from '../features/settings/search';
import { summarySearch, testConfigSearch, testDailySearch, testDetailSearch, testFileSearch, testToolSearch } from '../features/testing/search';
import { ApiError } from '../shared/api/errors';
import { SelectMenus } from '../shared/ui/SelectMenus';
import { can, meQuery, visibleAnkenQuery } from '../shared/api/queries';
import type { Feature } from '../shared/api/types';
import { homeOf } from '../shared/nav';
import { isDraftKey, storedAnken } from '../shared/state/anken';
import { AppShell, NotFound } from './AppShell';

const calendarPages = () => import('../features/calendar');
const effortPages = () => import('../features/effort');
const matrixPages = () => import('../features/matrix');
const testingPages = () => import('../features/testing');
// Each Planning tab loads only its own page: the Detail plan is large, and the Gantt should not wait for it.
const ganttPage = () => import('../features/planning/components/PlanningPage');
const masterSchedulePage = () => import('../features/planning/schedule/MasterSchedulePage');
const detailPlanPage = () => import('../features/planning/detail/DetailPlanPage');
const devicePages = () => import('../features/devices');

interface Ctx { queryClient: QueryClient }

/** On every screen: `ticket` is open in the side panel; `anken` is the global switcher's anken (useAnkenScope). */
const root = createRootRouteWithContext<Ctx>()({
  validateSearch: z.object({ ticket: z.string().optional().catch(undefined), anken: z.string().optional().catch(undefined) }),
  // every select in the app (sign-in included) opens the app-style option list
  component: () => <><SelectMenus /><Outlet /></>,
  notFoundComponent: NotFound,
});

/** The signed-in user, or a redirect to /login (no session). */
async function loadMe(queryClient: QueryClient, next: string) {
  try {
    return await queryClient.ensureQueryData(meQuery);
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) throw redirect({ to: '/login', search: { next } });
    throw e;
  }
}

/** Everything inside the sidebar shell needs an active user. */
const app = createRoute({
  getParentRoute: () => root,
  id: 'app',
  component: AppShell,
  notFoundComponent: NotFound,
  beforeLoad: async ({ context, location }) => {
    const me = await loadMe(context.queryClient, location.href);
    if (me.access !== 'active') throw redirect({ to: '/no-access' });
  },
});

const login = createRoute({
  getParentRoute: () => root,
  path: 'login',
  validateSearch: z.object({ next: z.string().optional().catch(undefined) }),
  component: LoginPage,
});
const noAccess = createRoute({
  getParentRoute: () => root,
  path: 'no-access',
  beforeLoad: async ({ context, location }) => { await loadMe(context.queryClient, location.href); },
  component: NoAccessPage,
});

/** The first screen the user may read, in sidebar order; /no-access when there is none. */
async function home(queryClient: QueryClient) {
  return homeOf(await queryClient.ensureQueryData(meQuery)) ?? '/no-access';
}

/** `staticData.feature` of a screen: without read on it the shell shows "no access" instead of the screen (AppShell). */
const needs = (feature: Feature) => ({ staticData: { feature } });
/** {@link needs}, for a screen of the anken's Jira data: a draft anken has none, AppShell says so instead of the screen. */
const needsAnken = (feature: Feature) => ({ staticData: { feature, ankenScreen: true } });

const index = createRoute({ getParentRoute: () => app, path: '/', beforeLoad: async ({ context }) => { throw redirect({ to: await home(context.queryClient) }); } });
/**
 * A search middleware that drops `keys` when a navigation changes the switcher's anken: they belong to one anken (a phase,
 * a person of its scope) and would show another anken's data or a 404.
 */
function dropOnAnkenChange<K extends string>(...keys: K[]) {
  return <S extends { anken?: string } & Partial<Record<K, unknown>>>({ search, next }: { search: S; next: (s: S) => S }): S => {
    const out = next(search);
    return out.anken === search.anken ? out : { ...out, ...Object.fromEntries(keys.map((k) => [k, undefined])) };
  };
}

/**
 * As {@link dropOnAnkenChange}, but only the values carried over from the anken left: a value the link itself sets (it
 * differs from the one left) is the new anken's own and stays, as the Function matrix's test chip opens its file.
 */
function dropCarriedOnAnkenChange<K extends string>(...keys: K[]) {
  return <S extends { anken?: string } & Partial<Record<K, unknown>>>({ search, next }: { search: S; next: (s: S) => S }): S => {
    const out = next(search);
    if (out.anken === search.anken) return out;
    return { ...out, ...Object.fromEntries(keys.filter((k) => out[k] === search[k]).map((k) => [k, undefined])) };
  };
}

// A member picked in another anken may not be a person of the new one; without it My Work shows the viewer's own work.
const myWork = createRoute({
  getParentRoute: () => app,
  path: 'my-work',
  ...needsAnken('my_work'),
  validateSearch: myWorkSearch,
  search: { middlewares: [dropOnAnkenChange('member')] },
  component: lazyRouteComponent(() => import('../features/my-work'), 'MyWorkPage'),
});

/**
 * "Function Matrix" in the sidebar: the switcher's anken; under "All my anken" the first visible anken that has functions,
 * else the first one (its matrix explains why it is empty).
 */
const matrixEntry = createRoute({
  getParentRoute: () => app,
  path: 'matrix',
  ...needs('matrix'),
  beforeLoad: async ({ context, search }) => {
    if (!can(await context.queryClient.ensureQueryData(meQuery), 'matrix')) return;
    const anken = await context.queryClient.ensureQueryData(visibleAnkenQuery);
    const scope = search.anken || storedAnken();
    // a draft anken opens on AppShell's notice, not on another anken
    if (isDraftKey(scope)) throw redirect({ to: '/anken/$epic/matrix', params: { epic: scope } });
    const first = anken.find((a) => a.key === scope) ?? anken.find((a) => a.has_functions) ?? anken[0];
    throw first ? redirect({ to: '/anken/$epic/matrix', params: { epic: first.key } }) : redirect({ to: '/anken' });
  },
});
/** "Tickets" in the sidebar: the switcher's anken, else the first visible one. */
const ticketsEntry = createRoute({
  getParentRoute: () => app,
  path: 'tickets',
  ...needs('ticket'),
  beforeLoad: async ({ context, search }) => {
    if (!can(await context.queryClient.ensureQueryData(meQuery), 'ticket')) return;
    const anken = await context.queryClient.ensureQueryData(visibleAnkenQuery);
    const scope = (search as { anken?: string }).anken || storedAnken();
    if (isDraftKey(scope)) throw redirect({ to: '/tickets/$epic', params: { epic: scope } });
    const first = anken.find((a) => a.key === scope) ?? anken[0];
    throw first ? redirect({ to: '/tickets/$epic', params: { epic: first.key } }) : redirect({ to: '/anken' });
  },
});
const tickets = createRoute({ getParentRoute: () => app, path: 'tickets/$epic', ...needsAnken('ticket'), validateSearch: ticketsSearch, component: lazyRouteComponent(() => import('../features/tickets'), 'TicketsPage') });
const overview = createRoute({ getParentRoute: () => app, path: 'anken', ...needsAnken('overview'), component: lazyRouteComponent(() => import('../features/overview'), 'OverviewPage') });
const ankenDetail = createRoute({ getParentRoute: () => app, path: 'anken/$epic', ...needsAnken('overview'), component: lazyRouteComponent(() => import('../features/overview'), 'OverviewPage') });
const ticketList = createRoute({
  getParentRoute: () => app,
  path: 'anken/$epic/tickets',
  ...needsAnken('overview'),
  validateSearch: z.object({ label: z.enum(SCHEDULE_FILTERS).catch('overdue'), phase: z.string().optional().catch(undefined) }),
  component: lazyRouteComponent(() => import('../features/overview'), 'TicketListPage'),
});
const matrix = createRoute({ getParentRoute: () => app, path: 'anken/$epic/matrix', ...needsAnken('matrix'), validateSearch: matrixSearch, component: lazyRouteComponent(matrixPages, 'MatrixPage') });
// the Add function screen is gone (functions are added in Detail plan); an old link opens the Matrix
const addFunction = createRoute({
  getParentRoute: () => app, path: 'anken/$epic/matrix/new',
  beforeLoad: ({ params }) => { throw redirect({ to: '/anken/$epic/matrix', params, replace: true }); },
});
const phaseSettings = createRoute({ getParentRoute: () => app, path: 'anken/$epic/matrix/phases', ...needsAnken('matrix'), component: lazyRouteComponent(matrixPages, 'PhaseSettingsPage') });

const daily = createRoute({
  getParentRoute: () => app,
  path: 'daily',
  ...needsAnken('overview'),
  validateSearch: dailySearch,
  search: { middlewares: [dropOnAnkenChange('date', 'phase')] },
  component: lazyRouteComponent(() => import('../features/daily'), 'DailyPage'),
});

const ticketCheck = createRoute({
  getParentRoute: () => app,
  path: 'ticket-check',
  ...needsAnken('overview'),
  validateSearch: ticketCheckSearch,
  component: lazyRouteComponent(() => import('../features/ticket-check'), 'TicketCheckPage'),
});

const planning = createRoute({ getParentRoute: () => app, path: 'planning', ...needsAnken('planning'), validateSearch: planningSearch, component: lazyRouteComponent(ganttPage, 'PlanningPage') });
const planningSchedule = createRoute({ getParentRoute: () => app, path: 'planning/schedule', ...needs('planning'), component: lazyRouteComponent(masterSchedulePage, 'MasterSchedulePage') });

const planningDetail = createRoute({ getParentRoute: () => app, path: 'planning/detail', ...needs('planning'), validateSearch: detailSearch, component: lazyRouteComponent(detailPlanPage, 'DetailPlanPage') });

const onboardingPages = () => import('../features/onboarding');
const onboarding = createRoute({ getParentRoute: () => app, path: 'onboarding', beforeLoad: ({ context }) => adminOnly(context.queryClient), component: lazyRouteComponent(onboardingPages, 'OnboardingPage') });
const onboardingNew = createRoute({ getParentRoute: () => app, path: 'onboarding/new', beforeLoad: ({ context }) => adminOnly(context.queryClient), component: lazyRouteComponent(onboardingPages, 'NewOnboardingPage') });
// the Detail plan was onboarding's last step before it became Planning's alone
const onboardingStep = createRoute({ getParentRoute: () => app, path: 'onboarding/$epic/$step', beforeLoad: async ({ context, params }) => {
  await adminOnly(context.queryClient);
  if (params.step === 'detail') throw redirect({ to: '/planning/detail', search: { anken: params.epic } });
  // the Master schedule step is gone (it is made from the Detail plan): Add member is the last step
  if (params.step === 'schedule') throw redirect({ to: '/onboarding/$epic/$step', params: { epic: params.epic, step: 'members' } });
}, component: lazyRouteComponent(onboardingPages, 'OnboardingStepPage') });

const effort = createRoute({ getParentRoute: () => app, path: 'effort', ...needs('effort'), beforeLoad: () => { throw redirect({ to: '/effort/timesheet' }); } });
const timesheet = createRoute({ getParentRoute: () => app, path: 'effort/timesheet', ...needsAnken('effort'), validateSearch: timesheetSearch, component: lazyRouteComponent(effortPages, 'TimesheetPage') });
const analysis = createRoute({ getParentRoute: () => app, path: 'effort/analysis', ...needsAnken('effort'), component: lazyRouteComponent(effortPages, 'AnalysisPage') });
const burndown = createRoute({
  getParentRoute: () => app,
  path: 'effort/burndown',
  ...needsAnken('effort'),
  validateSearch: burndownSearch,
  search: { middlewares: [dropOnAnkenChange('phase', 'task', 'member')] },
  component: lazyRouteComponent(effortPages, 'BurndownPage'),
});

// A test case file (`file`), a phase and a tester (`pic`) belong to the anken the file was uploaded to (each anken sees only
// its own files): picking another anken drops them.
const testing = createRoute({ getParentRoute: () => app, path: 'testing', ...needsAnken('testing'), validateSearch: summarySearch,
  search: { middlewares: [dropCarriedOnAnkenChange('file', 'phase')] }, component: lazyRouteComponent(testingPages, 'TestSummaryPage') });
const testingDaily = createRoute({ getParentRoute: () => app, path: 'testing/daily', ...needsAnken('testing'), validateSearch: testDailySearch,
  search: { middlewares: [dropCarriedOnAnkenChange('file', 'phase', 'pic')] }, component: lazyRouteComponent(testingPages, 'TestDailyPage') });
const testingFile = createRoute({ getParentRoute: () => app, path: 'testing/file', ...needsAnken('testing'), validateSearch: testFileSearch,
  search: { middlewares: [dropCarriedOnAnkenChange('file', 'phase', 'scope', 'status', 'sheet', 'missing', 'by')] }, component: lazyRouteComponent(testingPages, 'TestFilePage') });
const testingDetail = createRoute({ getParentRoute: () => app, path: 'testing/detail', ...needsAnken('testing'), validateSearch: testDetailSearch,
  search: { middlewares: [dropCarriedOnAnkenChange('file', 'phase', 'phased', 'sheet')] }, component: lazyRouteComponent(testingPages, 'TestDetailPage') });
const testingTool = createRoute({
  getParentRoute: () => app, path: 'testing/tool', ...needsAnken('testing'), validateSearch: testToolSearch,
  search: { middlewares: [dropOnAnkenChange('view', 'attention')] },
  component: lazyRouteComponent(testingPages, 'TestToolPage'),
});
const testingConfig = createRoute({ getParentRoute: () => app, path: 'testing/config', ...needsAnken('testing'), validateSearch: testConfigSearch, component: lazyRouteComponent(testingPages, 'TestConfigPage') });

const calendar = createRoute({ getParentRoute: () => app, path: 'calendar', ...needsAnken('calendar'), validateSearch: calendarSearch, component: lazyRouteComponent(calendarPages, 'CalendarPage') });
const newLeave = createRoute({ getParentRoute: () => calendar, path: 'leave/new', validateSearch: newLeaveSearch, component: lazyRouteComponent(calendarPages, 'LeaveDialogRoute') });
const editLeave = createRoute({ getParentRoute: () => calendar, path: 'leave/$id', component: lazyRouteComponent(calendarPages, 'LeaveDialogRoute') });
const importLeave = createRoute({ getParentRoute: () => calendar, path: 'import/$step', component: lazyRouteComponent(calendarPages, 'ImportWizardRoute') });

// The Devices area: a part of the app of its own (its own tab row), not about one anken.
const devices = createRoute({ getParentRoute: () => app, path: 'devices', ...needs('devices'), validateSearch: devicesSearch, component: lazyRouteComponent(devicePages, 'DevicesPage') });
const deviceRequests = createRoute({ getParentRoute: () => app, path: 'devices/requests', ...needs('devices'), component: lazyRouteComponent(devicePages, 'RequestsPage') });
const deviceHistory = createRoute({ getParentRoute: () => app, path: 'devices/history', ...needs('devices'), component: lazyRouteComponent(devicePages, 'HistoryPage') });
const deviceSettings = createRoute({ getParentRoute: () => app, path: 'devices/settings', ...needs('devices'), component: lazyRouteComponent(devicePages, 'DeviceSettingsPage') });

/** Users and Settings are for admins; anyone else goes to their first screen. */
async function adminOnly(queryClient: QueryClient) {
  const me = await queryClient.ensureQueryData(meQuery);
  if (!me.admin) throw redirect({ to: homeOf(me) ?? '/no-access' });
}

const settings = createRoute({
  getParentRoute: () => app,
  path: 'settings',
  beforeLoad: async ({ context }) => {
    await adminOnly(context.queryClient);
    throw redirect({ to: '/settings/$tab', params: { tab: 'jira' } });
  },
});
const settingsTab = createRoute({
  getParentRoute: () => app,
  path: 'settings/$tab',
  validateSearch: settingsSearch,
  beforeLoad: async ({ context, params }) => {
    await adminOnly(context.queryClient);
    if (!isSettingsTab(params.tab)) throw redirect({ to: '/settings/$tab', params: { tab: 'jira' } });
  },
  component: lazyRouteComponent(() => import('../features/settings'), 'SettingsPage'),
});

const adminUsers = createRoute({
  getParentRoute: () => app,
  path: 'admin/users',
  beforeLoad: ({ context }) => adminOnly(context.queryClient),
  component: UsersPage,
});

const routeTree = root.addChildren([
  login, noAccess,
  app.addChildren([
  index, myWork, matrixEntry, ticketsEntry, tickets, overview, ankenDetail, ticketList, matrix, addFunction, phaseSettings, daily, ticketCheck, planning, planningSchedule, planningDetail, onboarding, onboardingNew, onboardingStep, effort, timesheet, analysis, burndown,
  testing, testingDaily, testingDetail, testingFile, testingTool, testingConfig,
  calendar.addChildren([newLeave, editLeave, importLeave]), devices, deviceRequests, deviceHistory, deviceSettings, settings, settingsTab, adminUsers,
  ]),
]);

export function makeRouter(queryClient: QueryClient, history?: RouterHistory) {
  return createRouter({ routeTree, context: { queryClient }, history, defaultPreload: 'intent', scrollRestoration: true });
}

declare module '@tanstack/react-router' {
  interface Register { router: ReturnType<typeof makeRouter> }
  interface StaticDataRouteOption { feature?: Feature; ankenScreen?: boolean }
}
