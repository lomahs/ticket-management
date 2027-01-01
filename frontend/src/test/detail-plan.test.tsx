import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { renderApp, server } from './renderApp';

// how many times each step line renders, by its ref: the real line, behind a memo with the same props
const renders = vi.hoisted(() => new Map<string, number>());
vi.mock('../features/planning/detail/StepLine', async (importOriginal) => {
  const m = await importOriginal<typeof import('../features/planning/detail/StepLine')>();
  const { createElement, memo } = await import('react');
  type Props = Parameters<typeof m.StepLine>[0];
  const Line = (m.StepLine as unknown as { type: (p: Props) => React.ReactNode }).type;
  return { ...m, StepLine: memo((p: Props) => { renders.set(p.l.ref, (renders.get(p.l.ref) ?? 0) + 1); return createElement(Line, p); }) };
});

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => { cleanup(); server.resetHandlers(); localStorage.clear(); vi.restoreAllMocks(); });
afterAll(() => server.close());

const ONB = { epic_key: 'PAY-1100', title: 'Payment flow revision', anken_prefix: 'PAY', labels: [] as string[], step: 3, started_at: '2026-10-05T09:00:00Z',
  started_by: 'minh.hoang@acme.vn', saved_at: '2026-10-07T09:00:00Z', saved_by: 'minh.hoang@acme.vn', finished_at: null, draft: false };
const DRAFT = { ...ONB, epic_key: 'draft-1', title: 'Refund automation', anken_prefix: '', step: 2, draft: true };
const PEOPLE = [
  { member_id: 'an', name: 'An', role: 'BA', country: 'VN', in_anken: true, hours_per_day: 8, elsewhere: [], working_day_h: 8 },
  { member_id: 'minh', name: 'Minh', role: 'BAL', country: 'VN', in_anken: true, hours_per_day: null,
    elsewhere: [{ epic_key: 'PAY-1300', title: 'Refund', hours: 4 }], working_day_h: 8 },
  { member_id: 'tanaka', name: 'Tanaka', role: 'JM', country: 'JP', in_anken: false, hours_per_day: null, elsewhere: [], working_day_h: 8 },
];
const TASK = { key: 'PAY-1102', summary: '[PAY][LocalTask] ITA Create test case', name: 'ITA Create test case', phase: 'ITA' };
const LOGIN = { id: 1, epic_key: 'PAY-1100', position: 0, phase: 'ITA', subphase: 'Create test case', function_name: 'Login', steps: 5, effort_h: 8,
  ba_id: null, bal_id: null, jm_id: null, task_key: 'PAY-1102', pushed_at: null };
const RUN = { ...LOGIN, task_key: 'PAY-1103', id: 2, position: 1, subphase: 'Execute', function_name: 'Run', steps: null, effort_h: 16, ba_id: 'an' };

/** The onboarding record and its members, plus whatever the test adds; progress saves are recorded. */
function onboarding(over: Partial<typeof ONB> = {}) {
  const progress: unknown[] = [];
  server.use(
    http.get('*/api/v1/onboarding/PAY-1100', () => HttpResponse.json({ ...ONB, ...over })),
    http.get('*/api/v1/onboarding/PAY-1100/members', () => HttpResponse.json(PEOPLE)),
    http.put('*/api/v1/onboarding/PAY-1100', async ({ request }) => {
      const b = await request.json() as { step: number };
      progress.push(b);
      return HttpResponse.json({ ...ONB, ...over, step: Math.max(ONB.step, b.step) });
    }),
  );
  return progress;
}

/** The members of the anken (Planning reads them from /members): those in the anken can be picked. */
function members() {
  const named = [...PEOPLE, { member_id: 'binh', name: 'Bình', role: 'BA', country: 'VN', in_anken: false },
    { member_id: 'dung', name: 'Dũng', role: 'BA', country: 'VN', in_anken: false }];
  server.use(http.get('*/api/v1/members', () => HttpResponse.json(named.map((p) => ({ id: p.member_id, name: p.name, full_name: p.name, role: p.role,
    country: p.country, color: 'red', email: `${p.member_id}@acme.vn`, permission: 'user', external: false, jira_account_id: null, people: p.in_anken })))));
}

describe('detail plan', () => {
  /** A line of the matrix: a step of a row not in Jira yet (row set) or a sub-task in Jira (key set). */
  const base = (ref: string, row: number | null, step: string | null, summary: string, total: number, over: Record<string, unknown> = {}) => ({
    ref, row_id: row, issue_key: null as string | null, task_key: row === 2 ? 'PAY-1103' : 'PAY-1102', required_slots: ['pic_ba'], phase: 'ITA', function: row === 2 ? 'Run' : 'Login', step, summary, pic_id: null as string | null,
    reporter_id: null as string | null, total_h: total, spent_h: 0, planned_h: 0, not_yet_h: total, start: null as string | null, end: null as string | null,
    cells: [] as { day: string; hours: number; auto: boolean }[], logged: [] as { day: string; hours: number; auto: boolean }[], closed: false,
    pending: false, out_of_order: false, removed: false, edited: false, function_order: null, cancelled: false,
    subphase: row === 2 ? 'Execute' : 'Create test case', pic_slot: (row == null ? null : step === 'balr' ? 'bal' : step === 'jmr' ? 'jm' : 'ba') as string | null, ...over,
  });
  /** As {@link base}, with the planning figures following the plan unless the test sets them. */
  const mline = (ref: string, row: number | null, step: string | null, summary: string, total: number, over: Record<string, unknown> = {}) => {
    const l = base(ref, row, step, summary, total, over);
    return { plan_estimate_h: l.total_h, plan_h: l.planned_h, plan_not_yet_h: l.not_yet_h, ...l };
  };
  /** A day cell's box: a cell becomes one once it has focus. */
  const cellInput = (label: string) => {
    const c = screen.getByLabelText(label);
    if (!(c instanceof HTMLInputElement)) fireEvent.focus(c);
    return screen.getByLabelText(label) as HTMLInputElement;
  };
  const findCell = async (label: string) => { await screen.findByLabelText(label); return cellInput(label); };
  /** What a day cell shows, at rest or typed in. */
  const shown = (el: HTMLElement) => (el instanceof HTMLInputElement ? el.value : el.textContent);
  const LINES = [mline('1:create', 1, 'create', '[PAY] Login – Create', 8), mline('1:balr', 1, 'balr', '[PAY] Login – BAL Review', 2),
    mline('2', 2, null, '[PAY] Run', 16)];
  // today is 2026-10-07 (meta): the 6th is past
  const WINDOW = ['2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09', '2026-10-12', '2026-10-13', '2026-10-14'];
  // the days after them that a To can open
  const AHEAD = ['2026-10-15', '2026-10-16', '2026-10-19'];
  const REFUND = mline('PAY-1201', null, 'create', '[PAY] Refund – Create', 3, { issue_key: 'PAY-1201', function: 'Refund', pic_id: 'an', subphase: 'Create test case',
    spent_h: 1, planned_h: 3, not_yet_h: 0, start: '2026-10-06', end: '2026-10-08',
    cells: [{ day: '2026-10-06', hours: 1, auto: false }, { day: '2026-10-08', hours: 2, auto: false }], logged: [{ day: '2026-10-06', hours: 1.5, auto: false }] });
  const detailView = (over: Record<string, unknown> = {}) => ({
    rows: [LOGIN, RUN], tasks: [TASK], window: WINDOW, window_done: WINDOW, window_ahead: AHEAD, lines: LINES, over_day: [], days: [],
    problems: [], push_blockers: [], by_hand: [], last_version_at: null, issues: [], ...over,
  });
  const run = (over: Record<string, unknown>) => mline('2', 2, null, '[PAY] Run', 16, over);
  const planned = {
    lines: [...LINES.slice(0, 2), run({ planned_h: 16, not_yet_h: 0, start: '2026-10-12', end: '2026-10-14', pic_id: 'an',
      cells: [{ day: '2026-10-12', hours: 8, auto: true }, { day: '2026-10-14', hours: 8, auto: true }] })],
    days: [{ member_id: 'an', date: '2026-10-11', planned_h: 0, working_h: 0, off: 'Weekend', other_h: 0, items: [] },
      { member_id: 'an', date: '2026-10-12', planned_h: 8, working_h: 8, off: null, other_h: 0, items: [{ key: null, title: '[PAY] Run', subphase: 'ITA Execute', function: 'Run', hours: 8, other: false }] },
      { member_id: 'an', date: '2026-10-13', planned_h: 9, working_h: 8, off: null, other_h: 3, items: [{ key: null, title: '[PAY] Run', subphase: 'ITA Execute', function: 'Run', hours: 8, other: false },
        { key: 'PAY-1290', title: 'Refund – Create', subphase: 'ITA Prepare test environment and data', function: 'SCR-0042 Refund', step: 'create', hours: 1, other: false },
        { key: 'PAY-1300', title: 'Refund', subphase: null, function: null, hours: 3, other: true }] }],
  };

  it('restores focus on Escape from action and filter menus', async () => {
    onboarding();
    members();
    server.use(http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView())));
    renderApp('/planning/detail?anken=PAY-1100');
    const more = await screen.findByRole('button', { name: 'More' });
    fireEvent.click(more);
    const menu = screen.getByRole('menu', { name: 'More' });
    expect(menu.contains(document.activeElement)).toBe(true);
    screen.getByRole('menuitem', { name: 'Clear all' }).focus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.activeElement).toBe(more);
    const filter = screen.getByRole('button', { name: 'PIC' });
    fireEvent.click(filter);
    within(screen.getByRole('group', { name: 'PIC' })).getAllByRole('checkbox')[0].focus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.activeElement).toBe(filter);
  });

  it('groups new sub-tasks by Task and shows the Jira assignee, effort and dates', async () => {
    onboarding();
    members();
    const lines = planned.lines.map((line) => ({ ...line, pic_id: 'an', start: '2026-10-12', end: '2026-10-14' }));
    server.use(
      http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView({ rows: [{ ...LOGIN, bal_id: 'minh' }, RUN], lines }))),
      http.post('*/api/v1/planning/PAY-1100/detail/push/preview', () => HttpResponse.json({
        revision: 'reviewed', updates: [], creates: lines.map((l) => ({ ref: l.ref, parent: l.task_key, summary: l.summary, subtask: true,
          assignee_id: 'minh', estimate_h: 4, planned_start: '2026-10-19', planned_end: '2026-10-20' })),
      })),
    );
    const { queryClient } = renderApp('/planning/detail?anken=PAY-1100');
    fireEvent.click(await screen.findByRole('button', { name: 'Review push' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Push review' }));
    await act(async () => {
      queryClient.setQueryData(['planning', 'detail', 'PAY-1100'], detailView({ lines: lines.map((l) => ({ ...l, pic_id: null })) }));
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(dialog.getAllByRole('heading', { name: /PAY-110[23]/ })).toHaveLength(2);
    const review = within(dialog.getByRole('row', { name: /Login – BAL Review/ }));
    for (const text of ['Minh', '4.00h', '2026/10/19', '2026/10/20']) expect(review.getByText(text)).toBeTruthy();
  });

  it('highlights the people picked by hand and clears the plan with or without them', async () => {
    const clears: string[] = [];
    onboarding({ step: 5 });
    members();
    const view = detailView({ rows: [{ ...LOGIN, ba_id: 'an', bal_id: 'minh', jm_id: 'tanaka' }, RUN], ...planned,
      by_hand: [{ row_id: 1, ba: true, bal: false, jm: false }] });
    server.use(
      http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(view)),
      http.post('*/api/v1/planning/PAY-1100/detail/clear', ({ request }) => {
        clears.push(new URL(request.url).searchParams.get('keep_input') ?? '');
        return HttpResponse.json(view);
      }),
    );
    renderApp('/planning/detail?anken=PAY-1100');
    const ba = await screen.findByLabelText('PIC, [PAY] Login – Create'); // Create's PIC is the function's BA
    expect(ba.getAttribute('data-by-hand')).toBe('true');
    expect(screen.getByLabelText('PIC, [PAY] Login – BAL Review').getAttribute('data-by-hand')).toBeNull(); // the BAL: Auto allocate's pick
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Clear, keep my input' }));
    await waitFor(() => expect(clears).toEqual(['true']));
    expect(screen.queryByRole('menu')).toBeNull(); // a pick closes the menu
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Clear all' }));
    const dialog = await screen.findByRole('dialog', { name: 'Clear the plan' });
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear all' }));
    await waitFor(() => expect(clears).toEqual(['true', 'false']));
    expect(await screen.findByText('Plan cleared')).toBeTruthy();
  });

  it('saves the Auto allocate settings and marks a day left short by a task limit', async () => {
    let saved: Record<string, unknown> | null = null;
    onboarding({ step: 5 });
    members();
    const days = [{ member_id: 'an', date: '2026-10-12', planned_h: 5, working_h: 8, off: null, other_h: 0, under_effort: true,
      items: [{ key: null, title: '[PAY] Login – Create', subphase: 'ITA Create test case', function: 'Login', step: 'create', hours: 5, other: false }] }];
    server.use(
      http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView({ rows: [{ ...LOGIN, ba_id: 'an', bal_id: 'minh', jm_id: 'tanaka' }, RUN],
        ...planned, days }))),
      http.get('*/api/v1/planning/PAY-1100/detail/auto-settings', () => HttpResponse.json({ max_effort_ba: null, max_effort_bal: null,
        max_tasks: {}, under_effort_h: 2 })),
      http.put('*/api/v1/planning/PAY-1100/detail/auto-settings', async ({ request }) => {
        saved = await request.json() as Record<string, unknown>;
        return HttpResponse.json({ ...saved, max_tasks: { create: 1 } });
      }),
    );
    renderApp('/planning/detail?anken=PAY-1100');
    const cell = await screen.findByLabelText(/^An 2026-10-12, 5.00h planned, under effort: task limit reached/);
    expect(cell.className).toContain('pm-under');
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Auto allocate settings' }));
    const dialog = await screen.findByRole('dialog', { name: 'Auto allocate settings' });
    expect(within(dialog).queryByText('Start of each phase')).toBeNull(); // entered on Auto allocate
    fireEvent.change(await within(dialog).findByLabelText('BA'), { target: { value: '8' } });
    fireEvent.change(within(dialog).getByLabelText('Create'), { target: { value: '1' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved).toEqual({ max_effort_ba: 8, max_effort_bal: null,
      max_tasks: { create: 1, balr: null, jmr: null, fix: null }, under_effort_h: 2 }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Auto allocate settings' })).toBeNull());
  });

  it('assigns members and shows the plan with the effort per member per day above it', async () => {
    let saved: unknown;
    onboarding({ step: 5 });
    members();
    server.use(
      http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView({ problems: ['Row 1 (Login): pick a BA'],
        issues: [{ row_id: 1, ref: null, field: 'pic_ba', message: 'Row 1 (Login): pick a BA', detail: 'pick a BA' }] }))),
      http.patch('*/api/v1/planning/PAY-1100/detail/pic', async ({ request }) => {
        saved = await request.json();
        return HttpResponse.json(detailView({ rows: [{ ...LOGIN, ba_id: 'an' }, RUN], ...planned }));
      }),
    );
    renderApp('/planning/detail?anken=PAY-1100&cols=true');
    const ba = await screen.findByLabelText('PIC, [PAY] Login – Create');
    expect(screen.queryByLabelText('BA, Login')).toBeNull(); // picked on the steps' PIC cells, not on the function
    expect(screen.queryByText('Row 1 (Login): pick a BA')).toBeNull(); // not on the first visit, only counted
    expect([...ba.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['–', 'An', 'Minh']); // anyone but a JM
    expect((screen.getByLabelText('PIC, [PAY] Run') as HTMLSelectElement).value).toBe('an'); // a ticket: its member
    expect(screen.queryByRole('button', { name: 'Check' })).toBeNull();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Gantt', 'Master schedule', 'Detail plan']); // the effort per day is always above the matrix
    fireEvent.click(screen.getByRole('button', { name: 'Review push' })); // what stands before the push, as a table
    const table = await screen.findByRole('dialog', { name: 'Before the push' });
    const create = within(table).getByRole('row', { name: 'Login – Create' });
    expect(within(create).getByLabelText('X: pick a BA')).toBeTruthy();
    expect(within(create).getAllByLabelText('OK')).toHaveLength(3); // Task, Not yet plan, Step order
    expect(within(table).queryByRole('row', { name: 'Login – BAL Review' })).toBeNull(); // its slot is the BAL's
    fireEvent.click(within(table).getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('row', { name: '[PAY] Login – BAL Review' })).toBeTruthy(); // one line per step, named by the name rules
    fireEvent.change(screen.getByLabelText('PIC, [PAY] Login – Create'), { target: { value: 'an' } });
    await waitFor(() => expect(saved).toEqual({ row_id: 1, slot: 'ba', member_id: 'an' }));
    const runRow = await screen.findByRole('row', { name: '[PAY] Run' });
    await waitFor(() => expect(within(runRow).getByLabelText('Start, [PAY] Run').textContent).toBe('10/12'));
    expect(within(runRow).getByLabelText('End, [PAY] Run').textContent).toBe('10/14');
    expect(within(runRow).getByLabelText('Planned, [PAY] Run').textContent).toBe('16.00');
    expect(shown(within(runRow).getByLabelText('[PAY] Run 2026-10-14'))).toBe('8');
    expect((within(runRow).getByLabelText('PIC, [PAY] Run') as HTMLSelectElement).value).toBe('an'); // who carries the line
    const days = screen.getByRole('region', { name: 'Effort per member per day' });
    // the planned hours, red with a warning icon above the 8h working day, then the hours on other anken; all of it in words too
    const tue = within(days).getByLabelText('An 2026-10-13, 9.00h planned, above the working hours, 3.00h on other anken');
    expect(tue.textContent).toBe('9.00+3.00');
    expect(tue.querySelector('svg')).toBeTruthy();
    // the matrix's days, column for column, after each member's total
    const heads = within(days).getAllByRole('columnheader').map((h) => h.textContent);
    expect(heads.slice(0, 2)).toEqual(['Member', 'Total plan']);
    expect(heads.slice(2)).toEqual(within(screen.getByRole('region', { name: 'Detail plan matrix' })).getAllByRole('columnheader').slice(8).map((h) => h.textContent));
    expect(within(days).getByLabelText('Total plan, An').textContent).toBe('17.00');
    fireEvent.mouseEnter(tue);
    const tip = screen.getByRole('tooltip');
    expect(days.contains(tip)).toBe(false); // above the page, not clipped by the section
    expect(within(tip).getByText('SCR-0042 Refund – Create')).toBeTruthy(); // a step of this anken: its function and step only
    expect(tip.textContent).not.toContain('PAY-1290');
    expect(tip.textContent).toContain('Other anken');
    expect(tip.textContent).toContain('Refund3.00h'); // another anken: its name and hours
  });

  it('counts the hours on other anken in the check of a day', async () => {
    onboarding({ step: 5 });
    members();
    const day = (date: string, planned_h: number, other_h: number) => ({ member_id: 'an', date, planned_h, working_h: 8, off: null, other_h,
      items: [{ key: 'PAY-1300', title: 'Refund', subphase: null, function: null, hours: other_h, other: true }] });
    server.use(http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView({ ...planned,
      days: [day('2026-10-12', 6, 3), day('2026-10-13', 5, 3), day('2026-10-14', 0, 9)] }))));
    renderApp('/planning/detail?anken=PAY-1100');
    const over = await screen.findByLabelText('An 2026-10-12, 6.00h planned, above the working hours, 3.00h on other anken');
    expect(over.style.background).toBe('var(--hl-amber)');
    fireEvent.mouseEnter(over);
    expect(screen.getByRole('tooltip').textContent).toContain('9.00h planned of 8.00h working hours (3.00h on other anken): above the working hours');
    expect(screen.getByLabelText('An 2026-10-13, 5.00h planned, 3.00h on other anken').style.background).toBe('var(--hl-ok)'); // a full day
    expect(screen.getByLabelText('An 2026-10-14, 9.00h on other anken').style.background).toBe(''); // nothing planned here
  });

  it('sums only the steps the filters leave on a folded level', async () => {
    onboarding({ step: 5 });
    members();
    const runs = [['3', 'Run A', 3], ['4', 'Run B', 5]].map(([ref, name, h]) => mline(String(ref), 2, null, `[PAY] ${name}`, Number(h), {
      planned_h: h, plan_h: h, plan_estimate_h: h, not_yet_h: 0, pic_id: 'an', cells: [{ day: '2026-10-12', hours: h, auto: true }] }));
    server.use(http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView({ ...planned, lines: [...LINES.slice(0, 2), ...runs,
      mline('PAY-1210', null, null, '[PAY] Run A before', 2, { issue_key: 'PAY-1210', task_key: 'PAY-1103', closed: true, function: 'Run', subphase: 'Execute' })] }))));
    renderApp('/planning/detail?anken=PAY-1100');
    const execute = () => screen.getByRole('row', { name: 'Sub-phase Execute' });
    await screen.findByRole('row', { name: 'Sub-phase Execute' });
    fireEvent.click(within(execute()).getByRole('button', { name: 'Hide the functions of Execute' }));
    const sums = () => [...execute().querySelectorAll('td.pm-sum')].map((c) => c.textContent).filter((t) => t !== '–');
    expect(sums()).toEqual(['8.00']);
    expect(within(execute()).getByText('10.00h estimated')).toBeTruthy(); // with the Done step, which is hidden
    fireEvent.change(screen.getByLabelText('Search steps or functions'), { target: { value: 'Run A' } });
    expect(sums()).toEqual(['3.00']);
    expect(within(execute()).getByText('3.00h estimated')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(sums()).toEqual(['8.00']);
  });

  it('groups the plan by phase, Task and function; a folded level shows its hours per day', async () => {
    onboarding({ step: 5 });
    members();
    server.use(http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView({ ...planned }))));
    renderApp('/planning/detail?anken=PAY-1100');
    const phase = await screen.findByRole('row', { name: 'Phase ITA' });
    expect(within(phase).getByText('2 functions')).toBeTruthy();
    expect(phase.textContent).not.toContain('master'); // no check against the Master schedule: it is made from the plan
    expect(screen.getByRole('row', { name: 'Sub-phase Create test case' })).toBeTruthy();
    expect(screen.getByRole('row', { name: 'Function Login' })).toBeTruthy();
    // a step shows its step's name; the sub-task's whole name is the row's
    expect(within(screen.getByRole('row', { name: '[PAY] Login – BAL Review' })).getByText('BAL Review')).toBeTruthy();
    expect(within(screen.getByRole('row', { name: '[PAY] Login – BAL Review' })).getByText('New')).toBeTruthy(); // its ticket ID once it is in Jira
    const execute = screen.getByRole('row', { name: 'Sub-phase Execute' });
    expect(within(execute).getByText('16.00h estimated')).toBeTruthy();
    fireEvent.click(within(execute).getByRole('button', { name: 'Hide the functions of Execute' }));
    expect(screen.queryByRole('row', { name: '[PAY] Run' })).toBeNull();
    expect(screen.queryByRole('row', { name: 'Function Run' })).toBeNull();
    const folded = screen.getByRole('row', { name: 'Sub-phase Execute' });
    expect([...folded.querySelectorAll('td.pm-sum')].map((c) => c.textContent)).toEqual(['–', '–', '–', '–', '8.00', '–', '8.00']); // its hours per day
    fireEvent.click(within(folded).getByRole('button', { name: 'Show the functions of Execute' }));
    fireEvent.click(screen.getByRole('button', { name: 'View' }));
    fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }));
    expect(screen.queryByRole('row', { name: '[PAY] Login – Create' })).toBeNull(); // functions only
    const run = screen.getByRole('row', { name: 'Function Run' });
    expect(within(run).getAllByText('16.00')).toHaveLength(1); // its Plan Estimation on the folded row (Planned shows with All columns)
    fireEvent.click(screen.getByRole('button', { name: 'View' }));
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
    expect(screen.getByRole('row', { name: '[PAY] Login – Create' })).toBeTruthy();
  });

  it('filters the steps by words, PIC and status, and clears the filters', async () => {
    onboarding({ step: 5 });
    members();
    server.use(http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView({ ...planned }))));
    renderApp('/planning/detail?anken=PAY-1100');
    const search = await screen.findByLabelText('Search steps or functions');
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    expect(document.activeElement).toBe(search);
    fireEvent.change(search, { target: { value: 'review' } });
    expect(screen.getByText('1 of 3 steps')).toBeTruthy();
    expect(screen.getByRole('row', { name: '[PAY] Login – BAL Review' })).toBeTruthy();
    expect(screen.queryByRole('row', { name: '[PAY] Run' })).toBeNull();
    expect(screen.queryByRole('row', { name: 'Sub-phase Execute' })).toBeNull(); // nothing left under it
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(screen.getByRole('row', { name: '[PAY] Run' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'PIC' }));
    const pic = screen.getByRole('group', { name: 'PIC' });
    fireEvent.click(within(pic).getByLabelText('Unassigned'));
    expect(screen.getByRole('button', { name: /^PIC/, expanded: true }).textContent).toBe('PIC (1)');
    expect(screen.queryByRole('row', { name: '[PAY] Run' })).toBeNull(); // An carries it
    expect(screen.getByRole('row', { name: '[PAY] Login – Create' })).toBeTruthy();
    fireEvent.click(within(pic).getByRole('button', { name: 'Unselect all' }));
    expect(screen.getByRole('row', { name: '[PAY] Run' })).toBeTruthy();
    expect((within(pic).getByRole('button', { name: 'Unselect all' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Status' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Status' })).getByLabelText('Planned'));
    expect(screen.getByText('1 of 3 steps')).toBeTruthy(); // only Run has hours on its days
    expect(screen.getByRole('row', { name: '[PAY] Run' })).toBeTruthy();
  });

  it('shifts the picked functions by working days', async () => {
    const sent: unknown[] = [];
    onboarding({ step: 5 });
    members();
    const view = detailView({ lines: [LINES[0], mline('1:balr', 1, 'balr', '[PAY] Login – BAL Review', 2, { removed: true }), LINES[2]] });
    server.use(
      http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(view)),
      http.post('*/api/v1/planning/PAY-1100/detail/shift', async ({ request }) => { sent.push(await request.json()); return HttpResponse.json(view); }),
    );
    renderApp('/planning/detail?anken=PAY-1100');
    fireEvent.click(await screen.findByLabelText('Pick Login'));
    const bar = screen.getByRole('group', { name: 'Picked functions and steps' });
    expect(within(bar).getByText('1 function selected')).toBeTruthy();
    const n = within(bar).getByLabelText('Working days') as HTMLInputElement;
    fireEvent.change(n, { target: { value: '' } });
    expect(n.value).toBe(''); // cleared while it is typed
    fireEvent.change(n, { target: { value: '2' } });
    fireEvent.change(within(bar).getByLabelText('Direction'), { target: { value: 'earlier' } });
    fireEvent.click(within(bar).getByRole('button', { name: 'Shift' }));
    await waitFor(() => expect(sent).toEqual([{ refs: ['1:create'], days: -2 }])); // a removed step stays
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Picked functions and steps' })).toBeNull());
  });

  it('forgets a picked function that is no longer in the plan', async () => {
    onboarding({ step: 5 });
    members();
    server.use(
      http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView())),
      http.put('*/api/v1/planning/PAY-1100/detail/cells', () => HttpResponse.json(detailView({ rows: [RUN], lines: [LINES[2]] }))),
    );
    renderApp('/planning/detail?anken=PAY-1100');
    fireEvent.click(await screen.findByLabelText('Pick Login'));
    expect(screen.getByRole('group', { name: 'Picked functions and steps' })).toBeTruthy();
    const cell = cellInput('[PAY] Run 2026-10-12');
    fireEvent.change(cell, { target: { value: '8' } });
    fireEvent.blur(cell);
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Picked functions and steps' })).toBeNull());
  });

  it('shows the remaining in Jira of a sub-task, for reference only', async () => {
    onboarding({ step: 5 });
    members();
    server.use(http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView({
      lines: [...LINES, { ...REFUND, actual_remaining_h: 2.5 }] }))));
    renderApp('/planning/detail?anken=PAY-1100&cols=true');
    expect((await screen.findByLabelText('Actual remaining, [PAY] Refund – Create')).textContent).toBe('2.50');
    expect(screen.getByLabelText('Actual remaining, [PAY] Run').textContent).toBe('–'); // not in Jira yet
    expect(screen.getByRole('columnheader', { name: 'Actual remaining' })).toBeTruthy();
  });

  it('refreshes a stale push review and requires another confirmation', async () => {
    onboarding();
    members();
    const sent: unknown[] = [];
    let reviews = 0;
    server.use(
      http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView())),
      http.post('*/api/v1/planning/PAY-1100/detail/push/preview', () => HttpResponse.json({
        revision: String(++reviews), updates: [], creates: [{ ref: '2', summary: 'Run ' + reviews, subtask: true, parent: TASK.key }],
      })),
      http.post('*/api/v1/planning/PAY-1100/detail/push', async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json({ code: 'conflict', detail: 'Changed' }, { status: 409 });
      }),
    );
    renderApp('/planning/detail?anken=PAY-1100');
    fireEvent.click(await screen.findByRole('button', { name: 'Review push' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Push to Jira' }));
    await waitFor(() => expect(reviews).toBe(2));
    const dialog = within(screen.getByRole('dialog', { name: 'Push review' }));
    expect(dialog.getByText(/plan changed/i)).toBeTruthy();
    expect(dialog.getByText('Run 2')).toBeTruthy();
    expect(sent).toEqual([{ refs: null, force: false, revision: '1' }]);
  });

  it('separates identical Task labels and function names by Task key', async () => {
    onboarding();
    members();
    const lines = ['PAY-1102', 'PAY-1103'].map((task_key, i) => ({
      ...REFUND, task_key, issue_key: 'PAY-' + (1201 + i), ref: 'PAY-' + (1201 + i),
    }));
    server.use(http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView({ rows: [], lines }))));
    renderApp('/planning/detail?anken=PAY-1100');
    expect(await screen.findAllByRole('row', { name: 'Function Refund' })).toHaveLength(2);
    fireEvent.click(screen.getAllByLabelText('Pick Refund')[0]);
    expect(screen.getByText('1 function selected')).toBeTruthy();
    expect(screen.getAllByLabelText('Pick Refund')[1]).toHaveProperty('checked', false);
  });

  it('queues rapid picks as independent slot changes', async () => {
    onboarding();
    members();
    const sent: unknown[] = [];
    server.use(
      http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView())),
      http.patch('*/api/v1/planning/PAY-1100/detail/pic', async ({ request }) => {
        sent.push(await request.json());
        if (sent.length === 1) return HttpResponse.json({ detail: 'First pick failed' }, { status: 422 });
        return HttpResponse.json(detailView());
      }),
    );
    renderApp('/planning/detail?anken=PAY-1100');
    fireEvent.change(await screen.findByLabelText('PIC, [PAY] Login – Create'), { target: { value: 'an' } });
    fireEvent.change(screen.getByLabelText('PIC, [PAY] Login – BAL Review'), { target: { value: 'minh' } });
    await waitFor(() => expect(sent).toEqual([
      { row_id: 1, slot: 'ba', member_id: 'an' }, { row_id: 1, slot: 'bal', member_id: 'minh' },
    ]));
    expect(screen.getByText('First pick failed')).toBeTruthy();
  });

  it('force pushes past what stands before the push', async () => {
    const sent: unknown[] = [];
    onboarding({ step: 5 });
    members();
    server.use(
      http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView({ push_blockers: ['[PAY] Run: 16h not planned yet'],
        issues: [{ row_id: null, ref: '2', field: 'not_yet', message: '[PAY] Run: 16h not planned yet', detail: '16h not planned yet' }] }))),
      http.post('*/api/v1/planning/PAY-1100/detail/push/preview', async ({ request }) => { sent.push(['preview', await request.json()]); return HttpResponse.json({ updates: [], creates: [], revision: 'reviewed' }); }),
      http.post('*/api/v1/planning/PAY-1100/detail/push', async ({ request }) => { sent.push(['push', await request.json()]); return HttpResponse.json({ updated: [], created: {} }); }),
    );
    renderApp('/planning/detail?anken=PAY-1100');
    fireEvent.click(await screen.findByRole('button', { name: 'Review push' }));
    const table = await screen.findByRole('dialog', { name: 'Before the push' });
    expect(within(within(table).getByRole('row', { name: 'Run' })).getByLabelText('X: 16h not planned yet')).toBeTruthy();
    expect(sent).toEqual([]); // nothing asked of the server while the problems show
    fireEvent.click(within(table).getByRole('button', { name: 'Force push' }));
    const review = await screen.findByRole('dialog', { name: 'Push review' });
    expect(within(review).getByRole('note', { name: 'Forced' }).textContent).toContain('Run: 16h not planned yet');
    fireEvent.click(within(review).getByRole('button', { name: 'Push to Jira' }));
    await waitFor(() => expect(sent).toEqual([['preview', { refs: null, force: true }], ['push', { refs: null, force: true, revision: 'reviewed' }]]));
  });

  it('picks every step of a function with its box, and shows when only some are', async () => {
    onboarding({ step: 5 });
    members();
    server.use(http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView())));
    renderApp('/planning/detail?anken=PAY-1100');
    const login = await screen.findByLabelText('Pick Login') as HTMLInputElement;
    fireEvent.click(login);
    const step = (s: string) => screen.getByLabelText(`Pick [PAY] Login – ${s}`) as HTMLInputElement;
    expect([step('Create').checked, step('BAL Review').checked]).toEqual([true, true]);
    expect(within(screen.getByRole('group', { name: 'Picked functions and steps' })).getByText('1 function selected')).toBeTruthy();
    fireEvent.click(step('Create'));
    expect(login.checked).toBe(false);
    expect(login.indeterminate).toBe(true);
    expect(login.getAttribute('aria-checked')).toBe('mixed');
    expect(within(screen.getByRole('group', { name: 'Picked functions and steps' })).getByText('1 step selected')).toBeTruthy();
    fireEvent.click(login); // some picked: all of them
    expect(step('Create').checked).toBe(true);
    fireEvent.click(login); // all picked: none
    expect([step('Create').checked, step('BAL Review').checked]).toEqual([false, false]);
    expect(screen.queryByRole('group', { name: 'Picked functions and steps' })).toBeNull();
  });

  it('renames a function not in Jira yet, and one in Jira by its sub-tasks not Done', async () => {
    const sent: unknown[] = [];
    onboarding({ step: 5 });
    members();
    const done = mline('PAY-1202', null, 'balr', '[PAY] Refund – BAL Review', 1, { issue_key: 'PAY-1202', function: 'Refund', subphase: 'Create test case', closed: true });
    server.use(
      http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView({ lines: [...LINES, REFUND, done] }))),
      http.put('*/api/v1/planning/PAY-1100/detail/function', async ({ request }) => { sent.push(await request.json()); return HttpResponse.json(detailView({ lines: [...LINES, REFUND, done] })); }),
    );
    renderApp('/planning/detail?anken=PAY-1100');
    fireEvent.click(await screen.findByRole('button', { name: 'Rename Login' }));
    const box = screen.getByLabelText('Name of Login') as HTMLInputElement;
    fireEvent.change(box, { target: { value: 'Sign in' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    fireEvent.blur(box);
    await waitFor(() => expect(sent).toEqual([{ row_id: 1, name: 'Sign in' }]));
    fireEvent.click(screen.getByRole('button', { name: 'Rename Refund' }));
    const jira = screen.getByLabelText('Name of Refund');
    fireEvent.change(jira, { target: { value: 'Refund all' } });
    fireEvent.keyDown(jira, { key: 'Escape' }); // put back: nothing is sent
    expect(screen.queryByLabelText('Name of Refund')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Rename Refund' }));
    fireEvent.change(screen.getByLabelText('Name of Refund'), { target: { value: 'Refund all' } });
    fireEvent.blur(screen.getByLabelText('Name of Refund'));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toEqual({ issue_keys: ['PAY-1201'], name: 'Refund all' }); // the Done one keeps its name
  });

  it('moves a function in its sub-phase, in Jira or not, by dragging it or with its arrows', async () => {
    const sent: { refs: string[] }[] = [];
    let release = () => {};
    onboarding({ step: 5 });
    members();
    // Create test case: Login (not in Jira), Refund, Export (one ticket) and Audit (Done, hidden) in Jira; Execute: Run
    const EXPORT = mline('PAY-1202', null, null, '[PAY] Export', 3, { issue_key: 'PAY-1202', function: 'Export', subphase: 'Create test case' });
    const AUDIT = mline('PAY-1203', null, null, '[PAY] Audit', 3, { issue_key: 'PAY-1203', function: 'Audit', subphase: 'Create test case', closed: true });
    const all = [...LINES, REFUND, AUDIT, EXPORT];
    server.use(
      http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView({ lines: all }))),
      http.put('*/api/v1/planning/PAY-1100/detail/function-order', async ({ request }) => {
        const body = await request.json() as { refs: string[] };
        sent.push(body);
        await new Promise<void>((r) => { release = r; });
        const at = (l: (typeof all)[number]) => { const i = body.refs.indexOf(l.row_id === 1 ? '1:create' : l.ref); return i < 0 ? null : i; };
        return HttpResponse.json(detailView({ lines: all.map((l) => ({ ...l, function_order: at(l) })) }));
      }),
    );
    renderApp('/planning/detail?anken=PAY-1100');
    await screen.findByRole('row', { name: 'Function Refund' });
    const matrix = screen.getByRole('region', { name: 'Detail plan matrix' });
    const shownOrder = () => within(matrix).getAllByRole('group', { name: /^Order of / }).map((x) => x.getAttribute('aria-label')?.slice(9));
    expect(shownOrder()).toEqual(['Login', 'Refund', 'Export']); // Run is alone in its sub-phase: nothing to order
    expect((screen.getByRole('button', { name: 'Move Login up' }) as HTMLButtonElement).disabled).toBe(true);

    const data = { setData: () => {}, setDragImage: () => {}, effectAllowed: '', dropEffect: '' };
    const grip = within(screen.getByRole('group', { name: 'Order of Login' })).getByTitle('Drag to move it in its sub-phase');
    fireEvent.dragStart(grip, { dataTransfer: data });
    const run = screen.getByRole('row', { name: '[PAY] Run' });
    expect(fireEvent.dragOver(run, { dataTransfer: data })).toBe(true); // another sub-phase: no drop
    expect(matrix.querySelector('[data-drop]')).toBeNull();
    const step = screen.getByRole('row', { name: '[PAY] Refund – Create' });
    expect(fireEvent.dragEnter(step, { dataTransfer: data })).toBe(false); // anywhere on Refund's rows, from the moment it comes there
    expect(fireEvent.dragOver(step, { dataTransfer: data })).toBe(false);
    expect(step.getAttribute('data-drop')).toBe('after');
    fireEvent.drop(step, { dataTransfer: data });
    expect(matrix.querySelector('[data-drop], [data-dragging]')).toBeNull();
    await waitFor(() => expect(sent).toEqual([{ refs: ['PAY-1201', '1:create', 'PAY-1203', 'PAY-1202'] }])); // the hidden one too
    await waitFor(() => expect(shownOrder()).toEqual(['Refund', 'Login', 'Export'])); // at once, before the answer
    release();

    fireEvent.click(screen.getByRole('button', { name: 'Move Export up' })); // past Login, whatever is hidden between
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1].refs).toEqual(['PAY-1201', 'PAY-1202', '1:create', 'PAY-1203']);
    release();
    await waitFor(() => expect(shownOrder()).toEqual(['Refund', 'Export', 'Login']));
  });

  it('pushes only the picked functions and steps', async () => {
    const sent: unknown[] = [];
    onboarding({ step: 5 });
    members();
    server.use(
      http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView())),
      http.post('*/api/v1/planning/PAY-1100/detail/push/preview', async ({ request }) => { sent.push(await request.json()); return HttpResponse.json({ updates: [], creates: [], revision: 'reviewed' }); }),
    );
    renderApp('/planning/detail?anken=PAY-1100');
    fireEvent.click(await screen.findByLabelText('Pick [PAY] Login – BAL Review'));
    fireEvent.click(screen.getByLabelText('Pick Run'));
    const bar = screen.getByRole('group', { name: 'Picked functions and steps' });
    expect(within(bar).getByText('1 function, 1 step selected')).toBeTruthy();
    fireEvent.click(within(bar).getByRole('button', { name: 'Push' }));
    await waitFor(() => expect(sent).toEqual([{ refs: ['1:balr', '2'], force: false }]));
    expect(await screen.findByRole('dialog', { name: 'Push review' })).toBeTruthy();
  });

  it('opens a sub-task in Jira in the ticket panel', async () => {
    onboarding({ step: 5 });
    members();
    server.use(http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView({ lines: [...LINES, REFUND] }))));
    const { router } = renderApp('/planning/detail?anken=PAY-1100');
    fireEvent.click(await screen.findByRole('button', { name: 'Open PAY-1201' }));
    await waitFor(() => expect((router.state.location.search as { ticket?: string }).ticket).toBe('PAY-1201'));
    expect(screen.queryByRole('button', { name: /^Open New/ })).toBeNull(); // not in Jira yet: nothing to open
  });

  it('shows a done sub-task as Done: only its days can change, those before the open lines too', async () => {
    const sent: unknown[] = [];
    onboarding({ step: 5 });
    members();
    const done = { ...REFUND, closed: true, cells: [{ day: '2026-09-28', hours: 3, auto: false }] };
    const view = detailView({ lines: [...LINES, done], window_done: ['2026-09-28', '2026-09-29', ...WINDOW] });
    server.use(
      http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(view)),
      http.put('*/api/v1/planning/PAY-1100/detail/cells', async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json({ ...view, lines: [...LINES, { ...done, cells: [...done.cells, { day: '2026-09-29', hours: 2, auto: false }] }] });
      }),
    );
    const { router } = renderApp('/planning/detail?anken=PAY-1100');
    await screen.findByRole('row', { name: '[PAY] Login – Create' });
    expect(screen.queryByRole('row', { name: '[PAY] Refund – Create' })).toBeNull(); // Done: hidden until asked for
    expect(screen.queryByRole('columnheader', { name: '2026-09-28' })).toBeNull(); // its days too
    fireEvent.click(screen.getByRole('button', { name: 'More filters' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show done (1)' }));
    const row = await screen.findByRole('row', { name: '[PAY] Refund – Create' });
    expect((router.state.location.search as { done?: boolean }).done).toBe(true); // kept in the URL
    expect(within(row).getByText('Done')).toBeTruthy();
    expect(within(row).queryByRole('combobox')).toBeNull(); // its PIC cannot be picked
    expect(within(row).queryByRole('checkbox')).toBeNull(); // nor the line picked to shift or push
    expect(shown(screen.getByLabelText('[PAY] Refund – Create 2026-09-28'))).toBe('3');
    const box = cellInput('[PAY] Refund – Create 2026-09-29');
    fireEvent.change(box, { target: { value: '2' } });
    fireEvent.blur(box);
    await waitFor(() => expect(sent).toEqual([{ cells: [{ ref: 'PAY-1201', day: '2026-09-29', hours: 2 }] }]));
    expect(within(row).queryByText('Not pushed')).toBeNull(); // saved at once: nothing waits for the push
  });

  it('marks the steps of a cancelled function and leaves their hours out of the sums', async () => {
    const gone = mline('PAY-1201', null, 'create', '[PAY] Refund – Create', 8, { issue_key: 'PAY-1201', function: 'Refund', closed: true, cancelled: true });
    server.use(http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView({ lines: [...LINES, gone] }))));
    renderApp('/planning/detail?anken=PAY-1100');
    await screen.findByRole('row', { name: '[PAY] Login – Create' });
    const foot = () => document.querySelector('tfoot')!.textContent;
    const before = foot();
    fireEvent.click(screen.getByRole('button', { name: 'More filters' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show done (1)' }));
    const row = await screen.findByRole('row', { name: '[PAY] Refund – Create' });
    expect(within(row).getByText('Cancel')).toBeTruthy();
    expect(within(row).queryByText('Done')).toBeNull();
    expect(foot()).toBe(before);
  });

  it('deletes a removed step for good next to its Restore', async () => {
    const sent: string[] = [];
    onboarding({ step: 5 });
    members();
    const view = detailView({ lines: [LINES[0], mline('1:balr', 1, 'balr', '[PAY] Login – BAL Review', 2, { removed: true }), LINES[2]] });
    server.use(
      http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(view)),
      http.delete('*/api/v1/planning/PAY-1100/detail/step', ({ request }) => {
        sent.push(new URL(request.url).search);
        return HttpResponse.json(detailView({ lines: [LINES[0], LINES[2]] }));
      }),
    );
    renderApp('/planning/detail?anken=PAY-1100');
    expect(await screen.findByRole('button', { name: 'Restore [PAY] Login – BAL Review' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete [PAY] Login – Create' })).toBeNull(); // removed first, then deleted
    fireEvent.click(screen.getByRole('button', { name: 'Delete [PAY] Login – BAL Review' }));
    await waitFor(() => expect(sent).toEqual(['?row_id=1&step=balr']));
    await waitFor(() => expect(screen.queryByRole('row', { name: '[PAY] Login – BAL Review' })).toBeNull());
  });

  it('marks each problem on its cell and each warning on its day, with what is wrong on hover', async () => {
    onboarding({ step: 5 });
    members();
    server.use(http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView({ ...planned,
      issues: [
        { row_id: 1, ref: null, field: 'pic_ba', message: 'Row 1 (Login): pick a BA', detail: 'pick a BA' },
        { row_id: 1, ref: null, field: 'task', message: 'Row 1 (Login): choose a Task', detail: 'choose a Task' },
        { row_id: null, ref: '1:create', field: 'not_yet', message: '[PAY] Login – Create: 8h not planned yet', detail: '8h not planned yet' },
      ],
      over_day: [{ member_id: 'an', date: '2026-10-12', planned_h: 9, limit_h: 8 }] }))));
    renderApp('/planning/detail?anken=PAY-1100');
    const create = await screen.findByRole('row', { name: '[PAY] Login – Create' });
    const pic = within(create).getByLabelText('PIC, [PAY] Login – Create').closest('td') as HTMLElement;
    expect(pic.className).toContain('pm-bad');
    expect(within(pic).getByRole('img', { name: 'Invalid: Row 1 (Login): pick a BA' })).toBeTruthy();
    const notYet = within(create).getByLabelText('Not yet plan, [PAY] Login – Create');
    expect(notYet.className).toContain('pm-bad');
    const mark = within(notYet).getByRole('img', { name: 'Invalid: [PAY] Login – Create: 8h not planned yet' });
    fireEvent.mouseEnter(mark);
    expect(screen.getByRole('tooltip').textContent).toBe('[PAY] Login – Create: 8h not planned yet');
    expect(within(screen.getByRole('row', { name: '[PAY] Login – BAL Review' })).getByLabelText('PIC, [PAY] Login – BAL Review').closest('td')?.className)
      .not.toContain('pm-bad'); // the BAL's slot is fine
    expect(within(screen.getByRole('row', { name: 'Function Login' })).getByRole('img', { name: 'Invalid: Row 1 (Login): choose a Task' })).toBeTruthy();
    const day = within(screen.getByRole('row', { name: '[PAY] Run' })).getByLabelText('[PAY] Run 2026-10-12').closest('td') as HTMLElement;
    expect(day.className).toContain('warn'); // An is over the day's allocation
    expect(within(day).getByRole('img', { name: /^Warning: An: 9\.00h on 10\/12 on every anken, above the/ })).toBeTruthy();
  });

  it('types hours into a day and sends them when the cell is left', async () => {
    const sent: unknown[] = [];
    onboarding({ step: 5 });
    members();
    server.use(
      http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView())),
      http.put('*/api/v1/planning/PAY-1100/detail/cells', async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json(detailView({ lines: [...LINES.slice(0, 2),
          run({ planned_h: 8, not_yet_h: 8, start: '2026-10-12', end: '2026-10-12', cells: [{ day: '2026-10-12', hours: 8, auto: false }] })] }));
      }),
    );
    renderApp('/planning/detail?anken=PAY-1100&cols=true');
    const cell = await findCell('[PAY] Run 2026-10-12');
    expect(within(screen.getByRole('row', { name: '[PAY] Run' })).getByLabelText('Not yet plan, [PAY] Run').textContent).toBe('16.00');
    fireEvent.change(cell, { target: { value: '8' } });
    expect(sent).toEqual([]); // not while it is typed
    expect(cell.value).toBe('8');
    fireEvent.blur(cell);
    await waitFor(() => expect(sent).toEqual([{ cells: [{ ref: '2', day: '2026-10-12', hours: 8 }] }]));
    const row = screen.getByRole('row', { name: '[PAY] Run' });
    await waitFor(() => expect(within(row).getByLabelText('Not yet plan, [PAY] Run').textContent).toBe('8.00'));
    expect(within(row).getByLabelText('Start, [PAY] Run').textContent).toBe('10/12');
    expect(shown(screen.getByLabelText('[PAY] Run 2026-10-12'))).toBe('8');
    const next = cellInput('[PAY] Run 2026-10-13');
    fireEvent.change(next, { target: { value: '' } });
    fireEvent.keyDown(next, { key: 'Enter' });
    fireEvent.blur(next); // nothing changed: nothing sent
    expect(sent).toHaveLength(1);
  });

  it('renders again only the line whose plan changed', async () => {
    const sent: unknown[] = [];
    onboarding({ step: 5 });
    members();
    server.use(
      http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView())),
      http.put('*/api/v1/planning/PAY-1100/detail/cells', async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json(detailView({ lines: [...LINES.slice(0, 2),
          run({ planned_h: 8, not_yet_h: 8, cells: [{ day: '2026-10-12', hours: 8, auto: false }] })] }));
      }),
    );
    renderApp('/planning/detail?anken=PAY-1100');
    await screen.findByLabelText('[PAY] Run 2026-10-12');
    await new Promise((r) => setTimeout(r, 100)); // everything the screen reads has come
    const login = renders.get('1:create') ?? 0;
    const runs = renders.get('2') ?? 0;
    expect(login).toBeGreaterThan(0);
    const cell = cellInput('[PAY] Run 2026-10-12');
    fireEvent.change(cell, { target: { value: '8' } });
    fireEvent.blur(cell);
    await waitFor(() => expect(sent).toHaveLength(1));
    await waitFor(() => expect(within(screen.getByRole('row', { name: '[PAY] Run' })).getByLabelText('Not yet plan, [PAY] Run').textContent).toBe('8.00'));
    await new Promise((r) => setTimeout(r, 100)); // the plan that follows has come back
    expect(renders.get('2')).toBeGreaterThan(runs);
    expect(renders.get('1:create')).toBe(login); // Login's lines did not change
  });

  it('has one box in the matrix, the day cell being typed', async () => {
    onboarding({ step: 5 });
    members();
    server.use(http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView())));
    renderApp('/planning/detail?anken=PAY-1100');
    const cell = await screen.findByLabelText('[PAY] Run 2026-10-12');
    const boxes = () => document.querySelectorAll('.pm-table .pm-cell input');
    expect(boxes()).toHaveLength(0);
    expect(cell.getAttribute('role')).toBe('button');
    fireEvent.focus(cell);
    expect(boxes()).toHaveLength(1);
    expect(document.activeElement).toBe(screen.getByLabelText('[PAY] Run 2026-10-12'));
    fireEvent.blur(document.activeElement as HTMLElement);
    expect(boxes()).toHaveLength(0);
  });

  it('sends a cell when the next one takes the focus, as Tab does, and types in the next', async () => {
    const sent: unknown[] = [];
    onboarding({ step: 5 });
    members();
    server.use(
      http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView())),
      http.put('*/api/v1/planning/PAY-1100/detail/cells', async ({ request }) => { sent.push(await request.json()); return HttpResponse.json(detailView()); }),
    );
    renderApp('/planning/detail?anken=PAY-1100');
    const cell = await findCell('[PAY] Run 2026-10-12');
    fireEvent.change(cell, { target: { value: '8' } });
    act(() => (screen.getByLabelText('[PAY] Run 2026-10-13') as HTMLElement).focus());
    await waitFor(() => expect(sent).toEqual([{ cells: [{ ref: '2', day: '2026-10-12', hours: 8 }] }]));
    const next = screen.getByLabelText('[PAY] Run 2026-10-13');
    expect(next.tagName).toBe('INPUT');
    expect(document.activeElement).toBe(next);
  });

  it('plans the past days of a Jira line too and shows the hours logged', async () => {
    onboarding({ step: 5 });
    members();
    server.use(http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView({ lines: [...LINES, { ...REFUND, pending: true }] }))));
    renderApp('/planning/detail?anken=PAY-1100');
    const row = await screen.findByRole('row', { name: '[PAY] Refund – Create' });
    expect(shown(screen.getByLabelText('[PAY] Refund – Create 2026-10-06'))).toBe('1'); // a past day: its plan, editable
    const past = row.querySelector('[data-day="2026-10-06"]') as HTMLElement;
    expect(within(past).getByText('1.5h')).toBeTruthy(); // the hours logged
    expect(screen.getByLabelText('[PAY] Refund – Create 2026-10-07')).toBeTruthy(); // today stays open: a locked day has no box
    expect(shown(screen.getByLabelText('[PAY] Refund – Create 2026-10-08'))).toBe('2');
    expect(within(row).getByText('Not pushed')).toBeTruthy();
    expect(within(row).queryByText('PAY-1201')).toBeNull(); // only the name shows
    expect(within(row).getByRole('button', { name: 'Open PAY-1201' })).toBeTruthy(); // the name opens the sub-task
  });

  it('names a PIC outside the anken and marks only a real Not yet of an open line', async () => {
    onboarding({ step: 5 });
    members();
    server.use(http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView({ lines: [LINES[0], LINES[1], run({ not_yet_h: 0.01 }),
      { ...REFUND, pic_id: 'binh', closed: true, not_yet_h: -2 },
      { ...REFUND, ref: 'PAY-1202', issue_key: 'PAY-1202', summary: '[PAY] Refund – BAL Review', step: 'balr', pic_id: 'dung' }] }))));
    renderApp('/planning/detail?anken=PAY-1100');
    fireEvent.click(await screen.findByRole('button', { name: 'More filters' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show done (1)' }));
    const closed = await screen.findByRole('row', { name: '[PAY] Refund – Create' });
    expect(within(closed).getByLabelText('PIC, [PAY] Refund – Create').textContent).toBe('Bình'); // by name, though not in the anken
    const pic = screen.getByLabelText('PIC, [PAY] Refund – BAL Review') as HTMLSelectElement;
    expect([...pic.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['An', 'Minh', 'Dũng']); // the anken's members, and who has it
    const left = (summary: string) => screen.getByLabelText(`Not yet plan, ${summary}`).getAttribute('data-left');
    expect(left('[PAY] Login – Create')).toBe('true'); // 8h left
    expect(left('[PAY] Run')).toBeNull(); // a hundredth is planned enough, as the push sees it
    expect(left('[PAY] Refund – Create')).toBeNull(); // Closed: done
  });

  it('changes the PIC of a Jira line; its Plan Estimation is changed in Jira', async () => {
    const sent: unknown[] = [];
    onboarding({ step: 5 });
    members();
    const view = detailView({ lines: [...LINES, REFUND] });
    server.use(
      http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(view)),
      http.put('*/api/v1/planning/PAY-1100/detail/jira/PAY-1201', async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json(view);
      }),
    );
    renderApp('/planning/detail?anken=PAY-1100');
    const total = await screen.findByLabelText('Plan Estimation, [PAY] Refund – Create');
    expect(total.tagName).toBe('SPAN'); // the Original Estimate: not typed here
    expect(total.textContent).toBe('3.00');
    const pic = screen.getByLabelText('PIC, [PAY] Refund – Create') as HTMLSelectElement;
    expect(pic.value).toBe('an');
    expect([...pic.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['An', 'Minh']); // the anken's members
    fireEvent.change(pic, { target: { value: 'minh' } });
    await waitFor(() => expect(sent).toEqual([{ total_h: null, pic_id: 'minh' }]));
  });

  it('marks a step out of order and blocks the push', async () => {
    onboarding({ step: 5 });
    members();
    server.use(http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView({
      lines: [LINES[0], { ...LINES[1], out_of_order: true, cells: [{ day: '2026-10-08', hours: 2, auto: false }] }, LINES[2]],
      push_blockers: ['[PAY] Login – BAL Review: starts before the step before it ends'],
      issues: [{ row_id: null, ref: '1:balr', field: 'order', message: '[PAY] Login – BAL Review: starts before the step before it ends', detail: 'starts before the step before it ends' }],
    }))));
    renderApp('/planning/detail?anken=PAY-1100');
    const row = await screen.findByRole('row', { name: '[PAY] Login – BAL Review' });
    expect(row.getAttribute('data-out-of-order')).toBe('true');
    const cell = within(row).getByLabelText('[PAY] Login – BAL Review 2026-10-08').closest('td');
    expect(cell?.getAttribute('data-out-of-order')).toBe('true');
    expect(cell?.classList.contains('red')).toBe(true); // a line the push sends: it stops the push
    expect(cell?.querySelector('.pm-ord')).toBeTruthy(); // an icon besides the tint
    expect(screen.getByRole('row', { name: '[PAY] Run' }).getAttribute('data-out-of-order')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Review push' }));
    const table = await screen.findByRole('dialog', { name: 'Before the push' });
    expect(within(table).getByLabelText('X: starts before the step before it ends')).toBeTruthy();
    fireEvent.click(within(table).getByRole('button', { name: /Login – BAL Review/ })); // goes to the line on the plan
    expect(screen.queryByRole('dialog', { name: 'Before the push' })).toBeNull();
  });

  it('marks Jira’s plan out of order in amber when the push does not send it, red when it does', async () => {
    onboarding({ step: 5 });
    members();
    const msg = '[PAY] Refund – Create: starts before the step before it ends';
    server.use(http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView({
      lines: [...LINES.slice(0, 2), { ...REFUND, out_of_order: true }],
      issues: [{ row_id: null, ref: 'PAY-1201', field: 'order', message: msg, detail: 'starts before the step before it ends' }],
    }))));
    renderApp('/planning/detail?anken=PAY-1100');
    const row = await screen.findByRole('row', { name: '[PAY] Refund – Create' });
    const cell = row.querySelector('td[data-day="2026-10-08"]');
    expect(cell?.classList.contains('amber')).toBe(true); // a sub-task in Jira with nothing changed here: the push goes ahead
    expect(cell?.classList.contains('red')).toBe(false);
    expect(cell?.querySelector('.pm-ord')).toBeTruthy();
    expect(cell?.getAttribute('title')).toMatch(/the push goes ahead/);
    const info = screen.getByRole('button', { name: 'How to read the plan' });
    fireEvent.focus(info); // the keyboard opens the key too
    expect(info.getAttribute('aria-expanded')).toBe('true');
    const tip = screen.getByRole('tooltip'); // drawn on body, so no card covers it
    expect(info.getAttribute('aria-describedby')).toBe(tip.id);
    expect(tip.textContent).toMatch(/A warning: the push goes ahead/);
  });

  it('sends a write after the cell saved before it, not alongside it', async () => {
    const order: string[] = [];
    let release = () => {};
    onboarding({ step: 5 });
    members();
    server.use(
      http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView())),
      http.put('*/api/v1/planning/PAY-1100/detail/cells', async () => {
        order.push('cells');
        if (order.length > 1) return HttpResponse.json(detailView());
        await new Promise<void>((r) => { release = r; });
        order.push('cells done');
        return HttpResponse.json(detailView());
      }),
      http.post('*/api/v1/planning/PAY-1100/detail/versions', () => { order.push('version'); return HttpResponse.json(detailView()); }),
    );
    renderApp('/planning/detail?anken=PAY-1100');
    const cell = await findCell('[PAY] Run 2026-10-12');
    fireEvent.change(cell, { target: { value: '8' } });
    fireEvent.blur(cell);
    await waitFor(() => expect(order).toEqual(['cells']));
    const next = cellInput('[PAY] Run 2026-10-13'); // typed while the first cell is being saved
    fireEvent.change(next, { target: { value: '4' } });
    fireEvent.blur(next);
    fireEvent.click(screen.getByRole('button', { name: 'Save version' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save version' });
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'Kick-off' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save version' }));
    await new Promise((r) => setTimeout(r, 100));
    expect(order).toEqual(['cells']); // the version waits for the cell
    release();
    // the cell typed before the version goes before it
    await waitFor(() => expect(order).toEqual(['cells', 'cells done', 'cells', 'version']));
  });

  it('sends the cells typed while a write is in flight in one request', async () => {
    const sent: unknown[] = [];
    let release = () => {};
    onboarding({ step: 5 });
    members();
    server.use(
      http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView())),
      http.put('*/api/v1/planning/PAY-1100/detail/cells', async ({ request }) => {
        sent.push(await request.json());
        if (sent.length === 1) await new Promise<void>((r) => { release = r; });
        return HttpResponse.json(detailView());
      }),
    );
    renderApp('/planning/detail?anken=PAY-1100');
    const type = (day: string, value: string) => {
      const c = cellInput(`[PAY] Run ${day}`);
      fireEvent.change(c, { target: { value } });
      fireEvent.blur(c);
    };
    await screen.findByLabelText('[PAY] Run 2026-10-12');
    type('2026-10-12', '8');
    await waitFor(() => expect(sent).toHaveLength(1));
    type('2026-10-13', '4');
    type('2026-10-13', '2'); // the same day again: only the last goes
    type('2026-10-14', '1');
    release();
    await waitFor(() => expect(sent).toEqual([{ cells: [{ ref: '2', day: '2026-10-12', hours: 8 }] },
      { cells: [{ ref: '2', day: '2026-10-13', hours: 2 }, { ref: '2', day: '2026-10-14', hours: 1 }] }]));
    await new Promise((r) => setTimeout(r, 50));
    expect(sent).toHaveLength(2);
  });

  it('shows the typed hours at once, before the plan comes back', async () => {
    let release = () => {};
    onboarding({ step: 5 });
    members();
    server.use(
      http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView())),
      http.put('*/api/v1/planning/PAY-1100/detail/cells', async () => {
        await new Promise<void>((r) => { release = r; });
        return HttpResponse.json(detailView());
      }),
    );
    renderApp('/planning/detail?anken=PAY-1100&cols=true');
    const cell = await findCell('[PAY] Run 2026-10-12');
    fireEvent.change(cell, { target: { value: '8' } });
    fireEvent.blur(cell);
    const row = screen.getByRole('row', { name: '[PAY] Run' });
    await waitFor(() => expect(within(row).getByLabelText('Planned, [PAY] Run').textContent).toBe('8.00'));
    expect(within(row).getByLabelText('Not yet plan, [PAY] Run').textContent).toBe('8.00');
    const foot = document.querySelector('tr.pm-foot') as HTMLElement;
    expect(foot.children[8 + WINDOW.indexOf('2026-10-12')].textContent).toBe('8.00'); // the total of the day
    release();
  });

  it('puts the figures back when the write is refused', async () => {
    onboarding({ step: 5 });
    members();
    server.use(
      http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView())),
      http.put('*/api/v1/planning/PAY-1100/detail/cells', () => HttpResponse.json(
        { code: 'invalid', detail: 'At most 24 hours a day', errors: [] }, { status: 400, headers: { 'Content-Type': 'application/problem+json' } })),
    );
    renderApp('/planning/detail?anken=PAY-1100&cols=true');
    const cell = await findCell('[PAY] Run 2026-10-12');
    fireEvent.change(cell, { target: { value: '30' } });
    fireEvent.blur(cell);
    expect(await screen.findByText('At most 24 hours a day')).toBeTruthy();
    const row = screen.getByRole('row', { name: '[PAY] Run' });
    await waitFor(() => expect(within(row).getByLabelText('Planned, [PAY] Run').textContent).toBe('0.00'));
    expect(within(row).getByLabelText('Not yet plan, [PAY] Run').textContent).toBe('16.00');
  });

  it('keeps hours typed again while the earlier ones are being saved', async () => {
    const sent: unknown[] = [];
    let release = () => {};
    onboarding({ step: 5 });
    members();
    server.use(
      http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView())),
      http.put('*/api/v1/planning/PAY-1100/detail/cells', async ({ request }) => {
        const b = await request.json() as { cells: { hours: number }[] };
        sent.push(b);
        if (sent.length === 1) await new Promise<void>((r) => { release = r; });
        return HttpResponse.json(detailView({ lines: [...LINES.slice(0, 2), run({ cells: [{ day: '2026-10-12', hours: b.cells[0].hours, auto: false }] })] }));
      }),
    );
    renderApp('/planning/detail?anken=PAY-1100');
    const cell = await findCell('[PAY] Run 2026-10-12');
    fireEvent.change(cell, { target: { value: '8' } });
    fireEvent.blur(cell);
    await waitFor(() => expect(sent).toHaveLength(1));
    const again = cellInput('[PAY] Run 2026-10-12');
    fireEvent.change(again, { target: { value: '6' } }); // typed again before the 8 is saved
    release();
    await waitFor(() => expect(shown(screen.getByLabelText('[PAY] Run 2026-10-12'))).toBe('6'));
    await new Promise((r) => setTimeout(r, 50));
    expect(again.value).toBe('6'); // the answer to the 8 does not wipe the 6
    fireEvent.blur(again);
    await waitFor(() => expect(sent).toEqual([{ cells: [{ ref: '2', day: '2026-10-12', hours: 8 }] }, { cells: [{ ref: '2', day: '2026-10-12', hours: 6 }] }]));
  });

  it('can clear the plan when every line is removed', async () => {
    onboarding({ step: 5 });
    members();
    server.use(http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView({ lines: LINES.map((l) => ({ ...l, removed: true })) }))));
    renderApp('/planning/detail?anken=PAY-1100');
    fireEvent.click(await screen.findByRole('button', { name: 'More' }));
    expect(screen.getByRole('menuitem', { name: 'Clear all' })).toBeTruthy(); // brings the removed lines back
  });

  it('shows only the days from From to To, opened at the first of them', async () => {
    onboarding({ step: 5 });
    members();
    server.use(http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView())));
    const { container } = renderApp('/planning/detail?anken=PAY-1100');
    await screen.findByRole('button', { name: 'Review push' });
    const sc = container.querySelector('.pm-scroll') as HTMLDivElement;
    sc.scrollLeft = 300; // where today put it
    fireEvent.click(screen.getByRole('button', { name: /More filters/ }));
    const from = screen.getByLabelText('From');
    fireEvent.change(from, { target: { value: '2026/10/08' } });
    fireEvent.blur(from);
    await waitFor(() => expect([...sc.querySelectorAll('thead th')].some((th) => th.textContent?.includes('10/07'))).toBe(false));
    expect([...sc.querySelectorAll('thead th')].some((th) => th.textContent?.includes('10/08'))).toBe(true);
    expect(sc.scrollLeft).toBe(0);
  });

  it('opens the days after the plan up to a later To, to plan on', async () => {
    const sent: unknown[] = [];
    onboarding({ step: 5 });
    members();
    const view = detailView(planned);
    server.use(
      http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(view)),
      http.put('*/api/v1/planning/PAY-1100/detail/cells', async ({ request }) => { sent.push(await request.json()); return HttpResponse.json(view); }),
    );
    renderApp('/planning/detail?anken=PAY-1100');
    await screen.findByRole('row', { name: '[PAY] Login – Create' });
    const heads = () => within(screen.getByRole('region', { name: 'Detail plan matrix' })).getAllByRole('columnheader').map((h) => h.getAttribute('aria-label')).filter((l) => l?.startsWith('2026-'));
    expect(heads()).toEqual(WINDOW);
    fireEvent.click(screen.getByRole('button', { name: 'More filters' }));
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026/10/16' } });
    expect(heads()).toEqual([...WINDOW, '2026-10-15', '2026-10-16']);
    const box = cellInput('[PAY] Login – Create 2026-10-16');
    fireEvent.change(box, { target: { value: '3' } });
    fireEvent.blur(box);
    await waitFor(() => expect(sent).toEqual([{ cells: [{ ref: '1:create', day: '2026-10-16', hours: 3 }] }]));
    // a From after the plan's days goes with the To that opened them: some days always show
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026/10/15' } });
    expect(heads()).toEqual(['2026-10-15', '2026-10-16']);
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '' } });
    expect(heads()).toEqual(WINDOW);
    // no later than the last day that can be typed on
    const to = screen.getByLabelText('To');
    fireEvent.change(to, { target: { value: '2026/10/20' } });
    fireEvent.blur(to);
    expect(heads()).toEqual(WINDOW);
  });

  it('keeps More filters open while a day is picked on the calendar', async () => {
    onboarding({ step: 5 });
    members();
    server.use(http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView())));
    renderApp('/planning/detail?anken=PAY-1100');
    fireEvent.click(await screen.findByRole('button', { name: /More filters/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Open calendar, From' }));
    const cal = screen.getByRole('dialog', { name: 'Choose date' });
    const day = within(cal).getByRole('button', { name: /October 8th, 2026/ });
    fireEvent.mouseDown(day); // the calendar is outside the menu on the page: this is not a click outside the menu
    fireEvent.click(day);
    const menu = screen.getByRole('group', { name: 'More filters' });
    expect((within(menu).getByLabelText('From') as HTMLInputElement).value).toBe('2026/10/08');
    fireEvent.mouseDown(document.body); // a click outside still closes it
    expect(screen.queryByRole('group', { name: 'More filters' })).toBeNull();
  });

  it('is ready to push lines not planned yet', async () => {
    onboarding({ step: 5 });
    members();
    server.use(http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView())));
    renderApp('/planning/detail?anken=PAY-1100');
    // nothing stands before the push: created without dates
    expect((await screen.findByRole('button', { name: 'Review push' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('auto allocates one phase from the start date entered and shows the plan that follows', async () => {
    const posts: unknown[] = [];
    onboarding({ step: 5 });
    members();
    server.use(
      http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView())),
      http.post('*/api/v1/planning/PAY-1100/detail/auto-allocate', async ({ request }) => {
        posts.push(await request.json());
        return HttpResponse.json(detailView({ rows: [{ ...LOGIN, ba_id: 'an' }, { ...RUN, ba_id: 'an' }], ...planned }));
      }),
    );
    renderApp('/planning/detail?anken=PAY-1100');
    fireEvent.click(await screen.findByRole('button', { name: 'Auto allocate' }));
    const dialog = await screen.findByRole('dialog', { name: 'Auto allocate' });
    expect((within(dialog).getByLabelText('Phase') as HTMLSelectElement).value).toBe('ITA');
    await waitFor(() => expect((within(dialog).getByLabelText('Start') as HTMLInputElement).value).toBe('2026/10/07')); // today
    fireEvent.change(within(dialog).getByLabelText('Start'), { target: { value: '2026/10/12' } });
    fireEvent.blur(within(dialog).getByLabelText('Start'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Auto allocate' }));
    await waitFor(() => expect(posts).toEqual([{ phase: 'ITA', start: '2026-10-12' }]));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Auto allocate' })).toBeNull());
    expect(shown(screen.getByLabelText('[PAY] Run 2026-10-12'))).toBe('8');
  });

  it('says before Auto allocate what the phase lacks, and where the plan stands above the effort', async () => {
    onboarding({ step: 5 });
    members();
    server.use(http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView({ ...planned,
      issues: [{ row_id: 1, ref: null, field: 'pic_ba', message: 'Row 1 (Login): pick a BA', detail: 'pick a BA' }],
      over_day: [{ member_id: 'an', date: '2026-10-12', planned_h: 9, limit_h: 8 }] }))));
    renderApp('/planning/detail?anken=PAY-1100');
    const status = await screen.findByRole('group', { name: 'Plan status' });
    expect(within(status).getByText('1 day above the working hours')).toBeTruthy();
    // a member's days above the working hours show only their lines
    fireEvent.click(within(status).getByRole('button', { name: 'An: 1 day above the working hours, show their lines' }));
    expect(screen.getByRole('button', { name: /^PIC/ }).textContent).toBe('PIC (1)');

    fireEvent.click(screen.getByRole('button', { name: 'Auto allocate' }));
    const dialog = await screen.findByRole('dialog', { name: 'Auto allocate' });
    expect(within(dialog).getByRole('note', { name: 'Needed first' }).textContent).toContain('Row 1 (Login): pick a BA');
    expect((within(dialog).getByRole('button', { name: 'Auto allocate' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    // the effort folds to its bar, and opens again
    const effort = screen.getByRole('region', { name: 'Effort per member per day' });
    fireEvent.click(within(effort).getByRole('button', { name: 'Fold the effort per member' }));
    await waitFor(() => expect(within(effort).queryByRole('table')).toBeNull());
    fireEvent.click(within(effort).getByRole('button', { name: 'Show the effort per member' }));
    await waitFor(() => expect(within(effort).getByRole('table')).toBeTruthy());
  });

  it('edits, removes and restores a line, and adds a function to the estimation', async () => {
    const steps: Record<string, unknown>[] = [];
    let added: Record<string, unknown> | null = null;
    onboarding({ step: 5 });
    members();
    server.use(
      http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView())),
      http.put('*/api/v1/planning/PAY-1100/detail/step', async ({ request }) => {
        const b = await request.json() as Record<string, unknown>;
        steps.push(b);
        return HttpResponse.json(detailView({ lines: LINES.map((l) => (l.ref === '1:balr' ? { ...l, removed: !!b.removed } : l)) }));
      }),
      http.post('*/api/v1/planning/PAY-1100/detail/functions', async ({ request }) => {
        added = await request.json() as Record<string, unknown>;
        return HttpResponse.json(detailView());
      }),
    );
    renderApp('/planning/detail?anken=PAY-1100');
    const effort = await screen.findByLabelText('Plan Estimation, [PAY] Login – BAL Review');
    fireEvent.change(effort, { target: { value: '3' } });
    fireEvent.blur(effort);
    await waitFor(() => expect(steps[0]).toEqual({ row_id: 1, step: 'balr', effort_h: 3, removed: false }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove [PAY] Login – BAL Review' }));
    const restore = await screen.findByRole('button', { name: 'Restore [PAY] Login – BAL Review' });
    // greyed, its days not editable
    expect(screen.getByRole('row', { name: '[PAY] Login – BAL Review' }).getAttribute('data-removed')).toBe('true');
    expect(screen.queryByLabelText('[PAY] Login – BAL Review 2026-10-12')).toBeNull();
    fireEvent.click(restore);
    await waitFor(() => expect(steps.map((b) => b.removed)).toEqual([false, true, false]));

    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Function' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add function' });
    // several functions of the Task, the steps shared; a row left empty is not added
    fireEvent.change(within(dialog).getByLabelText('Steps'), { target: { value: '3' } });
    fireEvent.change(within(dialog).getByLabelText('Function 1'), { target: { value: 'Export' } });
    fireEvent.change(within(dialog).getByLabelText('Create effort (h), function 1'), { target: { value: '6' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add another function' }));
    fireEvent.change(within(dialog).getByLabelText('Function 2'), { target: { value: ' Import ' } });
    expect((within(dialog).getByRole('button', { name: 'Add 2 functions' }) as HTMLButtonElement).disabled).toBe(true); // no effort yet
    fireEvent.change(within(dialog).getByLabelText('Create effort (h), function 2'), { target: { value: '2.5' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add another function' }));
    expect(within(dialog).getByText('2 functions · 8.50h Create effort')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add 2 functions' }));
    await waitFor(() => expect(added).toEqual({ task_key: 'PAY-1102', steps: 3,
      functions: [{ function_name: 'Export', create_effort_h: 6 }, { function_name: 'Import', create_effort_h: 2.5 }] }));
  });

  it('imports a filled template: shows what changes and what is wrong, then applies the good lines', async () => {
    let applied: { lines: Record<string, unknown>[] } | null = null;
    onboarding({ step: 5 });
    members();
    const imported = [
      { line: 2, ref: '1:create', function: 'Login', step: 'create', ba_id: 'minh', bal_id: null, jm_id: null, effort_h: 10, cells: {},
        changes: [{ field: 'ba', before: 'an', after: 'minh' }, { field: 'effort_h', before: '8', after: '10' }], errors: [] },
      { line: 3, ref: '1:balr', function: 'Login', step: 'balr', ba_id: null, bal_id: null, jm_id: null, effort_h: 2, cells: {},
        changes: [], errors: [] },
      { line: 4, ref: '2', function: 'Run', step: null, ba_id: null, bal_id: null, jm_id: null, effort_h: 16, cells: { '2026-10-12': 0, '2026-10-13': 8 },
        changes: [{ field: 'cells', before: '2026-10-12 8, 2026-10-13 0', after: '2026-10-12 0, 2026-10-13 8' }], errors: [] },
      { line: 5, ref: '9', function: 'Ghost', step: null, ba_id: null, bal_id: null, jm_id: null, effort_h: null, cells: {},
        changes: [], errors: ['9 is not a sub-task of the plan'] },
    ];
    server.use(
      http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView({ rows: [{ ...LOGIN, ba_id: 'an' }, RUN], ...planned }))),
      http.post('*/api/v1/planning/PAY-1100/detail/import/preview', () => HttpResponse.json(imported)),
      http.post('*/api/v1/planning/PAY-1100/detail/import', async ({ request }) => {
        applied = await request.json() as typeof applied;
        return HttpResponse.json(detailView({ rows: [{ ...LOGIN, ba_id: 'minh' }, RUN], ...planned }));
      }),
    );
    renderApp('/planning/detail?anken=PAY-1100');
    await screen.findByLabelText('PIC, [PAY] Login – Create');
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(screen.getByRole('menuitem', { name: 'Download template' })).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Import Excel / CSV' }));
    fireEvent.change(screen.getByLabelText('Import file'), { target: { files: [new File(['x'], 'plan.xlsx')] } });
    const dialog = await screen.findByRole('dialog', { name: 'Import the detail plan' });
    expect(within(dialog).getByRole('status').textContent).toBe('plan.xlsx: 2 lines to change · 1 unchanged · 1 with errors, left out');
    expect(within(dialog).getByText('Line 5 · Ghost: 9 is not a sub-task of the plan')).toBeTruthy();
    expect(within(dialog).getByText('Line 2 · Login · Create')).toBeTruthy();
    expect(within(dialog).getByText('BA An → Minh')).toBeTruthy();
    expect(within(dialog).getByText('Effort 8.00h → 10.00h')).toBeTruthy();
    expect(within(dialog).getByText('Hours 10/12 8.00h → 0.00h · 10/13 0.00h → 8.00h')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply 2 lines' }));
    await waitFor(() => expect(applied?.lines.map((l) => l.ref)).toEqual(['1:create', '2'])); // the unchanged and wrong lines stay out
    expect(applied!.lines[0]).toEqual({ ref: '1:create', ba_id: 'minh', bal_id: null, jm_id: null, effort_h: 10, cells: {} });
    expect(applied!.lines[1].cells).toEqual({ '2026-10-12': 0, '2026-10-13': 8 });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((screen.getByLabelText('PIC, [PAY] Login – Create') as HTMLSelectElement).value).toBe('minh');
  });

  it('warns about days above the working hours and pushes anyway', async () => {
    let allowed: string | null = 'not sent';
    onboarding({ step: 5 });
    members();
    server.use(
      http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView({
        ...planned, over_day: [{ member_id: 'an', date: '2026-10-13', planned_h: 9, limit_h: 8 }],
      }))),
      http.post('*/api/v1/planning/PAY-1100/detail/push/preview', ({ request }) => {
        allowed = new URL(request.url).searchParams.get('allow_over_day');
        return HttpResponse.json({ updates: [], creates: [], revision: 'reviewed' });
      }),
    );
    renderApp('/planning/detail?anken=PAY-1100');
    fireEvent.click(await screen.findByRole('button', { name: 'Review push' }));
    const dialog = await screen.findByRole('dialog', { name: 'Push review' }); // the warning shows in the review
    expect(allowed).toBeNull(); // nothing to confirm
    // grouped by member, each day a chip: planned / allocated, the sentence on hover
    const inReview = within(within(dialog).getByRole('note', { name: 'Days above the working hours' })).getByRole('listitem');
    expect(inReview.textContent).toBe('An10/13 9.00 / 8.00h');
    expect(within(inReview).getByTitle('An: 9.00h on 10/13 on every anken, above the 8.00h working hours')).toBeTruthy();
    expect(screen.queryByRole('alert', { name: 'Before the push' })).toBeNull(); // a warning, not a block
  });

  it('pushes the hours per day alone when Jira has nothing to change', async () => {
    let pushes = 0;
    onboarding({ step: 5 });
    members();
    const view = detailView({ rows: [{ ...LOGIN, pushed_at: '2026-10-07T09:00:00Z' }, { ...RUN, pushed_at: '2026-10-07T09:00:00Z' }],
      lines: [{ ...REFUND, pending: true }] });
    server.use(
      http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(view)),
      http.post('*/api/v1/planning/PAY-1100/detail/push/preview', () => HttpResponse.json({ updates: [], creates: [], revision: 'reviewed' })),
      http.post('*/api/v1/planning/PAY-1100/detail/push', () => { pushes++; return HttpResponse.json({ updated: [], created: {} }); }),
    );
    renderApp('/planning/detail?anken=PAY-1100');
    fireEvent.click(await screen.findByRole('button', { name: 'Review push' })); // a pending Jira line is something to push
    const review = await screen.findByRole('dialog', { name: 'Push review' });
    expect(within(review).getByText('Nothing changes in Jira')).toBeTruthy();
    fireEvent.click(within(review).getByRole('button', { name: 'Push to Jira' }));
    await waitFor(() => expect(pushes).toBe(1));
    expect(await screen.findByText('Pushed · the hours per day are kept here')).toBeTruthy();
  });


  it('plans an anken without its epic and waits for the epic to push', async () => {
    members();
    server.use(
      http.get('*/api/v1/onboarding/draft-1', () => HttpResponse.json({ ...DRAFT, step: 5 })),
      http.get('*/api/v1/planning/draft-1/detail', () => HttpResponse.json(detailView({ rows: [{ ...LOGIN, epic_key: 'draft-1' }], lines: LINES.slice(0, 2) }))),
    );
    renderApp('/planning/detail?anken=draft-1');
    expect(await screen.findByText(/Link the epic first/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Link epic' }).getAttribute('href')).toBe('/onboarding/draft-1/epic');
    expect(screen.queryByRole('button', { name: 'Review push' })).toBeNull();
    expect(await screen.findByLabelText('PIC, [PAY] Login – Create')).toBeTruthy(); // planned all the same
  });

  it('keeps a function in Jira under its own Task, apart from the same name under another Task', async () => {
    onboarding({ step: 5 });
    members();
    const jira = (key: string, task: string, step: string) => mline(key, null, step, `[PAY][${task}]_Book-Search_${step}`, 4,
      { issue_key: key, function: 'Book-Search', task_key: task === 'ITA Prepare' ? 'PAY-1102' : 'PAY-1103', subphase: task });
    server.use(http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView({ rows: [], lines: [
      jira('PAY-1301', 'ITA Prepare', 'create'), jira('PAY-1302', 'ITA Execute', 'create'), jira('PAY-1303', 'ITA Prepare', 'balr')] }))));
    renderApp('/planning/detail?anken=PAY-1100');
    const fns = await screen.findAllByRole('row', { name: 'Function Book-Search' });
    expect(fns).toHaveLength(2); // one per Task
    const rows = [...document.querySelectorAll('tr[aria-label]')].map((r) => r.getAttribute('aria-label'));
    const after = (label: string) => rows.indexOf(label);
    // ITA Prepare's function holds its two steps, ITA Execute's its one
    expect(after('[PAY][ITA Prepare]_Book-Search_balr')).toBeLessThan(after('[PAY][ITA Execute]_Book-Search_create'));
    expect(rows.filter((r) => r === 'Function Book-Search')).toHaveLength(2);
  });

  it('shows a function once when some of its steps are in Jira: Jira\'s, then the steps still to create', async () => {
    onboarding({ step: 5 });
    members();
    const jira = (key: string, step: string, summary: string) => mline(key, null, step, summary, 4,
      { issue_key: key, function: 'Login', subphase: 'Create test case', linked_row_id: 1 });
    const lines = [mline('1:fixb', 1, 'fixb', '[PAY] Login – Fix comment BAL', 2, { subphase: 'Create test case' }),
      jira('PAY-1302', 'balr', '[PAY] Login – BAL Review'), jira('PAY-1301', 'create', '[PAY] Login – Create')];
    server.use(http.get('*/api/v1/planning/PAY-1100/detail', () => HttpResponse.json(detailView({
      rows: [{ ...LOGIN, subphase: 'Create test case' }], lines }))));
    renderApp('/planning/detail?anken=PAY-1100');
    expect(await screen.findAllByRole('row', { name: 'Function Login' })).toHaveLength(1);
    const order = [...document.querySelectorAll('tr[aria-label]')].map((r) => r.getAttribute('aria-label'))
      .filter((l) => l?.startsWith('[PAY] Login'));
    expect(order).toEqual(['[PAY] Login – Create', '[PAY] Login – BAL Review', '[PAY] Login – Fix comment BAL']); // in step order
    expect(screen.queryByText('In Jira')).toBeNull(); // the function is the row's, with its steps in Jira inside
  });
});

