import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import meBa from './fixtures/me-ba.json';
import { pickAnken } from './ankenSwitcher';
import { fixtures, renderApp, server } from './renderApp';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => { cleanup(); server.resetHandlers(); localStorage.clear(); });
afterAll(() => server.close());

describe('screens render API data at their URLs', () => {
  it('redirects / to My Work and shows the member\'s deadlines', async () => {
    const { router } = renderApp('/?ticket=');
    expect(await screen.findByRole('heading', { name: 'My Work' })).toBeTruthy();
    expect(router.state.location.pathname).toBe('/my-work');
    const delay = await screen.findByRole('region', { name: 'Delay task' });
    expect(within(delay).getByText('PAY-1012')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Your backlog' })).getByText('Overdue')).toBeTruthy();
  });

  it('shows the planned start and end on the task cards, on the key line, and the planned start in the backlog', async () => {
    renderApp('/my-work?member=binh');
    const delay = await screen.findByRole('region', { name: 'Delay task' });
    const key = within(delay).getByText('PAY-1012');
    expect(key.parentElement?.textContent).toContain('09/28 – 10/02 · late 3d'); // the line of the ticket id
    const row = within(screen.getByRole('region', { name: 'Your backlog' })).getByText('PAY-1012').closest('[role="button"]') as HTMLElement;
    expect(row.textContent).toContain('Plan start09/28');
    expect(row.textContent).toContain('Deadline10/02 · late 3d');
  });

  it('shows a cancelled function as Cancel, after the Total that leaves it out', async () => {
    const m = structuredClone(fixtures.matrix) as unknown as { functions: Record<string, unknown>[]; stats: Record<string, unknown> };
    Object.assign(m.functions[8], { state: 'cancel', group: 'C', pct: 100 });
    Object.assign(m.stats, { functions_total: 11, functions_cancelled: 1 });
    server.use(http.get('*/api/v1/anken/PAY-1100/matrix', () => HttpResponse.json(m)));
    renderApp('/anken/PAY-1100/matrix');
    expect(await screen.findByText('1/11 functions done · 1 cancelled')).toBeTruthy();
    const summary = screen.getByRole('region', { name: 'Status summary' });
    expect(within(summary).getByText('12/12 function')).toBeTruthy();
    fireEvent.click(within(summary).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByText('Payment method selection')).toBeNull());
    expect(screen.getByText('Payment gateway timeout handling')).toBeTruthy();
  });

  it('applies matrix filters from the URL', async () => {
    renderApp('/anken/PAY-1100/matrix?members=binh');
    expect(await screen.findByText('Domestic card payment')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Status summary' })).getByText('3/12 function')).toBeTruthy();
    expect(screen.queryByText('Payment method selection')).toBeNull();
  });

  it('lists the phases of an anken, expands a phase\'s Tasks and opens the matrix of a phase', async () => {
    const phases = [
      { name: 'ITA', pct: 62, closed: 12, total: 20, start: '2026-10-17', end: '2026-11-30', spent_h: 31, remaining_h: 19, schedule: fixtures.anken[0].phases[0].schedule },
      { name: 'Other', pct: 0, closed: 0, total: 0, start: null, end: null, spent_h: 0, remaining_h: 0, schedule: fixtures.anken[0].phases[0].schedule },
    ];
    const tasks = [
      { key: 'PAY-1101', summary: '[Pay][LocalTask] ITA Prepare', name: 'ITA Prepare', phase: 'ITA', status: 'C', pct: 100, closed: 8, total: 8, start: '2026-10-17', end: '2026-10-20' },
      { key: 'PAY-1102', summary: '[Pay][LocalTask] ITA Execute', name: 'ITA Execute', phase: 'ITA', status: 'W', pct: 30, closed: 4, total: 12, start: '2026-10-21', end: '2026-11-30' },
    ];
    server.use(http.get('*/api/v1/anken/PAY-1100', () => HttpResponse.json({ card: { ...fixtures.anken[0], phases }, attention: [], tasks, not_members: [] })));
    const { router } = renderApp('/anken/PAY-1100');
    const detail = await screen.findByRole('region', { name: 'PAY-1100 details' });
    expect(within(detail).getByText('12/20 sub-tasks done')).toBeTruthy();
    expect(within(detail).getByText('0/0 sub-tasks done')).toBeTruthy();
    expect(within(detail).queryByRole('link', { name: 'View Other as matrix' })).toBeNull();
    fireEvent.click(within(detail).getByRole('button', { name: 'Show tasks of ITA' }));
    const list = within(detail).getByRole('list', { name: 'Tasks of ITA' });
    expect(within(list).getByText('ITA Prepare')).toBeTruthy();
    expect(within(list).getByText('8/8 sub-tasks done')).toBeTruthy();
    expect(within(detail).getByRole('button', { name: 'Hide tasks of ITA' }).getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(within(detail).getByRole('link', { name: 'View ITA as matrix' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/anken/PAY-1100/matrix'));
    expect(router.state.location.search).toMatchObject({ phase: 'ITA' });
  });

  it('points to Setting phase when the shown Tasks have no functions', async () => {
    const parents = [
      { key: 'PAY-1101', summary: '[Pay] Prepare', name: 'Prepare', phase: 'Prepare', group: 'Prepare', prefix: 'Prepare', workflow: true, functions: 0 },
      { key: 'PAY-1102', summary: '[Pay] Implement', name: 'Implement', phase: 'Implement', group: 'Implement', prefix: 'Implement', workflow: true, functions: 12 },
    ];
    server.use(http.get('*/api/v1/anken/PAY-1100/matrix', () => HttpResponse.json({ ...fixtures.matrix, functions: [], parents, task_keys: ['PAY-1101'] })));
    renderApp('/anken/PAY-1100/matrix?tasks=PAY-1101');
    expect(await screen.findByText(/The shown sub-phases have no functions yet/)).toBeTruthy();
    expect(screen.getAllByRole('link', { name: /Setting phase/ })[0].getAttribute('href')).toBe('/anken/PAY-1100/matrix/phases');
  });

  it('opens the first anken\'s matrix from the sidebar even when no anken has functions yet', async () => {
    const empty = { ...fixtures.matrix, functions: [], parents: [], task_keys: [] };
    server.use(
      http.get('*/api/v1/anken', () => HttpResponse.json(fixtures.anken.map((a) => ({ ...a, has_functions: false })))),
      http.get('*/api/v1/anken/PAY-1100/matrix', () => HttpResponse.json(empty)),
    );
    const { router } = renderApp('/matrix');
    expect(await screen.findByText(/No sub-tasks in this anken follow the naming rule yet/)).toBeTruthy();
    expect(router.state.location.pathname).toBe('/anken/PAY-1100/matrix');
  });

  it('has no Add function screen on the Function Matrix (functions are added in Detail plan); its old URL opens the Matrix', async () => {
    const { router } = renderApp('/anken/PAY-1100/matrix/new');
    await waitFor(() => expect(router.state.location.pathname).toBe('/anken/PAY-1100/matrix'));
    await screen.findByRole('button', { name: 'Phase settings' });
  });

  it('opens Setting phase from a settings button on the Matrix, not from a tab, and comes back by the back link', async () => {
    const { router } = renderApp('/anken/PAY-1100/matrix');
    const settings = (await screen.findAllByRole('button', { name: 'Phase settings' }))[0];
    // in the header of the phase matrix it sets up, not on a row of its own
    expect(settings.closest('section')?.getAttribute('aria-label')).toMatch(/ matrix$/);
    fireEvent.click(settings);
    expect(screen.queryByRole('tablist', { name: 'Function matrix' })).toBeNull();
    await waitFor(() => expect(router.state.location.pathname).toBe('/anken/PAY-1100/matrix/phases'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Setting phase' })).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'Back to Function matrix' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/anken/PAY-1100/matrix'));
  });

  describe('View as on My Work is for PM, PIM and admins', () => {
    it('a BA sees only their own work: no picker, and a member in the URL is ignored', async () => {
      const asked: string[] = [];
      server.use(
        http.get('*/api/v1/me', () => HttpResponse.json(meBa)),
        http.get('*/api/v1/my-work', ({ request }) => { asked.push(new URL(request.url).searchParams.get('member') ?? ''); return HttpResponse.json(fixtures.myWork); }),
      );
      renderApp('/my-work?member=binh');
      await waitFor(() => expect(asked).toContain('an'));
      expect(asked).not.toContain('binh');
      expect(screen.queryByLabelText('View as')).toBeNull();
    });

    it('a PIM picks whose work to view', async () => {
      server.use(http.get('*/api/v1/me', () => HttpResponse.json({ ...meBa, role: 'PIM' })));
      renderApp('/my-work?member=binh');
      expect(await screen.findByLabelText('View as')).toBeTruthy();
    });

    it('an admin picks whose work to view', async () => {
      renderApp('/my-work?member=binh');
      expect(await screen.findByLabelText('View as')).toBeTruthy();
    });
  });

  it('shows the colour legend as a hint in the phase header, not as a row above the matrices', async () => {
    renderApp('/anken/PAY-1100/matrix');
    const phase = (await screen.findAllByRole('region')).find((r) => r.getAttribute('aria-label')?.endsWith(' matrix'))!;
    const hint = within(phase).getByRole('button', { name: 'How to read the matrix' });
    expect(screen.queryByRole('tooltip')).toBeNull(); // no room taken until asked for
    fireEvent.mouseEnter(hint);
    const tip = screen.getByRole('tooltip'); // drawn on body, so no card clips it
    expect(hint.getAttribute('aria-describedby')).toBe(tip.id);
    for (const label of ['NYS', 'On schedule', 'Early start', 'Late start', 'Delay', 'Resolved', 'Closed', 'Over estimate']) {
      expect(within(tip).getByText(label)).toBeTruthy();
    }
    expect(screen.getAllByText('Late start').every((el) => tip.contains(el) || el.closest('section'))).toBe(true);
  });

  it('collapses and expands a sub-phase, and all sub-phases of a phase', async () => {
    renderApp('/anken/PAY-1100/matrix');
    const phase = (await screen.findAllByRole('region')).find((r) => r.getAttribute('aria-label')?.endsWith(' matrix'))!;
    const groups = within(phase).getAllByRole('rowgroup');
    const first = groups[0];
    const name = first.getAttribute('aria-label')!;
    const rows = () => first.childElementCount - 1; // under the sub-phase header
    expect(rows()).toBeGreaterThan(0);
    const toggle = within(first).getByRole('button', { name: `Collapse ${name}` });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(toggle);
    expect(rows()).toBe(0);
    fireEvent.click(within(first).getByRole('button', { name: `Expand ${name}` }));
    expect(rows()).toBeGreaterThan(0);
    fireEvent.click(within(phase).getByRole('button', { name: 'Collapse all' }));
    expect(groups.every((g) => g.childElementCount === 1)).toBe(true);
    fireEvent.click(within(phase).getByRole('button', { name: 'Expand all' }));
    expect(rows()).toBeGreaterThan(0);
  });

  it('writes matrix filter changes back to the URL', async () => {
    const { router } = renderApp('/anken/PAY-1100/matrix');
    fireEvent.change(await screen.findByLabelText('Search functions'), { target: { value: 'refund' } });
    await waitFor(() => expect(router.state.location.search).toMatchObject({ q: 'refund' }));
    expect(screen.getAllByText(/^1\/12 function/).length).toBeGreaterThan(0);
  });

  it('warns about a worklog whose author does no work on the step', async () => {
    const warnings = [{ kind: 'invalid_worklog', value: 1.5, member_id: 'binh', date: '2026-10-02' }];
    server.use(http.get('*/api/v1/tickets/PAY-1213', () => HttpResponse.json({ ...fixtures.ticket, warnings })));
    renderApp('/my-work?member=binh&ticket=PAY-1213');
    const panel = await screen.findByRole('complementary', { name: 'Ticket PAY-1213' });
    expect(await within(panel).findByText(/logged 1\.50h on .*: not a role that works on this step/)).toBeTruthy();
  });

  it('opens the ticket panel from ?ticket= and disables Jira edits without a writer', async () => {
    server.use(http.get('*/api/v1/meta', () => HttpResponse.json({ ...fixtures.meta, mode: 'jira', capabilities: { jira_write: false, planning_push: false } })));
    renderApp('/my-work?member=binh&ticket=PAY-1213');
    const panel = await screen.findByRole('complementary', { name: 'Ticket PAY-1213' });
    await within(panel).findByText(/Domestic card payment – Fix comment BAL/);
    await waitFor(() => expect((within(panel).getByLabelText('Status') as HTMLSelectElement).disabled).toBe(true));
    expect(within(panel).getByText(/Writing to Jira is not available/)).toBeTruthy();
    expect(within(panel).getByRole('link', { name: /Domestic card payment – Fix comment BAL/ }).getAttribute('href'))
      .toBe('https://acme-pay.atlassian.net/browse/PAY-1213');
  });

  it('keeps ticket edits as a draft, reviews them against Jira and applies exactly the reviewed changes', async () => {
    let previewed: unknown;
    let applied: unknown;
    const change = { field: 'planned_end', jira_field: 'customfield_10016', before: '2026-10-08', after: '2026-10-09' };
    server.use(
      http.post('*/api/v1/tickets/PAY-1213/changes/preview', async ({ request }) => {
        previewed = await request.json();
        return HttpResponse.json({ key: 'PAY-1213', summary: 'Fix comment BAL', changes: [change], transition: null, jira_status: null,
          estimate_tracking: false, requests: [{ method: 'PUT', path: '/rest/api/3/issue/PAY-1213', body: '{"fields":{"customfield_10016":"2026-10-09"}}' }] });
      }),
      http.patch('*/api/v1/tickets/PAY-1213', async ({ request }) => {
        applied = await request.json();
        return HttpResponse.json(fixtures.ticket);
      }),
    );
    renderApp('/my-work?member=binh&ticket=PAY-1213');
    const panel = await screen.findByRole('complementary', { name: 'Ticket PAY-1213' });
    await within(panel).findByText(/Domestic card payment – Fix comment BAL/);
    fireEvent.change(within(panel).getByLabelText('Planned End'), { target: { value: '2026-10-09' } });
    expect(within(panel).getByText(/1 change not sent · Planned End/)).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: 'Review & apply' }));
    const dialog = await screen.findByRole('dialog', { name: 'Apply to Jira' });
    expect(previewed).toEqual({ planned_end: '2026-10-09' });
    expect(within(dialog).getByText('customfield_10016')).toBeTruthy();
    // the requests go to the console, not the review
    expect(within(dialog).queryByText('PUT /rest/api/3/issue/PAY-1213')).toBeNull();
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'groupCollapsed').mockImplementation(() => {});
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply 1 change' }));
    // the review closes at once; the write runs in the background and a toast tells when it is done
    expect(screen.queryByRole('dialog', { name: 'Apply to Jira' })).toBeNull();
    await waitFor(() => expect(applied).toEqual({ changes: [{ field: 'planned_end', before: '2026-10-08', after: '2026-10-09' }] }));
    expect(log).toHaveBeenCalledWith('PUT /rest/api/3/issue/PAY-1213', { fields: { customfield_10016: '2026-10-09' } });
    expect(await screen.findByText('PAY-1213 is updated in Jira · 1 field written')).toBeTruthy();
    vi.restoreAllMocks();
  });

  it('keeps the not-started outline on a NYS cell whose tone is late, and reds the dates of a late finish', async () => {
    const m = JSON.parse(JSON.stringify(fixtures.matrix));
    const cells = m.functions[0].cells.filter(Boolean);
    Object.assign(cells[0], { status: 'N', tone: 'delay' });
    Object.assign(cells[1], { status: 'R', tone: 'res', actual_end: '2026-09-16', schedule: { ...cells[1].schedule, finish: 'late_finish' } });
    server.use(http.get('*/api/v1/anken/PAY-1100/matrix', () => HttpResponse.json(m)));
    renderApp('/anken/PAY-1100/matrix');
    const nys = await screen.findByRole('button', { name: `${cells[0].key} NYS` });
    expect(nys.style.border).toContain('dashed');
    expect(nys.style.border).toContain('--tn-delay');
    const res = screen.getByRole('button', { name: `${cells[1].key} Resolved` });
    expect(within(res).getByTitle('Actual Start – Actual End').style.color).toBe('var(--hl-red-fg)');
  });

  it('shows a 3-step function with three cells', async () => {
    const m = JSON.parse(JSON.stringify(fixtures.matrix));
    Object.assign(m.functions[0], { cells: m.functions[0].cells.slice(0, 3), current: 1 });
    server.use(http.get('*/api/v1/anken/PAY-1100/matrix', () => HttpResponse.json(m)));
    renderApp('/anken/PAY-1100/matrix');
    expect(await screen.findByText('No JM steps')).toBeTruthy();
    expect(screen.queryByTitle(/^Step \d\/\d/)).toBeNull(); // no step count on the row
  });

  it('opens the ticket panel over the matrix when a cell is clicked', async () => {
    const { router } = renderApp('/anken/PAY-1100/matrix?members=binh');
    fireEvent.click(await screen.findByRole('button', { name: /^PAY-1213 / }));
    await screen.findByRole('complementary', { name: 'Ticket PAY-1213' });
    expect(router.state.location.pathname).toBe('/anken/PAY-1100/matrix');
    expect(router.state.location.search).toMatchObject({ members: 'binh', ticket: 'PAY-1213' });
  });

  it('shows one matrix per phase and a section per Task, with the dates of each Task', async () => {
    const task = (key: string, name: string, group: string, functions: number) =>
      ({ key, summary: `[Pay][LocalTask] ${name}`, name, phase: group, group, prefix: group, workflow: true, functions, start: '2026-10-05', end: '2026-10-16' });
    const parents = [task('PAY-1301', 'ITA Prepare', 'ITA', 1), task('PAY-1302', 'ITA Execute', 'ITA', 1), task('PAY-1303', 'UAT Execute', 'UAT', 1)];
    const [f1, f2, f3] = fixtures.matrix.functions;
    const rows = [{ ...f1, task_key: 'PAY-1301' }, { ...f2, task_key: 'PAY-1302' }, { ...f3, task_key: 'PAY-1303' }];
    server.use(http.get('*/api/v1/anken/PAY-1100/matrix', ({ request }) => {
      const keys = new URL(request.url).searchParams.getAll('tasks');
      const shown = keys.length ? keys : ['PAY-1301', 'PAY-1302'];
      return HttpResponse.json({ ...fixtures.matrix, parents, task_keys: shown, functions: rows.filter((r) => shown.includes(r.task_key)) });
    }));
    renderApp('/anken/PAY-1100/matrix');
    const ita = await screen.findByRole('region', { name: 'ITA matrix' });
    expect(within(ita).getAllByRole('rowgroup').map((g) => g.getAttribute('aria-label'))).toEqual(['ITA Prepare', 'ITA Execute']);
    expect(within(within(ita).getAllByRole('rowgroup')[0]).getByText('10/05 – 10/16')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'UAT matrix' })).toBeNull();
    cleanup();
    renderApp('/anken/PAY-1100/matrix?tasks=PAY-1301,PAY-1302,PAY-1303');
    expect(await screen.findByRole('region', { name: 'UAT matrix' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'ITA matrix' })).toBeTruthy();
    expect(screen.getByText(/from the link/)).toBeTruthy();
  });

  it('reorders phases and sub-phases by drag and drop and keeps the layout in this browser', async () => {
    const task = (key: string, name: string, group: string) =>
      ({ key, summary: `[Pay][LocalTask] ${name}`, name, phase: group, group, prefix: group, workflow: true, functions: 1 });
    const parents = [task('PAY-1301', 'ITA Prepare', 'ITA'), task('PAY-1302', 'ITA Execute', 'ITA'), task('PAY-1303', 'UAT Execute', 'UAT')];
    const asked: string[][] = [];
    server.use(http.get('*/api/v1/anken/PAY-1100/matrix', ({ request }) => {
      const shown = new URL(request.url).searchParams.getAll('shown');
      asked.push(shown);
      return HttpResponse.json({ ...fixtures.matrix, parents, task_keys: shown.length ? shown : ['PAY-1301', 'PAY-1302'], functions: [] });
    }));
    renderApp('/anken/PAY-1100/matrix/phases');
    const uat = await screen.findByRole('group', { name: 'UAT' });
    const ita = screen.getByRole('group', { name: 'ITA' });
    const dt = { setData: () => {}, effectAllowed: '' };
    fireEvent.dragStart(uat, { dataTransfer: dt });
    fireEvent.dragOver(ita, { dataTransfer: dt });
    fireEvent.drop(ita, { dataTransfer: dt });
    expect(screen.getAllByRole('group').map((g) => g.getAttribute('aria-label'))).toEqual(['UAT', 'ITA']);
    const execute = screen.getByRole('button', { name: /^ITA Execute/ });
    fireEvent.dragStart(execute, { dataTransfer: dt });
    fireEvent.drop(screen.getByRole('button', { name: /^UAT Execute/ }), { dataTransfer: dt }); // another phase: refused
    expect(screen.getAllByRole('button', { name: /Execute|Prepare/ }).map((b) => b.textContent)).toEqual(['UAT Execute1', 'ITA Prepare1', 'ITA Execute1']);
    fireEvent.dragOver(screen.getByRole('button', { name: /^ITA Prepare/ }), { dataTransfer: dt });
    fireEvent.drop(screen.getByRole('button', { name: /^ITA Prepare/ }), { dataTransfer: dt });
    expect(screen.getAllByRole('button', { name: /Execute|Prepare/ }).map((b) => b.textContent)).toEqual(['UAT Execute1', 'ITA Execute1', 'ITA Prepare1']);
    fireEvent.click(screen.getByRole('button', { name: /^UAT Execute/ })); // show it
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const layout = { phases: ['UAT', 'ITA'], tasks: ['PAY-1303', 'PAY-1302', 'PAY-1301'], shown: ['PAY-1303', 'PAY-1302', 'PAY-1301'] };
    expect(JSON.parse(localStorage.getItem('tt.matrixLayout.PAY-1100') ?? 'null')).toEqual(layout);
    cleanup();
    renderApp('/anken/PAY-1100/matrix');
    await waitFor(() => expect(asked.at(-1)).toEqual(layout.shown)); // the Matrix asks for this browser's Tasks
    expect(await screen.findByText(/The shown sub-phases have no functions yet/)).toBeTruthy();
    expect(screen.queryByText(/Showing/)).toBeNull(); // no "Showing …" line above the matrix
  });

  it('draws the effort burndown, writes the phase, sub-phase and member filters to the URL and drops them for another anken', async () => {
    const day = (date: string, plan: number, act: number | null) => ({ date, off: false, planned_h: 4, logged_h: 3, plan_remaining_h: plan, actual_remaining_h: act,
      baseline_remaining_h: null });
    let seen: URLSearchParams | undefined;
    server.use(http.get('*/api/v1/effort/burndown', ({ request }) => {
      seen = new URL(request.url).searchParams;
      return HttpResponse.json({
        epic_key: seen.get('anken'), title: 'Payment flow revision',
        ankens: [{ key: 'PAY-1100', label: 'Payment flow revision' }, { key: 'PAY-1300', label: 'e-KYC integration' }],
        phases: ['Prepare', 'Implement_Coding'], phase: seen.get('phase'),
        tasks: seen.get('phase') ? [{ key: 'PAY-1301', label: 'Implement_Coding Screen' }] : [], task: seen.get('task'),
        members: ['binh'], member: seen.get('member'), subtasks: 3, today: '2026-10-07',
        burndown: { estimate_h: 12, start: '2026-10-05', end: '2026-10-08', plan_remaining_h: 4, actual_remaining_h: 6,
          days: [day('2026-10-05', 12, 12), day('2026-10-06', 8, 9), day('2026-10-07', 4, 6), day('2026-10-08', 0, null)] },
      });
    }), http.get('*/api/v1/effort/burndown/day', () => HttpResponse.json({ date: '2026-10-07', today: '2026-10-07', rows: [] })));
    const { router } = renderApp('/effort/burndown?anken=PAY-1100');
    expect(await screen.findByText('Delay')).toBeTruthy();
    expect(screen.getByText('+2.00h')).toBeTruthy();
    expect(screen.getByRole('img', { name: /4\.00h planned and 6\.00h actually remaining of 12\.00h/ })).toBeTruthy();
    expect(screen.queryByRole('combobox', { name: 'Sub-phase' })).toBeNull(); // only once a phase is picked
    fireEvent.click(screen.getByRole('button', { name: 'Implement_Coding' }));
    await waitFor(() => expect(router.state.location.search).toMatchObject({ phase: 'Implement_Coding' }));
    fireEvent.change(await screen.findByRole('combobox', { name: 'Sub-phase' }), { target: { value: 'PAY-1301' } });
    await waitFor(() => expect(seen?.get('task')).toBe('PAY-1301'));
    fireEvent.change(screen.getByRole('combobox', { name: 'Member' }), { target: { value: 'binh' } });
    await waitFor(() => expect(seen?.get('member')).toBe('binh'));
    expect(seen?.get('phase')).toBe('Implement_Coding');
    await pickAnken('PAY-1300'); // the global switcher
    await waitFor(() => expect(seen?.get('anken')).toBe('PAY-1300'));
    expect(seen?.get('phase')).toBeNull(); // another anken has its own phases
    expect(seen?.get('task')).toBeNull();
    expect(seen?.get('member')).toBeNull(); // and its own people
  });

  it('says on the effort burndown which functions were cancelled and the hours they took out of it', async () => {
    const day = (date: string, plan: number, act: number | null) => ({ date, off: false, planned_h: 4, logged_h: 3, plan_remaining_h: plan,
      actual_remaining_h: act, baseline_remaining_h: null, before_cancel_h: plan + 6 });
    server.use(http.get('*/api/v1/effort/burndown', () => HttpResponse.json({
      epic_key: 'PAY-1100', title: 'Payment flow revision', ankens: [{ key: 'PAY-1100', label: 'Payment flow revision' }], phases: [], phase: null,
      tasks: [], task: null, members: [], member: null, subtasks: 3, today: '2026-10-07',
      burndown: { estimate_h: 12, start: '2026-10-05', end: '2026-10-07', plan_remaining_h: 4, actual_remaining_h: 6, baseline_h: null,
        cancelled: { estimate_h: 6, functions: [{ key: 'PAY-1391', task: 'ITA Prepare', function: 'Login', date: '2026-10-06', estimate_h: 6 }] },
        days: [day('2026-10-05', 12, 12), day('2026-10-06', 8, 9), day('2026-10-07', 4, 6)] },
    })), http.get('*/api/v1/effort/burndown/day', () => HttpResponse.json({ date: '2026-10-07', today: '2026-10-07', rows: [] })));
    const { container } = renderApp('/effort/burndown?anken=PAY-1100');
    const table = await screen.findByRole('table', { name: 'Cancelled functions' });
    expect(within(table).getAllByRole('row')[1].textContent).toBe('ITA PrepareLogin10/066.00');
    expect(screen.getByText('1 function, not in the estimate')).toBeTruthy();
    expect(container.querySelector('polyline[data-line="before"]')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Before cancel' }));
    expect(container.querySelector('polyline[data-line="before"]')).toBeNull();
  });

  it('shows or hides each line of the effort burndown, the Baseline plan only when there is one', async () => {
    const day = (date: string, plan: number, act: number | null, base: number | null) => ({ date, off: false, planned_h: 4, logged_h: 3,
      plan_remaining_h: plan, actual_remaining_h: act, baseline_remaining_h: base });
    const view = (baseline: boolean) => ({
      epic_key: 'PAY-1100', title: 'Payment flow revision', ankens: [{ key: 'PAY-1100', label: 'Payment flow revision' }], phases: [], phase: null,
      tasks: [], task: null, members: [], member: null, subtasks: 3, today: '2026-10-07',
      burndown: { estimate_h: 12, start: '2026-10-05', end: '2026-10-08', plan_remaining_h: 4, actual_remaining_h: 6, baseline_h: baseline ? 10 : null,
        days: [day('2026-10-05', 12, 12, baseline ? 10 : null), day('2026-10-06', 8, 9, baseline ? 5 : null), day('2026-10-07', 4, 6, baseline ? 0 : null)] },
    });
    server.use(http.get('*/api/v1/effort/burndown', () => HttpResponse.json(view(true))),
      http.get('*/api/v1/effort/burndown/day', () => HttpResponse.json({ date: '2026-10-07', today: '2026-10-07', rows: [] })));
    const { container, unmount } = renderApp('/effort/burndown?anken=PAY-1100');
    const toggle = (name: string) => screen.getByRole('button', { name });
    await screen.findByRole('button', { name: 'Baseline plan' });
    expect(['Baseline plan', 'Plan', 'Actual'].map((n) => toggle(n).getAttribute('aria-pressed'))).toEqual(['true', 'true', 'true']);
    expect(container.querySelector('polyline[data-line="baseline"]')).toBeTruthy();
    fireEvent.click(toggle('Baseline plan'));
    expect(toggle('Baseline plan').getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelector('polyline[data-line="baseline"]')).toBeNull();
    fireEvent.click(toggle('Plan'));
    expect(container.querySelector('polyline[data-line="plan"]')).toBeNull();
    unmount();
    server.use(http.get('*/api/v1/effort/burndown', () => HttpResponse.json(view(false))));
    renderApp('/effort/burndown?anken=PAY-1100');
    expect(await screen.findByRole('button', { name: 'Plan' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Baseline plan' })).toBeNull();
  });

  it('shows the sub-tasks of the picked day under the burndown, today first, with a Total', async () => {
    const day = (date: string, plan: number, act: number | null) => ({ date, off: false, planned_h: 4, logged_h: 3, plan_remaining_h: plan,
      actual_remaining_h: act, baseline_remaining_h: null });
    const ticket = (key: string, task: string, fn: string, step: string | null, pic: string, over: Record<string, unknown>) => ({
      key, task_key: task === 'ITA Prepare' ? 'PAY-1301' : 'PAY-1302', task, function: fn, step, pic_id: pic, estimate_h: 8, planned_h: 4,
      logged_h: 3, plan_remaining_h: 4, actual_remaining_h: 5, source: 'changelog', ...over,
    });
    const asked: string[] = [];
    server.use(
      http.get('*/api/v1/effort/burndown', () => HttpResponse.json({
        epic_key: 'PAY-1100', title: 'Payment flow revision', ankens: [{ key: 'PAY-1100', label: 'Payment flow revision' }],
        phases: ['ITA'], phase: null, tasks: [], task: null, members: ['an'], member: null, subtasks: 3, today: '2026-10-07',
        burndown: { estimate_h: 20, start: '2026-10-05', end: '2026-10-08', plan_remaining_h: 9, actual_remaining_h: 11,
          days: [day('2026-10-05', 20, 20), day('2026-10-06', 14, 16), day('2026-10-07', 9, 11), day('2026-10-08', 0, null)] },
      })),
      http.get('*/api/v1/effort/burndown/day', ({ request }) => {
        const date = new URL(request.url).searchParams.get('date') ?? '';
        asked.push(date);
        const future = date > '2026-10-07';
        return HttpResponse.json({ date, today: '2026-10-07', rows: [
          ticket('PAY-1311', 'ITA Prepare', 'Login', 'create', 'an', future ? { logged_h: null, actual_remaining_h: null, source: null } : { source: 'jira' }),
          ticket('PAY-1312', 'ITA Prepare', 'Login', 'balr', 'minh', { estimate_h: 4, planned_h: 3, plan_remaining_h: 1,
            ...(future ? { logged_h: null, actual_remaining_h: null, source: null } : { logged_h: 3, actual_remaining_h: 1 }) }),
          ticket('PAY-1321', 'ITA Execute', 'Search', null, 'an', { estimate_h: 8, planned_h: 4, plan_remaining_h: 4,
            ...(future ? { logged_h: null, actual_remaining_h: null, source: null } : { logged_h: 0, actual_remaining_h: 5, source: 'worklogs' }) }),
        ] });
      }),
    );
    const { container, router } = renderApp('/effort/burndown?anken=PAY-1100');
    const table = await screen.findByRole('table', { name: 'Effort by ticket' });
    expect(screen.getByText('Effort by ticket · Wed 10/07')).toBeTruthy();
    expect(asked).toEqual(['2026-10-07']); // today before any click
    const cells = () => within(table).getAllByRole('row').map((r) => [...r.querySelectorAll('th,td')].map((c) => c.textContent));
    await waitFor(() => expect(cells()).toHaveLength(5));
    expect(cells()[0]).toEqual(['Sub-Phase', 'Function', 'Step', 'Ticket', 'PIC', 'Estimate', 'Plan effort', 'Actual effort',
      'Plan Remain effort', 'Actual Remain effort']);
    expect(cells()[1]).toEqual(['ITA Prepare', 'Login', 'Create', 'PAY-1311', 'An (BA)', '8.00', '4.00', '3.00', '4.00', '5.00Jira now']);
    expect(cells()[2]).toEqual(['', '', 'BAL Review', 'PAY-1312', 'Minh (BAL)', '4.00', '3.00', '3.00', '1.00', '1.00Jira history']);
    expect(cells()[3]).toEqual(['ITA Execute', 'Search', '–', 'PAY-1321', 'An (BA)', '8.00', '4.00', '0.00', '4.00', '5.00From worklogs']);
    expect(cells()[4]).toEqual(['Total', '', '', '', '', '20.00', '11.00', '6.00', '9.00', '11.00']); // the chart's point of 10/07
    // a plan and its actual that differ are highlighted, both of them: Plan / Actual effort, then Plan / Actual Remain effort
    const diff = () => within(table).getAllByRole('row').slice(1).map((r) => [...r.querySelectorAll('td')].slice(-4)
      .map((c) => c.getAttribute('data-diff') === 'true'));
    expect(diff()).toEqual([[true, true, true, true], [false, false, false, false], [true, true, true, true], [true, true, true, true]]);
    expect(within(table).getAllByRole('row')[1].querySelectorAll('td')[7].getAttribute('title')).toBe('Actual − Plan: −1.00h');
    expect(container.querySelector('[data-day="2026-10-07"]')?.getAttribute('data-picked')).toBe('true');
    fireEvent.click(container.querySelector('[data-day="2026-10-08"]') as HTMLElement); // a day after today
    await waitFor(() => expect(router.state.location.search).toMatchObject({ day: '2026-10-08' }));
    await waitFor(() => expect(screen.getByText('Effort by ticket · Thu 10/08')).toBeTruthy());
    await waitFor(() => expect(cells()[4]).toEqual(['Total', '', '', '', '', '20.00', '11.00', '–', '9.00', '–']));
    expect(diff().flat()).not.toContain(true); // nothing actual after today
    expect(cells()[1].slice(7)).toEqual(['–', '4.00', '–']);
    expect(container.querySelector('[data-day="2026-10-08"]')?.getAttribute('data-picked')).toBe('true');
    expect(container.querySelector('[data-day="2026-10-07"]')?.getAttribute('data-picked')).toBeNull();
  });

  it('shows API errors instead of a blank screen', async () => {
    server.use(http.get('*/api/v1/my-work', () => HttpResponse.json(
      { code: 'not_found', detail: 'Member zz was not found', errors: [] }, { status: 404, headers: { 'Content-Type': 'application/problem+json' } })));
    renderApp('/my-work?member=zz');
    expect((await screen.findByRole('alert')).textContent).toBe('Member zz was not found');
  });

  it('edits phases and Task templates and saves them', async () => {
    const view = {
      phases: ['UC', 'FUT'],
      daily: [] as string[],
      tasks: [{ match: 'FUT create test case', phase: 'FUT', prefix: 'FUTTC', workflow: true }],
      seen: [
        { key: 'PAY-1110', epic_key: 'PAY-1100', summary: 'FUT create test case', phase: 'FUT', template: 0 },
        { key: 'PAY-1113', epic_key: 'PAY-1100', summary: 'Work Request management', phase: '', template: null },
      ],
    };
    let saved: unknown;
    server.use(
      http.get('*/api/v1/settings/structure', () => HttpResponse.json(view)),
      http.post('*/api/v1/settings/structure/preview', () => HttpResponse.json(view)),
      http.put('*/api/v1/settings/structure', async ({ request }) => { saved = await request.json(); return HttpResponse.json(view); }),
    );
    renderApp('/settings/structure');
    const jira = await screen.findByRole('region', { name: 'Tasks in Jira' });
    expect(within(jira).getByText('No match')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add phase' }));
    fireEvent.change(screen.getByLabelText('Phase 3'), { target: { value: 'ITA' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved).toEqual({ phases: ['UC', 'FUT', 'ITA'], daily: [], tasks: view.tasks.map((t) => ({ ...t, type: '' })) }));
  });

  it('Save stores the settings with its own toast and starts no sync from the screen (the server queues one when needed)', async () => {
    let view = { phases: ['UC', 'FUT'], daily: [] as string[], tasks: [], seen: [] };
    let finishSave = () => {};
    const syncs: unknown[] = [];
    server.use(
      http.get('*/api/v1/settings/structure', () => HttpResponse.json(view)),
      http.post('*/api/v1/settings/structure/preview', () => HttpResponse.json(view)),
      http.put('*/api/v1/settings/structure', async () => {
        await new Promise<void>((r) => { finishSave = r; });
        view = { ...view, phases: ['UC', 'FUT', 'ITA'] }; // the server trims the new phase
        return HttpResponse.json(view);
      }),
      http.post('*/api/v1/sync', async ({ request }) => { syncs.push(await request.json()); return HttpResponse.json({}); }),
    );
    renderApp('/settings/structure');
    fireEvent.click(await screen.findByRole('button', { name: 'Add phase' }));
    fireEvent.change(screen.getByLabelText('Phase 3'), { target: { value: ' ITA ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const busy = await screen.findByRole('button', { name: 'Saving…' });
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    finishSave();
    expect(await screen.findByText('Phases & tasks saved')).toBeTruthy();
    await waitFor(() => expect((screen.getByLabelText('Phase 3') as HTMLInputElement).value).toBe('ITA'));
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
    expect(syncs).toEqual([]);
  });

  it('ticks the phases the Daily Overview shows', async () => {
    const view = {
      phases: ['UC', 'FUT'], daily: [] as string[],
      tasks: [{ match: 'FUT create test case', phase: 'FUT', prefix: 'FUTTC', workflow: true }],
      seen: [],
    };
    const saved: Record<string, unknown>[] = [];
    server.use(
      http.get('*/api/v1/settings/structure', () => HttpResponse.json(view)),
      http.post('*/api/v1/settings/structure/preview', () => HttpResponse.json(view)),
      http.put('*/api/v1/settings/structure', async ({ request }) => { saved.push(await request.json() as Record<string, unknown>); return HttpResponse.json(view); }),
    );
    renderApp('/settings/structure');
    fireEvent.click(await screen.findByLabelText('Show Phase 2 on the Daily Overview'));
    fireEvent.change(screen.getByLabelText('Phase 2'), { target: { value: 'FUT2' } });
    expect((screen.getByLabelText('Show Phase 2 on the Daily Overview') as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved[0]?.daily).toEqual(['FUT2']));
    fireEvent.click(screen.getByRole('button', { name: 'Remove phase 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved[1]?.daily).toEqual([]));
    expect([...(screen.getByLabelText('Task 1 type') as HTMLSelectElement).options].map((o) => o.text)).toContain('Bug');
  });

  it('imports phases and Tasks from a file, highlights the new rows and saves them merged', async () => {
    const view = {
      phases: ['UC', 'FUT'],
      daily: [] as string[],
      tasks: [{ match: 'FUT create test case', phase: 'FUT', prefix: 'FUTTC', workflow: true }],
      seen: [],
    };
    const row = (line: number, phase: string, match: string, prefix: string, type: string, workflow: boolean, errors: string[] = []) =>
      ({ line, phase, task: match, match, prefix, type, workflow, errors });
    let saved: unknown;
    server.use(
      http.get('*/api/v1/settings/structure', () => HttpResponse.json(view)),
      http.post('*/api/v1/settings/structure/preview', () => HttpResponse.json(view)),
      http.post('*/api/v1/settings/structure/import', () => HttpResponse.json([
        row(2, 'fut', 'fut  CREATE test case', 'FTC', '', true),
        row(3, 'ITA', '[*][*] ITA Prepare', 'ITAP', '', true),
        row(4, 'UC', '[*][*] Q&A', 'QA', 'qna', false),
        row(5, 'UC', '[*][*] Bugs', '', '', true, ['Task name is required']),
      ])),
      http.put('*/api/v1/settings/structure', async ({ request }) => { saved = await request.json(); return HttpResponse.json(view); }),
    );
    renderApp('/settings/structure');
    const input = await screen.findByLabelText('Phases and tasks file');
    expect([...(screen.getByLabelText('Task 1 type') as HTMLSelectElement).options].map((o) => o.text)).toEqual(['Task', 'QnA', 'Bug', 'WorkRequest']);
    fireEvent.change(input, { target: { files: [new File(['x'], 'phases.csv', { type: 'text/csv' })] } });
    expect(await screen.findByText(/phases\.csv: 2 added · 1 updated · skipped line 5/)).toBeTruthy();
    expect((screen.getByLabelText('Phase 3') as HTMLInputElement).value).toBe('ITA');
    expect(screen.getByLabelText('Phase 3').closest('[data-imported]')).toBeTruthy();
    expect(screen.getByLabelText('Phase 1').closest('[data-imported]')).toBeNull();
    expect(screen.getByLabelText('Task 1 name').closest('[data-imported]')).toBeNull(); // updated, not new
    expect(screen.getByLabelText('Task 2 name').closest('[data-imported]')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved).toEqual({
      phases: ['UC', 'FUT', 'ITA'],
      daily: [],
      tasks: [
        { match: 'FUT create test case', phase: 'FUT', prefix: 'FTC', workflow: true, type: '' },
        { match: '[*][*] ITA Prepare', phase: 'ITA', prefix: 'ITAP', workflow: true, type: '' },
        { match: '[*][*] Q&A', phase: 'UC', prefix: 'QA', workflow: false, type: 'qna' },
      ],
    }));
    await waitFor(() => expect(document.querySelector('[data-imported]')).toBeNull());
  });

  describe('per-anken settings', () => {
    const structure = {
      phases: ['UC', 'FUT'],
      daily: [] as string[],
      tasks: [{ match: 'FUT create test case', phase: 'FUT', prefix: 'FUTTC', workflow: true }],
      seen: [],
    };

    it('name rules have a Phase (Task) pattern and a Sub-task pattern, saved together', async () => {
      let saved: Record<string, unknown> | null = null;
      const rules = { rule: '[{anken_prefix}][{os_task}][{sub_phase_prefix}]_{function}_{step?}', aliases: {}, matched: 0, total: 0,
        task_rule: '[{anken_prefix}][{os_task}] {sub_phase}' };
      server.use(
        http.get('*/api/v1/settings/name-rules', () => HttpResponse.json(rules)),
        http.post('*/api/v1/settings/name-rules/preview', () => HttpResponse.json({ error: null, tokens: [], values: {}, step: null,
          sample_matches: false, matched: 0, total: 0 })),
        http.post('*/api/v1/settings/name-rules/task-preview', async ({ request }) => {
          const b = await request.json() as { sample: string };
          const ok = b.sample.startsWith('[BookUI]');
          return HttpResponse.json({ error: null, tokens: ['anken_prefix', 'os_task', 'sub_phase'],
            values: ok ? { anken_prefix: 'BookUI', os_task: 'LocalTask', sub_phase: 'ITA Prepare' } : {}, sample_matches: ok, matched: 7, total: 9 });
        }),
        http.put('*/api/v1/settings/name-rules', async ({ request }) => { saved = await request.json() as typeof saved; return HttpResponse.json(rules); }),
      );
      renderApp('/settings/name-rules');
      expect(await screen.findByRole('region', { name: 'Phase' })).toBeTruthy();
      expect(screen.getByRole('region', { name: 'Sub-task' })).toBeTruthy();
      expect((screen.getByLabelText('Sub-task pattern') as HTMLInputElement).value).toBe(rules.rule);
      const phase = screen.getByRole('region', { name: 'Phase' });
      expect(await within(phase).findByText('ITA Prepare')).toBeTruthy();
      expect(within(phase).getByText('7 / 9 synced Tasks match this pattern')).toBeTruthy();
      fireEvent.change(screen.getByLabelText('Test with a Task Summary'), { target: { value: 'ITA Prepare' } });
      expect(await within(phase).findByText('This Summary does not match the Task pattern.')).toBeTruthy();
      fireEvent.change(screen.getByLabelText('Task pattern'), { target: { value: '' } });
      fireEvent.click(screen.getByRole('button', { name: 'Reset Task pattern' }));
      fireEvent.click(within(screen.getByRole('region', { name: 'Phase' })).getByRole('button', { name: '{os_task}' }));
      expect((screen.getByLabelText('Task pattern') as HTMLInputElement).value).toBe('[{anken_prefix}][{os_task}] {sub_phase}{os_task}');
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(saved).toMatchObject({ rule: rules.rule, task_rule: '[{anken_prefix}][{os_task}] {sub_phase}{os_task}' }));
    });

    it('name rules say when a pattern cannot be checked', async () => {
      server.use(
        http.get('*/api/v1/settings/name-rules', () => HttpResponse.json({ rule: '[{function}] {step}', aliases: {}, matched: 0, total: 0,
          task_rule: '[{anken_prefix}] {sub_phase}' })),
        http.post('*/api/v1/settings/name-rules/preview', () => HttpResponse.json({ error: null, tokens: [], values: {}, step: null,
          sample_matches: false, matched: 0, total: 0 })),
        http.post('*/api/v1/settings/name-rules/task-preview', () => HttpResponse.json({ code: 'not_found', detail: 'Not found' }, { status: 404 })),
      );
      renderApp('/settings/name-rules');
      const phase = await screen.findByRole('region', { name: 'Phase' });
      expect(await within(phase).findByText(/Could not check the Task pattern/)).toBeTruthy();
    });

    it('structure tab edits the selected anken', async () => {
      const puts: (string | null)[] = [];
      server.use(
        http.get('*/api/v1/settings/structure', () => HttpResponse.json(structure)),
        http.post('*/api/v1/settings/structure/preview', () => HttpResponse.json(structure)),
        http.put('*/api/v1/settings/structure', ({ request }) => { puts.push(new URL(request.url).searchParams.get('anken')); return HttpResponse.json(structure); }),
      );
      renderApp('/settings/structure?for=PAY-1100');
      expect(await screen.findByText('These rules apply to PAY-1100 only.')).toBeTruthy();
      fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
      await waitFor(() => expect(puts).toEqual(['PAY-1100']));
    });

    it('default is selected without a switcher anken', async () => {
      const gets: (string | null)[] = [];
      server.use(
        http.get('*/api/v1/settings/structure', ({ request }) => { gets.push(new URL(request.url).searchParams.get('anken')); return HttpResponse.json(structure); }),
        http.post('*/api/v1/settings/structure/preview', () => HttpResponse.json(structure)),
      );
      renderApp('/settings/structure');
      expect(await screen.findByText('New anken start with these rules. Existing anken keep their own.')).toBeTruthy();
      await screen.findByRole('button', { name: 'Save' });
      expect(gets).toEqual([null]);
      expect(screen.queryByRole('button', { name: 'Copy from…' })).toBeNull();
    });

    it('Alerts tab saves the thresholds; the effort deviation is gone', async () => {
      const alerts = { soon_days: 2, effort_warn_pct: 80, held_days: 3, review_rounds: 3, capacity_pct: 100 };
      const puts: unknown[] = [];
      server.use(
        http.get('*/api/v1/settings/alerts', () => HttpResponse.json(alerts)),
        http.put('*/api/v1/settings/alerts', async ({ request }) => { const b = await request.json(); puts.push(b); return HttpResponse.json(b); }),
      );
      renderApp('/settings/alerts');
      const field = (await screen.findByLabelText('Due soon (working days)')) as HTMLInputElement;
      expect(screen.queryByLabelText('Effort deviation (hours)')).toBeNull();
      fireEvent.change(field, { target: { value: '3' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(puts).toEqual([{ ...alerts, soon_days: 3 }]));
    });

    it('picking the default leaves the global switcher alone', async () => {
      localStorage.setItem('tt.anken', 'PAY-1100');
      server.use(
        http.get('*/api/v1/settings/structure', () => HttpResponse.json(structure)),
        http.post('*/api/v1/settings/structure/preview', () => HttpResponse.json(structure)),
      );
      const { router } = renderApp('/settings/structure');
      expect(await screen.findByText('These rules apply to PAY-1100 only.')).toBeTruthy();
      const picker = screen.getByLabelText('Settings for') as HTMLSelectElement;
      fireEvent.change(picker, { target: { value: '' } });
      expect(await screen.findByText('New anken start with these rules. Existing anken keep their own.')).toBeTruthy();
      expect(router.state.location.search).toMatchObject({ for: 'default' });
      expect(router.state.location.search).not.toHaveProperty('anken');
      expect(localStorage.getItem('tt.anken')).toBe('PAY-1100');
    });

    it('waits for the tracked anken before loading any settings', async () => {
      const gets: (string | null)[] = [];
      server.use(
        http.get('*/api/v1/settings/jira', async () => { await new Promise((r) => setTimeout(r, 150)); return HttpResponse.json(fixtures.jira); }),
        http.get('*/api/v1/settings/structure', ({ request }) => { gets.push(new URL(request.url).searchParams.get('anken')); return HttpResponse.json(structure); }),
        http.post('*/api/v1/settings/structure/preview', () => HttpResponse.json(structure)),
      );
      renderApp('/settings/structure?for=PAY-1100');
      await new Promise((r) => setTimeout(r, 60));
      expect(gets).toEqual([]);
      expect(screen.queryByText('New anken start with these rules. Existing anken keep their own.')).toBeNull();
      expect(await screen.findByText('These rules apply to PAY-1100 only.')).toBeTruthy();
      expect(gets).toEqual(['PAY-1100']);
    });

    it('keeps the picked anken across Settings tabs', async () => {
      const gets: (string | null)[] = [];
      server.use(
        http.get('*/api/v1/settings/structure', () => HttpResponse.json(structure)),
        http.post('*/api/v1/settings/structure/preview', () => HttpResponse.json(structure)),
        http.get('*/api/v1/settings/name-rules', ({ request }) => { gets.push(new URL(request.url).searchParams.get('anken')); return HttpResponse.json({ rule: '[{sub_phase_prefix}] {function} – {step}', aliases: {} }); }),
      );
      renderApp('/settings/structure');
      await screen.findByText('New anken start with these rules. Existing anken keep their own.');
      fireEvent.change(screen.getByLabelText('Settings for'), { target: { value: 'PAY-1100' } });
      expect(await screen.findByText('These rules apply to PAY-1100 only.')).toBeTruthy();
      fireEvent.click(screen.getByRole('tab', { name: 'Name rules' }));
      await waitFor(() => expect(gets).toEqual(['PAY-1100']));
    });

    it('says when ?for= names an untracked anken', async () => {
      server.use(
        http.get('*/api/v1/settings/structure', () => HttpResponse.json(structure)),
        http.post('*/api/v1/settings/structure/preview', () => HttpResponse.json(structure)),
      );
      renderApp('/settings/structure?for=NOPE-1');
      expect(await screen.findByText('NOPE-1 is not tracked; showing the default.')).toBeTruthy();
    });

    it('copying the template is toasted by its label', async () => {
      const nameRules = { rule: '[{sub_phase_prefix}] {function} – {step}', aliases: {} };
      server.use(
        http.get('*/api/v1/settings/structure', () => HttpResponse.json(structure)),
        http.post('*/api/v1/settings/structure/preview', () => HttpResponse.json(structure)),
        http.post('*/api/v1/settings/anken/:epic/copy', () => HttpResponse.json({ structure, name_rules: nameRules })),
      );
      renderApp('/settings/structure?for=PAY-1100');
      fireEvent.click(await screen.findByRole('button', { name: 'Copy from…' }));
      fireEvent.change(screen.getByLabelText('Copy from'), { target: { value: 'default' } });
      fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
      expect(await screen.findByText('Copied settings from Default for new anken')).toBeTruthy();
    });

    it('copy from another anken', async () => {
      let body: unknown;
      let path = '';
      const nameRules = { rule: '[{sub_phase_prefix}] {function} – {step}', aliases: {} };
      server.use(
        http.get('*/api/v1/settings/structure', () => HttpResponse.json(structure)),
        http.post('*/api/v1/settings/structure/preview', () => HttpResponse.json(structure)),
        http.post('*/api/v1/settings/anken/:epic/copy', async ({ request }) => {
          path = new URL(request.url).pathname; body = await request.json();
          return HttpResponse.json({ structure, name_rules: nameRules });
        }),
      );
      renderApp('/settings/structure?for=PAY-1100');
      fireEvent.click(await screen.findByRole('button', { name: 'Copy from…' }));
      fireEvent.change(screen.getByLabelText('Copy from'), { target: { value: 'PAY-1300' } });
      fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
      expect(await screen.findByText('Copied settings from PAY-1300')).toBeTruthy();
      expect(path).toBe('/api/v1/settings/anken/PAY-1100/copy');
      expect(body).toEqual({ from: 'PAY-1300' });
    });
  });

  it('maps tracker fields to Jira fields picked from the site\'s field list', async () => {
    const f = (key: string, label: string, expects: string, types: string[], field_id: string, mappable = true) =>
      ({ key, label, used_for: `${label} use`, expects, types, field_id, mappable });
    const view = {
      fields: [
        f('planned_start', 'Planned Start', 'Date', ['date', 'datetime'], 'customfield_10020'),
        f('planned_end', 'Planned End', 'Date', ['date', 'datetime'], 'customfield_10016'),
        f('effort', 'Planned effort', 'Hours', ['number'], 'timeoriginalestimate'),
        f('remaining', 'Remaining estimate', 'Hours', ['number'], 'timeestimate'),
        f('summary', 'Summary', 'Text', [], 'summary', false),
      ],
      catalog: [
        { id: 'customfield_10015', name: 'Start date', type: 'date' }, { id: 'customfield_10016', name: 'Planned End', type: 'date' },
        { id: 'customfield_10020', name: 'Planned Start', type: 'date' }, { id: 'summary', name: 'Summary', type: 'string' },
        { id: 'timeestimate', name: 'Remaining Estimate', type: 'number' }, { id: 'timeoriginalestimate', name: 'Original estimate', type: 'number' },
      ],
    };
    let saved: unknown;
    server.use(
      http.get('*/api/v1/settings/field-mapping', () => HttpResponse.json(view)),
      http.put('*/api/v1/settings/field-mapping', async ({ request }) => { saved = await request.json(); return HttpResponse.json(view); }),
    );
    renderApp('/settings/field-mapping');
    const start = await screen.findByLabelText('Planned Start Jira field') as HTMLSelectElement;
    expect(start.value).toBe('customfield_10020');
    const groups = [...start.querySelectorAll('optgroup')].map((g) => [g.label, g.querySelectorAll('option').length]);
    expect(groups).toEqual([['Date fields', 3], ['Other fields', 3]]);
    expect(screen.getByText('Jira system fields · always read')).toBeTruthy();
    expect(screen.queryByLabelText('Summary Jira field')).toBeNull();
    fireEvent.change(start, { target: { value: 'customfield_10015' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved).toEqual({
      planned_start: 'customfield_10015', planned_end: 'customfield_10016', effort: 'timeoriginalestimate', remaining: 'timeestimate',
    }));
  });

  it('sets the anken prefix of a tracked epic on Settings › Jira', async () => {
    let body: unknown;
    server.use(http.put('*/api/v1/settings/epics/:key/anken-prefix', async ({ request, params }) => {
      body = { key: params.key, ...(await request.json() as object) };
      return HttpResponse.json(fixtures.jira);
    }));
    renderApp('/settings/jira');
    const box = await screen.findByRole('textbox', { name: 'Anken prefix of PAY-1100' });
    fireEvent.change(box, { target: { value: ' BookUI ' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(body).toEqual({ key: 'PAY-1100', anken_prefix: 'BookUI' }));
  });

  it('turns a tracked epic off on Settings › Jira and offers it nowhere else in Settings', async () => {
    const off = { ...fixtures.jira, epics: fixtures.jira.epics.map((e) => (e.key === 'PAY-1100' ? { ...e, on: false } : e)) };
    let now: typeof fixtures.jira = fixtures.jira;
    let sent: unknown;
    server.use(
      http.get('*/api/v1/settings/jira', () => HttpResponse.json(now)),
      http.put('*/api/v1/settings/epics/:key/on', async ({ request, params }) => {
        sent = { key: params.key, ...(await request.json() as object) };
        now = off;
        return HttpResponse.json(now);
      }),
    );
    renderApp('/settings/jira');
    const track = await screen.findByRole('switch', { name: 'Track PAY-1100' });
    expect(track.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(track);
    await waitFor(() => expect(sent).toEqual({ key: 'PAY-1100', on: false }));
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Track PAY-1100' }).getAttribute('aria-checked')).toBe('false'));
    expect(await screen.findByText('PAY-1100 turned off')).toBeTruthy();
    cleanup();
    renderApp('/settings/structure');
    const target = await screen.findByLabelText<HTMLSelectElement>('Settings for');
    expect([...target.options].map((o) => o.value)).not.toContain('PAY-1100');
  });

  it('runs a full Jira sync from Settings › Jira, one sync at a time', async () => {
    let body: unknown;
    let finish = () => {};
    server.use(http.post('*/api/v1/sync', async ({ request }) => {
      body = await request.json();
      await new Promise<void>((r) => { finish = r; });
      return HttpResponse.json(fixtures.meta.sync);
    }));
    renderApp('/settings/jira');
    fireEvent.click(await screen.findByRole('button', { name: 'Full sync' }));
    await waitFor(() => expect(body).toEqual({ full: true }));
    expect((screen.getByRole('button', { name: 'Syncing…' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Sync Jira' }) as HTMLButtonElement).disabled).toBe(true);
    finish();
    expect(await screen.findByText('Full sync finished')).toBeTruthy();
    expect((await screen.findByRole('button', { name: 'Full sync' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('titles an admin screen with the page title', async () => {
    renderApp('/settings/jira');
    expect((await screen.findByRole('heading', { level: 1 })).className).toContain('page-title');
  });

  it('does not repeat the tab name as a visible title: the h1 is for screen readers only', async () => {
    for (const [url, name, line] of [
      ['/my-work?member=binh', 'My Work', null],
      ['/anken/PAY-1100/matrix', 'Function Matrix', 'PAY-1100 · Payment flow revision'],
      ['/effort/timesheet', 'Effort', 'Worklogs synced from Jira · all projects'],
    ] as const) {
      renderApp(url);
      const h1 = await screen.findByRole('heading', { level: 1, name });
      expect(h1.className).toContain('sr-only');
      if (line) expect(screen.queryByText(line, { exact: false })).toBeNull();
      cleanup();
    }
  });

  it('runs an incremental Jira sync from the top bar', async () => {
    let body: unknown;
    server.use(http.post('*/api/v1/sync', async ({ request }) => { body = await request.json(); return HttpResponse.json(fixtures.meta.sync); }));
    renderApp('/my-work?member=binh');
    fireEvent.click(await screen.findByRole('button', { name: 'Sync Jira' }));
    await waitFor(() => expect(body).toEqual({ full: false }));
    expect(await screen.findByText('Synced with Jira')).toBeTruthy();
  });

  it('names the related steps by the viewer\'s role and hides them for a PIM', async () => {
    renderApp('/my-work?member=binh');
    expect(await screen.findByText('BAL Review, JM Review and Fix comments with the BAL, of functions you are BA of')).toBeTruthy();
    cleanup();
    server.use(http.get('*/api/v1/my-work', () => HttpResponse.json({ ...fixtures.myWork, related: [], related_scope: 'none' })));
    renderApp('/my-work?member=binh');
    await screen.findByRole('region', { name: 'Your backlog' });
    expect(screen.queryByRole('region', { name: 'Related tasks' })).toBeNull();
  });

  it('timesheet shows actual / plan per day, tints only what needs a look, and filters the members', async () => {
    const cell = (date: string, state: string, logged_h: number, target_h: number, planned_h = 0) => ({
      date, state, logged_h, target_h, planned_h, off_reason: null,
    });
    server.use(
      http.get('*/api/v1/effort/timesheet', () => HttpResponse.json({
        start: '2026-10-05', end: '2026-10-07',
        days: ['2026-10-05', '2026-10-06', '2026-10-07'].map((date) => ({ date, is_today: date === '2026-10-07', extra_note: null })),
        rows: [
          {
            member_id: 'binh', logged_h: 5, target_h: 16, over_days: 0, under_days: 1,
            cells: [cell('2026-10-05', 'under', 5, 8, 4.5), cell('2026-10-06', 'off', 0, 0), cell('2026-10-07', 'future', 0, 0, 3)],
          },
          {
            member_id: 'an', logged_h: 21, target_h: 16, over_days: 1, under_days: 0,
            cells: [cell('2026-10-05', 'over', 13, 8, 6.2), cell('2026-10-06', 'ok', 8, 8), cell('2026-10-07', 'empty', 0, 0)],
          },
        ],
      })),
    );
    const { router } = renderApp('/effort/timesheet?from=2026-10-05');
    const under = await screen.findByRole('button', { name: /· Under working hours$/ });
    expect(under.getAttribute('aria-label')).toBe('5.00h · plan 4.50h · Under working hours'); // hours and plan stay in the name
    expect(under.textContent).toBe('5.00/ 4.50'); // the unit is implied: no 'h'
    expect(under.getAttribute('title')).toContain('target 8.00h');
    expect(screen.getByRole('button', { name: 'plan 3.00h' }).className).toContain('today'); // nothing logged yet today
    expect(screen.getByText('1d under')).toBeTruthy();
    expect(screen.getByText('1d over')).toBeTruthy();
    // the week total: actual / plan, and the working hours to date
    expect(screen.getAllByText('working hours 16.00 to date').map((e) => e.parentElement?.textContent))
      .toEqual(['5.00/ 7.50working hours 16.00 to date', '21.00/ 6.20working hours 16.00 to date']);
    fireEvent.focus(screen.getByRole('button', { name: 'How to read the timesheet' }));
    const tip = within(screen.getByRole('tooltip'));
    for (const l of ['On working hours', 'Under working hours', 'Over working hours (beyond the tolerance): burnout risk', 'Day off']) expect(tip.getByText(l)).toBeTruthy();

    const show = within(screen.getByRole('group', { name: 'Show' }));
    expect(show.queryByRole('button', { name: /No allocation/ })).toBeNull();
    expect(show.getByRole('button', { name: /^All/ }).getAttribute('aria-pressed')).toBe('true');
    expect(show.getByRole('button', { name: /^Over working hours/ }).textContent).toBe('Over working hours1');
    fireEvent.click(show.getByRole('button', { name: /^Over working hours/ }));
    await waitFor(() => expect(router.state.location.search).toMatchObject({ show: 'over' }));
    expect(screen.queryByRole('button', { name: /· Under working hours$/ })).toBeNull();
    expect(screen.getByRole('button', { name: /· Over working hours$/ })).toBeTruthy();
    // only the over day shows: An's day on working hours and empty today stay blank
    expect(screen.queryByRole('button', { name: /· On working hours$/ })).toBeNull();
    expect(screen.queryByText('8.00')).toBeNull();

    // Plan hours off: the days and the week total keep the actual only
    fireEvent.click(show.getByRole('button', { name: /^All/ }));
    const planBtn = screen.getByRole('button', { name: 'Plan hours' });
    expect(planBtn.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(planBtn);
    await waitFor(() => expect(router.state.location.search).toMatchObject({ plan: 'hide' }));
    expect(screen.getByRole('button', { name: '5.00h · Under working hours' }).textContent).toBe('5.00');
    expect(screen.getAllByText('working hours 16.00 to date').map((e) => e.parentElement?.textContent))
      .toEqual(['5.00working hours 16.00 to date', '21.00working hours 16.00 to date']);
  });

  it('timesheet opens the plan of a future day', async () => {
    server.use(
      http.get('*/api/v1/effort/timesheet', () => HttpResponse.json({
        start: '2026-10-05', end: '2026-10-09',
        days: ['2026-10-08', '2026-10-09'].map((date) => ({ date, is_today: false, extra_note: null })),
        rows: [{
          member_id: 'binh', logged_h: 0, target_h: 0, over_days: 0, under_days: 0,
          cells: [
            { date: '2026-10-08', state: 'future', logged_h: 0, target_h: 0, planned_h: 3, off_reason: null },
            { date: '2026-10-09', state: 'future', logged_h: 0, target_h: 0, planned_h: 0, off_reason: null },
          ],
        }],
      })),
      http.get('*/api/v1/effort/timesheet/binh/2026-10-08', () => HttpResponse.json({
        member_id: 'binh', date: '2026-10-08', logged_h: 0, planned_h: 3,
        entries: [{ key: 'PAY-1211', summary: 'Create', function_id: 'F-01', step: 'create', logged_h: 0, planned_h: 3, notes: [] }],
      })),
    );
    renderApp('/effort/timesheet?from=2026-10-05');
    const planned = await screen.findByRole('button', { name: 'plan 3.00h' });
    fireEvent.click(planned);
    const pop = await screen.findByRole('dialog', { name: 'Worklogs' });
    await within(pop).findByText('PAY-1211');
    expect(pop.textContent).toContain('plan 3.00h');
    expect(pop.textContent).not.toContain('No worklogs on this working day');
  });

  it('capacity shows no allocation', async () => {
    server.use(
      http.get('*/api/v1/planning', () => HttpResponse.json({
        start: '2026-10-05', end: '2026-10-11', projects: ['PAY'], rows: [],
        days: [{ date: '2026-10-05', is_today: false, extra_note: null }],
        capacity: [{
          member_id: 'binh',
          weeks: [{ week_start: '2026-10-05', planned_h: 12, available_h: 0, pct: null, level: 'no_allocation' }],
        }],
      })),
    );
    renderApp('/planning?start=2026-10-05&weeks=1');
    const cap = await screen.findByRole('region', { name: 'Capacity by week' });
    await within(cap).findByText('No allocation');
    expect(cap.textContent).not.toContain('%');
  });

  it('retains Gantt rows while paging within an anken and removes them on a scope change', async () => {
    let release = () => {};
    const paused = new Promise<void>((resolve) => { release = resolve; });
    const requests: string[] = [];
    server.use(http.get('*/api/v1/planning', async ({ request }) => {
      const params = new URL(request.url).searchParams;
      const start = params.get('start');
      requests.push(params.get('anken') + '/' + start);
      if (start !== '2026-10-05') await paused;
      return HttpResponse.json({ start, end: '2026-10-11', projects: ['PAY'], days: [], capacity: [],
        rows: [{ member_id: 'binh', days: [], items: [] }] });
    }));
    try {
      renderApp('/planning?anken=PAY-1100&start=2026-10-05&weeks=1');
      await screen.findByLabelText('Bình plan');
      fireEvent.click(screen.getByRole('button', { name: 'Next' }));
      await waitFor(() => expect(requests).toContain('PAY-1100/2026-10-12'));
      expect(screen.getByLabelText('Bình plan')).toBeTruthy();
      await pickAnken('PAY-1300');
      await waitFor(() => expect(requests).toContain('PAY-1300/2026-10-12'));
      expect(screen.queryByLabelText('Bình plan')).toBeNull();
    } finally { release(); }
  });

  it('keeps Gantt range controls available after a failed request', async () => {
    server.use(http.get('*/api/v1/planning', () => HttpResponse.json({ detail: 'Range unavailable' }, { status: 422 })));
    renderApp('/planning?start=2026-10-05&weeks=1');
    await screen.findByText('Range unavailable');
    expect(screen.getByRole('button', { name: 'Today' })).toBeTruthy();
  });

  it('opens the Gantt review automatically on preview errors', async () => {
    const key = 'tt.planning.pending:PAY-1100';
    sessionStorage.setItem(key, JSON.stringify([{ key: 'PAY-1211', start: '2026-10-07', member_id: 'binh' }]));
    server.use(
      http.get('*/api/v1/planning', () => HttpResponse.json({
        start: '2026-10-05', end: '2026-10-11', projects: ['PAY'], days: [], rows: [], capacity: [],
      })),
      http.post('*/api/v1/planning/preview', () => HttpResponse.json({ detail: 'Plan unavailable' }, { status: 422 })),
    );
    try {
      renderApp('/planning?anken=PAY-1100');
      await screen.findByText('Plan unavailable');
      expect(screen.getByRole('button', { name: 'Review' }).getAttribute('aria-expanded')).toBe('true');
      expect(screen.getByRole('button', { name: 'Push to Jira' })).toHaveProperty('disabled', true);
    } finally { sessionStorage.removeItem(key); }
  });

  it('keeps Gantt warnings visible while Review is folded and allows individual revert', async () => {
    const key = 'tt.planning.pending:PAY-1100';
    const move = { key: 'PAY-1211', start: '2026-10-07', member_id: 'binh' };
    sessionStorage.setItem(key, JSON.stringify([move]));
    server.use(
      http.get('*/api/v1/planning', () => HttpResponse.json({
        start: '2026-10-05', end: '2026-10-11', projects: ['PAY', 'CRM'], days: [], rows: [], capacity: [],
      })),
      http.post('*/api/v1/planning/preview', () => HttpResponse.json({
        changes: [{ key: move.key, from_start: '2026-10-05', from_end: '2026-10-05', to_start: move.start, to_end: move.start,
          from_member: 'binh', to_member: 'binh', day_off: [{ date: move.start, reason: 'Leave' }] }], unavailable: [], capacity: [],
      })),
    );
    try {
      renderApp('/planning?anken=PAY-1100');
      const pending = within(await screen.findByRole('region', { name: 'Changes pending push to Jira' }));
      expect(pending.getByText('1 change not in Jira')).toBeTruthy();
      await pending.findByText('1 day-off warning');
      expect(pending.queryByText(move.key)).toBeNull();
      fireEvent.click(pending.getByRole('button', { name: 'Review' }));
      expect(pending.getByText(move.key)).toBeTruthy();
      fireEvent.click(pending.getByRole('button', { name: 'Revert PAY-1211' }));
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Review' })).toBeNull());
    } finally { sessionStorage.removeItem(key); }
  });

  it('tracks a Gantt push across switches and clears only unchanged submitted moves', async () => {
    const storage = 'tt.planning.pending:PAY-1100';
    const other = 'tt.planning.pending:PAY-1300';
    const move = { key: 'PAY-1211', start: '2026-10-07', member_id: 'binh' };
    const second = { ...move, key: 'PAY-1212' };
    const changed = { ...second, start: '2026-10-08' };
    const foreign = { ...move, key: 'PAY-1342' };
    sessionStorage.setItem(storage, JSON.stringify([move, second]));
    sessionStorage.setItem(other, JSON.stringify([foreign]));
    let release = () => {};
    const paused = new Promise<void>((resolve) => { release = resolve; });
    let pushed = false;
    server.use(
      http.get('*/api/v1/planning', () => HttpResponse.json({
        start: '2026-10-05', end: '2026-10-11', projects: ['PAY'], days: [], rows: [], capacity: [],
      })),
      http.post('*/api/v1/planning/preview', async ({ request }) => {
        const { changes } = await request.json() as { changes: typeof move[] };
        return HttpResponse.json({ changes: changes.map((c) => ({ ...c, day_off: [] })), unavailable: [], capacity: [] });
      }),
      http.post('*/api/v1/planning/push', async () => {
        pushed = true;
        await paused;
        return HttpResponse.json({ keys: [move.key, second.key] });
      }),
    );
    try {
      renderApp('/planning?anken=PAY-1100');
      const push = () => screen.getByRole('button', { name: 'Push to Jira' });
      await waitFor(() => expect(push()).toHaveProperty('disabled', false));
      fireEvent.click(push());
      await waitFor(() => expect(pushed).toBe(true));
      await pickAnken('PAY-1300');
      await screen.findByText('1 change not in Jira');
      await waitFor(() => expect(push()).toHaveProperty('disabled', false));
      await pickAnken('PAY-1100');
      await screen.findByText('2 changes not in Jira');
      expect(screen.getByRole('button', { name: 'Discard all' })).toHaveProperty('disabled', true);
      expect(push()).toHaveProperty('disabled', true);
      await pickAnken('PAY-1300');
      await screen.findByText('1 change not in Jira');
      sessionStorage.setItem(storage, JSON.stringify([move, changed]));
      release();
      await screen.findByText(/Written to Jira/);
      expect(JSON.parse(sessionStorage.getItem(storage) ?? 'null')).toEqual([changed]);
      expect(JSON.parse(sessionStorage.getItem(other) ?? 'null')).toEqual([foreign]);
    } finally {
      release();
      sessionStorage.removeItem(storage);
      sessionStorage.removeItem(other);
    }
  });

  it('isolates pending Gantt moves by scope and waits for the exact preview', async () => {
    const key = 'tt.planning.pending:PAY-1100';
    const move = { key: 'PAY-1211', start: '2026-10-07', member_id: 'binh' };
    sessionStorage.setItem(key, JSON.stringify([move, { ...move, key: 'PAY-9' }]));
    const sent: string[] = [];
    let release = () => {};
    const paused = new Promise<void>((resolve) => { release = resolve; });
    const view = { start: '2026-10-05', end: '2026-10-11', projects: ['PAY'], days: [], rows: [], capacity: [] };
    server.use(
      http.get('*/api/v1/planning', () => HttpResponse.json(view)),
      http.post('*/api/v1/planning/preview', async ({ request }) => {
        const { changes } = await request.json() as { changes: unknown[] };
        if (changes.length === 1) await paused;
        return HttpResponse.json({ changes: [{ ...move, from_start: '2026-10-05', from_end: '2026-10-05', to_start: move.start,
          to_end: move.start, from_member: 'binh', to_member: 'binh', day_off: [] }], unavailable: changes.length === 1 ? [] : [{ key: 'PAY-9', reason: 'Unknown member Lan' }], capacity: [] });
      }),
      http.post('*/api/v1/planning/push', ({ request }) => { sent.push(request.url); return HttpResponse.json({ keys: [move.key] }); }),
    );
    try {
      renderApp('/planning?anken=PAY-1100');
      await screen.findByText('PAY-1211');
      expect(screen.getByText('1 unavailable')).toBeTruthy();
      expect(screen.getByText('Unknown member Lan')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Review' }).getAttribute('aria-expanded')).toBe('true');
      await pickAnken('PAY-1300');
      await waitFor(() => expect(screen.queryByText('PAY-1211')).toBeNull());
      await pickAnken('');
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Push to Jira' })).toBeNull());
      await pickAnken('PAY-1100');
      const revert = await screen.findByRole('button', { name: 'Revert PAY-9' });
      const push = screen.getByRole('button', { name: 'Push to Jira' });
      expect(push).toHaveProperty('disabled', true);
      fireEvent.click(revert);
      expect(screen.getByText('PAY-1211')).toBeTruthy();
      expect(push).toHaveProperty('disabled', true);
      release();
      await waitFor(() => expect(push).toHaveProperty('disabled', false));
      fireEvent.click(push);
      await waitFor(() => expect(sent[0]).toContain('anken=PAY-1100'));
    } finally { release(); sessionStorage.removeItem(key); }
  });

  it('separates Gantt blocks of same-name functions under different Tasks', async () => {
    const items = ['PAY-1102', 'PAY-1103'].map((task_key, i) => ({ color_step: 'create', card: {
      ...fixtures.matrix.functions[2].cells[0], task_key, key: 'PAY-' + (1211 + i), planned_start: '2026-10-05', planned_end: '2026-10-05',
    } }));
    server.use(http.get('*/api/v1/me', () => HttpResponse.json({ ...fixtures.me, admin: false, role: 'PIM' })),
      http.get('*/api/v1/planning', () => HttpResponse.json({
      start: '2026-10-05', end: '2026-10-11', projects: ['PAY'], capacity: [],
      days: [{ date: '2026-10-05' }], rows: [{ member_id: 'binh', items, days: [{ date: '2026-10-05' }] }],
    })));
    renderApp('/planning?anken=PAY-1100&hide=PAY');
    const gantt = within(await screen.findByRole('region', { name: 'Gantt by member' }));
    expect(gantt.getByRole('group', { name: 'Weeks shown' })).toBeTruthy();
    expect(gantt.getByLabelText('Start date')).toBeTruthy();
    expect(gantt.queryByRole('button', { name: 'PAY' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Changes pending push to Jira' })).toBeNull();
    expect(gantt.queryByText('Actual past plan')).toBeNull();
    fireEvent.focus(gantt.getByRole('button', { name: 'Legend' }));
    expect(screen.getByRole('tooltip').textContent).toContain('Actual past plan');
    const blocks = await screen.findAllByRole('button', { name: /^PAY-121[12] / });
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toHaveProperty('draggable', true);
  });

  it('merges blocks of one function on Planning, lists its five steps and goes back from a step\'s ticket', async () => {
    const moved: Record<string, object> = { 'PAY-1211': { status: 'W', planned_start: '2026-10-06', planned_end: '2026-10-07' }, 'PAY-1213': { planned_end: '2026-10-08' } };
    const cells = fixtures.matrix.functions[2].cells.map((c) => (c && moved[c.key] ? { ...c, ...moved[c.key] } : c));
    const card = (key: string) => cells.find((c) => c?.key === key)!;
    const dates = ['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09'];
    const lane = (member: string, keys: string[]) => ({
      member_id: member, days: dates.map((date) => ({ date, kind: null, label: null, tentative: false })),
      items: keys.map((k) => ({ card: card(k), color_step: card(k).step })),
    });
    const fn = { epic_key: 'PAY-1100', task_key: 'PAY-1102', phase: 'Implement_Coding', function_id: 'F03', name: 'Domestic card payment',
      steps: [...cells.slice(0, 4), null] };
    server.use(
      http.get('*/api/v1/planning', () => HttpResponse.json({
        start: '2026-10-05', end: '2026-10-11', projects: ['PAY'], capacity: [],
        days: dates.map((date) => ({ date, is_today: date === '2026-10-07', extra_note: null })),
        rows: [lane('binh', ['PAY-1213', 'PAY-1211']), lane('tanaka', ['PAY-1214'])],
      })),
      http.get('*/api/v1/tickets/PAY-1211/function', () => HttpResponse.json(fn)),
    );
    const { router } = renderApp('/planning?start=2026-10-05&weeks=1');
    // Create (06–07/10) and Fix comment BAL (07–08/10) share a day: one block, the name once
    const block = await screen.findByRole('button', { name: 'PAY-1211, PAY-1213 F03 Domestic card payment' });
    expect(block.textContent).toBe('Domestic card payment');
    expect(screen.queryByRole('button', { name: 'PAY-1213 F03 Domestic card payment' })).toBeNull();

    expect(block.tagName).toBe('DIV');
    expect(block.tabIndex).toBe(0);
    expect(block.draggable).toBe(true);
    block.focus();
    fireEvent.keyDown(block, { key: 'Enter' });
    const first = await screen.findByRole('dialog', { name: 'Function detail' });
    expect(first.getAttribute('aria-modal')).toBe('true');
    await waitFor(() => expect(first.contains(document.activeElement)).toBe(true));
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(block));
    expect(fireEvent.keyDown(block, { key: ' ' })).toBe(false);
    await waitFor(() => expect(router.state.location.search).toMatchObject({ fn: 'PAY-1211' }));
    const panel = await screen.findByRole('dialog', { name: 'Function detail' });
    const steps = await within(panel).findByRole('list', { name: 'Steps' });
    expect(within(steps).getAllByRole('listitem')).toHaveLength(5);
    expect(within(steps).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'PAY-1211 Create · to do today', 'PAY-1212 BAL Review', 'PAY-1213 Fix comment BAL · to do today', 'PAY-1214 JM Review',
    ]);
    expect(within(steps).getByText('Not in Jira')).toBeTruthy();

    fireEvent.click(within(steps).getByRole('button', { name: 'PAY-1213 Fix comment BAL · to do today' }));
    await waitFor(() => expect(router.state.location.search).toMatchObject({ ticket: 'PAY-1213', fn: 'PAY-1211' }));
    const ticket = await screen.findByRole('complementary', { name: 'Ticket PAY-1213' });
    expect(screen.queryByRole('dialog', { name: 'Function detail' })).toBeNull();
    fireEvent.click(within(ticket).getByRole('button', { name: 'Back to function' }));
    expect(await screen.findByRole('dialog', { name: 'Function detail' })).toBeTruthy();
    expect(router.state.location.search).not.toHaveProperty('ticket');

    fireEvent.click(within(await screen.findByRole('list', { name: 'Steps' })).getByRole('button', { name: 'PAY-1213 Fix comment BAL · to do today' }));
    fireEvent.click(within(await screen.findByRole('complementary', { name: 'Ticket PAY-1213' })).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(router.state.location.search).not.toHaveProperty('fn'));
    expect(router.state.location.search).not.toHaveProperty('ticket');
  });

  it('falls back to the Jira tab for an unknown settings tab', async () => {
    const { router } = renderApp('/settings/bogus');
    await screen.findByRole('region', { name: 'Jira Cloud connection' });
    expect(router.state.location.pathname).toBe('/settings/jira');
  });
  it('BA sees a view-only ticket panel', async () => {
    server.use(http.get('*/api/v1/me', () => HttpResponse.json(meBa)));
    renderApp('/my-work?member=binh&ticket=PAY-1213');
    const panel = await screen.findByRole('complementary', { name: 'Ticket PAY-1213' });
    await within(panel).findByText(/Domestic card payment – Fix comment BAL/);
    await waitFor(() => expect((within(panel).getByLabelText('Status') as HTMLSelectElement).disabled).toBe(true));
    expect(within(panel).getByText(/Only admins update Jira/)).toBeTruthy();
    expect((within(panel).getByLabelText('Reporter') as HTMLSelectElement).disabled).toBe(true);
  });

  describe('a feature set to none', () => {
    const noMyWork = { ...meBa, permissions: { ...meBa.permissions, my_work: 'none' } };

    it('is left out of the nav, and / lands on the first readable screen', async () => {
      server.use(http.get('*/api/v1/me', () => HttpResponse.json(noMyWork)));
      const { router } = renderApp('/');
      await waitFor(() => expect(router.state.location.pathname).toBe(`/anken/${fixtures.anken[0].key}/matrix`));
      const tabs = await screen.findByRole('navigation', { name: 'Anken screens' });
      await within(tabs).findByRole('link', { name: 'Function matrix' });
      expect(within(screen.getByRole('navigation', { name: 'Global' })).queryByRole('link', { name: 'My Work' })).toBeNull();
    });

    it('shows a no-access state on its screen without loading it', async () => {
      let loaded = false;
      server.use(
        http.get('*/api/v1/me', () => HttpResponse.json(noMyWork)),
        http.get('*/api/v1/my-work', () => { loaded = true; return HttpResponse.json(fixtures.myWork); }),
      );
      renderApp('/my-work');
      expect(await screen.findByText("You don't have access to this screen")).toBeTruthy();
      expect(screen.queryByRole('heading', { name: 'My Work' })).toBeNull();
      await new Promise((r) => setTimeout(r, 50));
      expect(loaded).toBe(false);
    });
  });

  it('BA has no Settings or Users link', async () => {
    server.use(http.get('*/api/v1/me', () => HttpResponse.json(meBa)));
    renderApp('/my-work');
    await screen.findByRole('heading', { name: 'My Work' });
    await screen.findByRole('link', { name: 'Planning' });
    expect(screen.queryByRole('link', { name: /Settings/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /Users/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Admin' })).toBeNull();
  });

  it('BA leave dialog is fixed to themselves', async () => {
    const day = (d: string) => ({ date: d, is_today: false, weekend: false });
    server.use(
      http.get('*/api/v1/me', () => HttpResponse.json(meBa)),
      http.get('*/api/v1/calendar', () => HttpResponse.json({ month: '2026-10', days: [day('2026-10-07')], rows: [] })),
    );
    renderApp('/calendar/leave/new?member=binh');
    const dialog = await screen.findByRole('dialog', { name: 'Add leave' });
    const select = within(dialog).getByLabelText('Member') as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe('an'));
    expect(select.disabled).toBe(true);
  });

  it('admin reassigns an existing leave to another member', async () => {
    let body: unknown;
    server.use(
      http.get('*/api/v1/calendar', () => HttpResponse.json({
        month: '2026-10',
        days: [{ date: '2026-10-07', extra_note: null, is_today: true }],
        rows: [{ member_id: 'binh', days_off: 1, cells: [{ date: '2026-10-07', kind: 'leave', label: null, tentative: false, leave: { id: 5, member_id: 'binh', date: '2026-10-07', type: 'full', note: '' } }] }],
      })),
      http.put('*/api/v1/leaves/5', async ({ request }) => { body = await request.json(); return HttpResponse.json({ id: 5, member_id: 'an', date: '2026-10-07', type: 'full', note: '' }); }),
    );
    renderApp('/calendar/leave/5?month=2026-10');
    const dialog = await screen.findByRole('dialog', { name: 'Edit leave' });
    const select = within(dialog).getByLabelText('Member') as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe('binh'));
    expect(select.disabled).toBe(false);
    fireEvent.change(select, { target: { value: 'an' } });
    expect(select.value).toBe('an');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(body).toMatchObject({ member_id: 'an', date_from: '2026-10-07', date_to: '2026-10-07' }));
  });

  it('adds the anken\'s JM from the calendar, with JP holidays by default', async () => {
    let body: unknown;
    server.use(
      http.get('*/api/v1/calendar', () => HttpResponse.json({ month: '2026-10', days: [{ date: '2026-10-07', extra_note: null, is_today: true }], rows: [] })),
      http.post('*/api/v1/people', async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ ...fixtures.members[0], id: 'sato', name: 'Sato', role: 'JM', country: 'JP' }, { status: 201 });
      }),
    );
    renderApp('/calendar?anken=PAY-1100&month=2026-10');
    fireEvent.click(await screen.findByRole('button', { name: 'Add JM' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add JM' });
    const add = within(dialog).getByRole('button', { name: 'Add' }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: ' Sato ' } });
    fireEvent.click(add);
    await waitFor(() => expect(body).toEqual({ name: 'Sato', role: 'JM', epics: ['PAY-1100'], country: 'JP' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add JM' })).toBeNull());
  });

  it('keeps the JMs in their own section, apart from the project members', async () => {
    const sato = { ...fixtures.members[0], id: 'sato', name: 'Sato', role: 'JM', country: 'JP', people: true };
    const row = (id: string) => ({ member_id: id, days_off: 0, cells: [{ date: '2026-10-07', kind: null, label: null, tentative: false, leave: null }] });
    server.use(
      http.get('*/api/v1/members', () => HttpResponse.json([...fixtures.members, sato])),
      http.get('*/api/v1/calendar', () => HttpResponse.json({ month: '2026-10', days: [{ date: '2026-10-07', extra_note: null, is_today: true }], rows: [row('an'), row('sato')] })),
    );
    renderApp('/calendar?anken=PAY-1100&month=2026-10');
    const team = await screen.findByRole('region', { name: 'Project members' });
    const jm = screen.getByRole('region', { name: 'JM' });
    await waitFor(() => expect(within(jm).getByText('Sato')).toBeTruthy());
    expect(within(team).queryByText('Sato')).toBeNull();
    expect(within(jm).queryByText('An')).toBeNull();
  });

  describe('member pickers offer only the people of the anken', () => {
    // yuki is named (an earlier assignee of an issue in scope) but is not one of the people: the server rejects her.
    const yuki = { ...fixtures.members[0], id: 'yuki', name: 'Yuki', people: false };
    const withYuki = () => server.use(http.get('*/api/v1/members', () => HttpResponse.json([...fixtures.members, yuki])));
    const day = (d: string) => ({ date: d, is_today: false, weekend: false });

    it('in My Work', async () => {
      withYuki();
      renderApp('/my-work?member=binh');
      const pick = await screen.findByLabelText('View as') as HTMLSelectElement;
      await waitFor(() => expect([...pick.options].map((o) => o.value)).toContain('an'));
      expect([...pick.options].map((o) => o.value)).not.toContain('yuki');
    });

    it('in the leave dialog', async () => {
      withYuki();
      server.use(http.get('*/api/v1/calendar', () => HttpResponse.json({ month: '2026-10', days: [day('2026-10-07')], rows: [] })));
      renderApp('/calendar/leave/new');
      const dialog = await screen.findByRole('dialog', { name: 'Add leave' });
      const pick = within(dialog).getByLabelText('Member') as HTMLSelectElement;
      await waitFor(() => expect([...pick.options].map((o) => o.value)).toContain('an'));
      expect([...pick.options].map((o) => o.value)).not.toContain('yuki');
    });
  });

  describe('calendar without calendar write', () => {
    const cal = (leaveMember: string) => ({
      month: '2026-10',
      days: [{ date: '2026-10-07', extra_note: null, is_today: true }],
      rows: [
        { member_id: leaveMember, days_off: 1, cells: [{ date: '2026-10-07', kind: 'leave', label: null, tentative: false, leave: { id: 5, member_id: leaveMember, date: '2026-10-07', type: 'full', note: '' } }] },
      ],
    });
    const asBa = (rows = cal('binh')) => server.use(
      http.get('*/api/v1/me', () => HttpResponse.json(meBa)),
      http.get('*/api/v1/calendar', () => HttpResponse.json(rows)),
    );

    it('shows another member\'s leave read-only', async () => {
      asBa();
      renderApp('/calendar/leave/5?month=2026-10');
      const dialog = await screen.findByRole('dialog', { name: 'Edit leave' });
      await waitFor(() => expect((within(dialog).getByLabelText('Member') as HTMLSelectElement).value).toBe('binh'));
      expect(within(dialog).queryByRole('button', { name: 'Save' })).toBeNull();
      expect(within(dialog).queryByRole('button', { name: 'Delete' })).toBeNull();
      expect(within(dialog).getByText('You have view-only access')).toBeTruthy();
    });

    it('does not open the leave of another member from the grid', async () => {
      asBa();
      const { router } = renderApp('/calendar?month=2026-10');
      fireEvent.click(await screen.findByRole('button', { name: /Bình/ }));
      await new Promise((r) => setTimeout(r, 50));
      expect(router.state.location.pathname).toBe('/calendar');
    });

    it('redirects the import wizard away', async () => {
      asBa();
      const { router } = renderApp('/calendar/import/1');
      await waitFor(() => expect(router.state.location.pathname).toBe('/calendar'));
    });
  });
});
