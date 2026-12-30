import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { renderApp, server } from './renderApp';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => { cleanup(); server.resetHandlers(); localStorage.clear(); });
afterAll(() => server.close());

const day = (date: string, plan: number, act: number | null) => ({ date, off: false, planned_h: 4, logged_h: 3, plan_remaining_h: plan, actual_remaining_h: act });
const chart = { estimate_h: 12, start: '2026-10-05', end: '2026-10-08', plan_remaining_h: 4, actual_remaining_h: 6,
  days: [day('2026-10-05', 12, 12), day('2026-10-06', 8, 9), day('2026-10-07', 4, 6), day('2026-10-08', 0, null)] };
const step = (key: string, s: string, status: string, extra: object = {}) => ({
  key, step: s, status, assignee_id: 'binh', planned_start: '2026-10-01', planned_end: '2026-10-02', late: false, late_days: 0, rounds: 0, with_jm: false, ...extra,
});
const ticket = (key: string, who: string, name = 'Requirement study', extra: object = {}) => ({
  key, name, assignee_id: who, status: 'C', planned_start: '2026-09-03', planned_end: '2026-09-04', late: false, late_days: 0, ...extra,
});
const task = (key: string, name: string, extra: object) => ({ key, name, state: 'current', pct: 40, closed: 2, total: 5, late: 0, unmatched: 0, functions: [], tickets: [], ...extra });
const done = (pre: string) => [step(`${pre}1`, 'create', 'C'), step(`${pre}2`, 'balr', 'C'), step(`${pre}3`, 'fixb', 'C')];

const progress = (pct: number, plan: number, act: number) => ({ pct, plan_remain_h: plan, actual_remain_h: act, diff_h: act - plan });

/** `kept`: whether the burndowns keep their progress; a snapshot captured before has it for the whole anken only. */
function content(date: string, note: string, kept = true) {
  return {
    epic: 'PAY-1100', title: 'Payment flow revision', date, pct: 62, plan_remain_h: 100, actual_remain_h: 106, diff_h: 6,
    burndowns: [{ phase: null, chart, progress: kept ? progress(62, 100, 106) : null },
      { phase: 'Implement_Coding', chart, progress: kept ? progress(48, 37.5, 40) : null }],
    groups: [
      { name: 'Prepare', state: 'done', pct: 100, closed: 9, total: 9, late: 0, sub_phases: [] }, // captured before Tasks were rolled up
      { name: 'Implement_Coding', state: 'current', pct: 48, closed: 20, total: 60, late: 1, sub_phases: [
        task('PAY-1102', 'Payment flow revision', { late: 1, functions: [
          { id: 'F03', name: 'Domestic card payment', ba_id: 'binh', steps: [
            step('PAY-1211', 'create', 'C'), step('PAY-1212', 'balr', 'C'), step('PAY-1213', 'fixb', 'W', { late: true, late_days: 2, rounds: 3 }),
            step('PAY-1214', 'jmr', 'N', { assignee_id: 'tanaka', with_jm: true }), null] },
          { id: 'F04', name: 'Refund', ba_id: 'an', steps: [
            ...done('PAY-122'), step('PAY-1224', 'jmr', 'W', { assignee_id: 'an' }), step('PAY-1225', 'fixj', 'W', { assignee_id: 'an', rounds: 1 })] },
          { id: 'F05', name: 'Installments', ba_id: 'an', steps: [
            ...done('PAY-123'), step('PAY-1234', 'jmr', 'W', { assignee_id: 'tanaka', with_jm: true, rounds: 2 }), step('PAY-1235', 'fixj', 'N', { planned_end: '2026-10-07' })] },
          { id: 'F06', name: 'Execute test case', ba_id: 'an', steps: [
            step('PAY-1241', 'create', 'C'), step('PAY-1242', 'balr', 'W'), step('PAY-1243', 'fixb', 'N', { planned_end: '2026-10-07' })] }] }),
        task('PAY-1300', 'Receipt screens', { functions: [
          { id: 'F07', name: 'Receipt screen', ba_id: 'binh', steps: [
            ...done('PAY-130'), step('PAY-1304', 'jmr', 'N', { assignee_id: 'tanaka', with_jm: true }), step('PAY-1305', 'fixj', 'N')] }] }),
        task('PAY-1160', 'Requirement study', { unmatched: 2, tickets: [ticket('PAY-1161', 'an'), ticket('PAY-1162', 'binh'),
          ticket('PAY-1163', 'an', 'Glossary', { status: 'W', planned_end: '2026-10-06', late: true, late_days: 1 })] }),
        task('PAY-1150', 'Design review', { state: 'done', pct: 100, closed: 1, total: 1, tickets: [ticket('PAY-1151', 'an', 'Design review')] }),
      ] },
    ],
    typed: [
      { type: 'qna', key: 'PAY-1171', summary: 'Q12 · Card limit per transaction', assignee_id: 'tanaka', with_jm: true, status: 'W', created: '2026-10-01', held_days: 4, closed_on: null, note },
      { type: 'qna', key: 'PAY-1173', summary: 'Q14 · OTP resend limit', assignee_id: 'an', with_jm: false, status: 'W', created: '2026-10-06', held_days: 1, closed_on: null, note: '' },
    ],
  };
}
const snapshots = [{ date: '2026-10-06', captured_at: '2026-10-06T18:00:00+07:00', captured_by: 'auto' }];
/** Today, live, with the anken's Daily phases. */
const live = (daily: string[]) => ({
  content: content('2026-10-07', 'Waiting for the card team'), live: true, captured_at: null, captured_by: null, today: '2026-10-07', auto_capture: '18:00', snapshots, daily_phases: daily,
});

describe('Daily Overview', () => {
  it('marks a cancelled function and leaves it out of the counts of its Task; the burndown says what was cancelled', async () => {
    const v = live([]);
    const coding = v.content.groups[1].sub_phases[1];
    // first by its dates, but a cancelled function comes last
    const gone = done('PAY-139').map((s) => ({ ...s, planned_start: '2026-09-01', planned_end: '2026-09-02' }));
    coding.functions = [{ id: 'F09', name: 'Voucher screen', ba_id: 'an', cancelled: true, steps: gone }, ...coding.functions.map((f) => Object.assign({}, f, { cancelled: false }))] as typeof coding.functions;
    const cancelled = { estimate_h: 6, functions: [{ key: 'PAY-1391', task: 'Receipt screens', function: 'Voucher screen', date: '2026-10-06', estimate_h: 6 }] };
    v.content.burndowns[0] = { ...v.content.burndowns[0], chart: { ...chart, cancelled, days: chart.days.map((d) => ({ ...d, before_cancel_h: d.plan_remaining_h + 6 })) } as typeof chart };
    server.use(http.get('*/api/v1/daily', () => HttpResponse.json(v)));
    renderApp('/daily?anken=PAY-1100');
    expect(await screen.findByText(/1 function cancelled · −6\.00h/)).toBeTruthy();
    expect(screen.getByText('Before cancel')).toBeTruthy();
    const card = screen.getByText('Receipt screens').closest<HTMLElement>('.do-acc')!;
    if (!within(card).queryByText('Voucher screen')) fireEvent.click(within(card).getByRole('button', { name: /Receipt screens/ }));
    const line = within(card).getByText('Voucher screen').closest<HTMLElement>('.do-row')!;
    expect(within(line).getByText('Cancel')).toBeTruthy();
    expect(line.classList.contains('cancel')).toBe(true); // a grey row
    const last = () => [...card.querySelectorAll('.do-row')].at(-1);
    expect(last()).toBe(line);
    fireEvent.click(within(card).getByRole('button', { name: /^Create · sort by start/ }));
    expect(last()?.textContent).toContain('Voucher screen'); // whatever the sort
    expect(within(line).getByText('Closed with no hours logged')).toBeTruthy();
    expect(within(line).queryByText('Done')).toBeNull();
    expect(within(line).queryByText(/finish/)).toBeNull();
    expect(within(card).getByRole('group', { name: 'Create: 1 of 1 done' })).toBeTruthy(); // the other function only
  });

  it('shows the live day: Process, burndown, the Tasks as cards, the issues; a phase filters them; a note is saved', async () => {
    const asked: (string | null)[] = [];
    let note: unknown;
    server.use(
      http.get('*/api/v1/daily', ({ request }) => {
        const date = new URL(request.url).searchParams.get('date');
        asked.push(date);
        return HttpResponse.json(date
          ? { content: content(date, 'Asked the card team', false), live: false, captured_at: snapshots[0].captured_at, captured_by: 'auto', today: '2026-10-07', auto_capture: '18:00', snapshots, daily_phases: [] }
          : live([]));
      }),
      http.put('*/api/v1/daily/notes/:key', async ({ request }) => { note = await request.json(); return HttpResponse.json({ key: 'PAY-1173', note: 'Send today' }); }),
    );
    const { router } = renderApp('/daily?anken=PAY-1100');
    expect(await screen.findByRole('heading', { name: 'Payment flow revision' })).toBeTruthy();
    expect(screen.getAllByText('62%').length).toBeGreaterThan(0);
    expect(screen.getByText('+6.00h')).toBeTruthy();
    expect(screen.getByText(/Live · not captured yet/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Capture' })).toBeTruthy();

    // Process: All phases, then each phase; All is picked
    const proc = screen.getByRole('region', { name: 'Process' });
    const hubs = within(proc).getAllByRole('button', { pressed: false }).concat(within(proc).getAllByRole('button', { pressed: true }));
    expect(hubs).toHaveLength(3);
    expect(within(proc).getByRole('button', { name: /All phases/ }).getAttribute('aria-pressed')).toBe('true');
    expect(within(proc).getByRole('button', { name: /Implement_Coding/ }).textContent).toContain('▼ +2.50h delay');
    expect(within(screen.getByRole('region', { name: 'Effort burndown' })).getByText('All phases')).toBeTruthy();

    // Function overview: every phase; a Task opens by itself when something in it is late or in progress
    const fo = screen.getByRole('region', { name: 'Function overview' });
    const card = (name: RegExp) => within(fo).getByRole('button', { name });
    expect(card(/^Payment flow revision/).getAttribute('aria-expanded')).toBe('true');
    const head = (name: RegExp) => within(card(name).closest<HTMLElement>('.do-acc-h')!);
    expect(head(/^Payment flow revision/).getByRole('button', { name: '1 function late' }).getAttribute('aria-pressed')).toBe('false');
    expect(head(/^Payment flow revision/).getByRole('button', { name: '3 functions in progress' })).toBeTruthy();
    expect(within(fo).getByText('48% · 20/60 sub-tasks done')).toBeTruthy();
    expect(card(/^Requirement study/).getAttribute('aria-expanded')).toBe('true'); // a late ticket
    expect(card(/^Design review/).getAttribute('aria-expanded')).toBe('false'); // done
    expect(within(fo).getByText('Domestic card payment')).toBeTruthy();
    expect(within(fo).getByRole('button', { name: 'Fix Comment BAL · WIP · 2d late' })).toBeTruthy();
    expect(within(fo).getAllByRole('button', { name: 'Create · Done' }).length).toBeGreaterThan(0);
    // the JM round: the JM Review's assignee tells whether JM is reviewing or the team is fixing their comments
    expect(within(fo).getByTitle(/^PAY-1234 .* now: waiting for the JM review$/)).toBeTruthy();
    expect(within(fo).getByTitle(/^PAY-1225 .* now: fixing JM comments · closes when the JM Review is OK$/)).toBeTruthy();
    // JM Review and Fix comment JM run side by side: the pair shows the JM round and who holds it
    expect(within(fo).getByLabelText(/^With JM, reviewing · Tanaka\./).textContent).toBe('JM');
    expect(within(fo).getByLabelText(/^With FPT, fixing the JM comments · An\./).textContent).toBe('FPT');
    expect(within(fo).getByTitle(/^PAY-1235 .* starts when JM comments$/)).toBeTruthy();
    expect(within(fo).getByText('With JM')).toBeTruthy(); // Installments' Now line
    expect(within(fo).queryByText(/R\d/)).toBeNull(); // the JM round count is not shown for now
    expect(within(fo).getByTitle(/^JM Review and Fix comment JM run side by side; who holds them/).textContent).toBe('JMFPTJM pair holder'); // legend
    expect(within(fo).getAllByTitle('Last step of this flow')).toHaveLength(1); // F06 runs the 3-step flow
    // a stop shows its plan; only a started step shows its holder and the highlight; a step due on the day shown that is not
    // that is a small yellow dot
    expect(within(fo).getAllByText('10/01 – 10/02').length).toBeGreaterThan(0);
    expect(within(fo).getByTitle(/^PAY-1304 /).querySelector('.do-now')).toBeNull(); // Receipt screen is on its NYS JM Review
    expect(within(fo).getByTitle(/^PAY-1242 /).querySelector('.do-now')).toBeTruthy();
    const due = within(fo).getByRole('button', { name: 'Fix Comment BAL · NYS · due today' });
    expect(due.textContent).toContain('10/01 – 10/07');
    expect((due.querySelector('.do-dot') as HTMLElement).style.background).toBe('var(--do-due)');
    const dueNow = within(fo).getByTitle(/^PAY-1235 .* due today/); // Installments' next step: NYS, its JM still reviewing
    expect(dueNow.querySelector('.do-now')).toBeNull();
    expect(dueNow.querySelector('.do-dot')?.textContent).toBe('');
    expect((dueNow.querySelector('.do-dot') as HTMLElement).style.background).toBe('var(--do-due)');
    expect(within(fo).getByRole('button', { name: 'WIP · 1d late' })).toBeTruthy(); // a late single ticket
    expect(within(fo).getByText(/do not follow the name rule/).textContent).toContain('2 sub-tasks');
    expect(within(fo).getByRole('link', { name: 'Review in Ticket Check →' }).getAttribute('href')).toBe('/ticket-check?check=rule');
    // functions are sorted by their Create start
    const rows = within(fo).getAllByText(/^(Domestic card payment|Refund|Installments|Execute test case)$/).map((e) => e.textContent);
    expect(rows).toHaveLength(4);
    fireEvent.click(within(fo).getByRole('button', { name: /Collapse all/ }));
    expect(within(fo).queryByText('Domestic card payment')).toBeNull();
    fireEvent.click(within(fo).getByRole('button', { name: /Expand all/ }));
    expect(within(fo).getByText('Domestic card payment')).toBeTruthy();
    expect(card(/^Design review/).getAttribute('aria-expanded')).toBe('true');

    // Issues: one card, a tab per type, totals, status and holder in one pill
    const issues = screen.getByRole('region', { name: 'Issues' });
    expect(within(issues).getByRole('tab', { name: /QnA/ }).getAttribute('aria-selected')).toBe('true');
    expect(within(issues).getByTitle('With JM (the client)').textContent).toBe('WIP · JM · 4d');
    expect(within(issues).getByTitle('With the team').textContent).toBe('WIP · FPT · 1d');
    expect(within(issues).getByText('Waiting for the card team', { selector: '.do-note' })).toBeTruthy();
    fireEvent.click(within(issues).getByRole('button', { name: 'Edit note on PAY-1173' }));
    const dialog = screen.getByRole('dialog', { name: 'Note on PAY-1173' });
    fireEvent.change(within(dialog).getByLabelText('Note on PAY-1173'), { target: { value: 'Send today' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save note' }));
    await waitFor(() => expect(note).toEqual({ note: 'Send today' }));
    // a total filters the rows; clicking it again shows them all
    fireEvent.click(within(issues).getByRole('button', { name: /^JM/ }));
    expect(within(issues).queryByTitle('With the team')).toBeNull();
    expect(within(issues).getByTitle('With JM (the client)')).toBeTruthy();
    fireEvent.click(within(issues).getByRole('button', { name: /^JM/ }));
    expect(within(issues).getByTitle('With the team')).toBeTruthy();
    expect(within(issues).queryByText('last 7 days')).toBeNull();
    fireEvent.click(within(issues).getByRole('tab', { name: /Bugs/ }));
    expect(within(issues).getByText('No open bugs right now')).toBeTruthy();

    // a phase picked in Process filters the header, the burndown and the Function overview
    fireEvent.click(within(proc).getByRole('button', { name: /Implement_Coding/ }));
    await waitFor(() => expect(router.state.location.search).toMatchObject({ phase: 'Implement_Coding' }));
    expect(screen.getByText('Progress · Implement_Coding')).toBeTruthy();
    expect(screen.getByText('+2.50h')).toBeTruthy();
    expect(screen.getByText('40.00h')).toBeTruthy();
    expect(screen.getByText('37.50h')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Effort burndown' })).getByText('Implement_Coding')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Function overview' })).queryByText('Design review')).toBeTruthy();

    fireEvent.change(screen.getByRole('combobox', { name: 'Day' }), { target: { value: '2026-10-06' } });
    expect(await screen.findByText('Past snapshot')).toBeTruthy();
    expect(screen.getByText('not captured for this phase')).toBeTruthy();
    expect(asked).toContain('2026-10-06');
    expect(screen.queryByRole('button', { name: 'Capture' })).toBeNull();
    const past = screen.getByRole('region', { name: 'Issues' });
    fireEvent.click(within(past).getByRole('tab', { name: /QnA/ }));
    expect(within(past).getByText('Asked the card team', { selector: '.do-note' })).toBeTruthy(); // read-only
    expect(within(past).queryByRole('button', { name: /Edit note/ })).toBeNull();
  });

  it('shows only the Daily phases in Process, and an unknown phase falls back to all phases', async () => {
    server.use(http.get('*/api/v1/daily', () => HttpResponse.json(live(['Implement_Coding']))));
    renderApp('/daily?anken=PAY-1100&phase=Nope');
    const proc = await screen.findByRole('region', { name: 'Process' });
    expect(within(proc).queryByRole('button', { name: /Prepare/ })).toBeNull();
    expect(within(proc).getByRole('button', { name: /All phases/ }).getAttribute('aria-pressed')).toBe('true');
    expect(within(screen.getByRole('region', { name: 'Function overview' })).getByText('Domestic card payment')).toBeTruthy();
  });

  it('says NYS for a phase not started with nothing ahead or behind', async () => {
    const c = content('2026-10-07', '');
    c.groups.push({ name: 'UAT', state: 'not_started', pct: 0, closed: 0, total: 4, late: 0, sub_phases: [] });
    c.burndowns.push({ phase: 'UAT', chart, progress: progress(0, 0, 0) });
    server.use(http.get('*/api/v1/daily', () => HttpResponse.json({ ...live([]), content: c })));
    renderApp('/daily?anken=PAY-1100');
    const proc = await screen.findByRole('region', { name: 'Process' });
    const uat = within(proc).getByRole('button', { name: /UAT/ });
    expect(uat.textContent).toContain('NYS');
    expect(uat.textContent).not.toContain('+0.00h');
  });

  it('says so when no Daily phase is in the anken', async () => {
    server.use(http.get('*/api/v1/daily', () => HttpResponse.json(live(['UAT']))));
    renderApp('/daily?anken=PAY-1100');
    const fo = await screen.findByRole('region', { name: 'Function overview' });
    expect(within(fo).getByText('No phase to show. Pick the phases in Settings → Structure.')).toBeTruthy();
    expect(within(fo).queryByRole('button', { name: /^Payment flow revision/ })).toBeNull();
  });

  it('says so when no Daily phase had started on a past day', async () => {
    server.use(http.get('*/api/v1/daily', () => HttpResponse.json({ ...live(['UAT']), live: false, captured_at: snapshots[0].captured_at, captured_by: 'auto' })));
    renderApp('/daily?anken=PAY-1100&date=2026-10-06');
    const fo = await screen.findByRole('region', { name: 'Function overview' });
    expect(within(fo).getByText('None of the Daily phases had started on this day.')).toBeTruthy();
  });

  it('counts done, late and due sub-tasks per step and keeps the holder on a resolved JM Review', async () => {
    const c = content('2026-10-07', '');
    const counts = { closed: 8, total: 12, late: 1 };
    c.groups = [{ name: 'Implement_Coding', state: 'current', pct: 48, ...counts, sub_phases: [
      task('PAY-1102', 'Payment flow revision', { ...counts, functions: [
        { id: 'A', name: 'Alpha', ba_id: 'an', steps: [
          ...done('A'), step('A4', 'jmr', 'R', { assignee_id: 'tanaka', with_jm: true, planned_end: c.date }), step('A5', 'fixj', 'C')] },
        { id: 'B', name: 'Bravo', ba_id: 'an', steps: [
          step('B1', 'create', 'C'), step('B2', 'balr', 'W', { planned_end: c.date }),
          step('B3', 'fixb', 'N', { late: true, late_days: 0 }), step('B4', 'jmr', 'N', { planned_end: null }), null] },
        { id: 'C', name: 'Charlie', ba_id: 'an', steps: [
          step('C1', 'create', 'C'), step('C2', 'balr', 'C'), step('C3', 'fixb', 'N', { planned_end: c.date })] }] })] }];
    server.use(http.get('*/api/v1/daily', () => HttpResponse.json({ ...live([]), content: c })));
    renderApp('/daily?anken=PAY-1100');
    const fo = within(await screen.findByRole('region', { name: 'Function overview' }));
    const fix = within(fo.getByLabelText('Fix Comment BAL: 1 of 3 done, 1 late, 1 due today'));
    expect(fix.getByText('Done 1/3')).toBeTruthy();
    expect(fix.getByText('1 late')).toBeTruthy();
    expect(fix.getByText('1 due today')).toBeTruthy();
    expect(fo.getByLabelText(/^Create: 3 of 3 done/).textContent).toBe('Done 3/3');
    expect(fo.getByLabelText(/^JM Review: 1 of 2 done/).textContent).toBe('Done 1/2');
    expect(fo.getByLabelText(/^Fix Comment JM: 1 of 1 done/).textContent).toBe('Done 1/1');
    const header = fo.getByRole('button', { name: /^Payment flow revision/ });
    expect(header.textContent).toContain('8/12 sub-tasks done');
    const chips = within(header.closest<HTMLElement>('.do-acc-h')!);
    expect(chips.getByRole('button', { name: '1 function late' })).toBeTruthy();
    expect(chips.getByRole('button', { name: '1 function in progress' })).toBeTruthy();
    const alpha = within(fo.getByText('Alpha').closest<HTMLElement>('.do-row')!);
    expect(alpha.getByText('Done')).toBeTruthy();
    expect(alpha.getByLabelText(/^With JM, reviewing · Tanaka\./).textContent).toBe('JM');
    expect(alpha.getByRole('button', { name: 'JM Review · Resolved · due today' })).toBeTruthy();
  });

  it('filters a Task card to its late functions, or to those in progress, from its chips; a second click shows all again', async () => {
    server.use(http.get('*/api/v1/daily', () => HttpResponse.json({ ...live([]), content: content('2026-10-07', '') })));
    renderApp('/daily?anken=PAY-1100');
    const fo = within(await screen.findByRole('region', { name: 'Function overview' }));
    const box = fo.getByRole('button', { name: /^Payment flow revision/ }).closest<HTMLElement>('.do-acc')!;
    const head = within(box);
    const body = within(box);
    const names = () => fo.getAllByText(/^(Domestic card payment|Refund|Installments|Execute test case)$/).map((e) => e.textContent);
    const create = body.getByLabelText(/^Create: /).getAttribute('aria-label');
    expect(names()).toHaveLength(4);

    const late = head.getByRole('button', { name: '1 function late' });
    fireEvent.click(late);
    expect(late.getAttribute('aria-pressed')).toBe('true');
    expect(names()).toEqual(['Domestic card payment']);
    expect(fo.getByText('1 of 4 shown · late only')).toBeTruthy();
    expect(body.getByLabelText(/^Create: /).getAttribute('aria-label')).toBe(create); // the step summary still counts every function

    const running = head.getByRole('button', { name: '3 functions in progress' });
    fireEvent.click(running);
    expect(late.getAttribute('aria-pressed')).toBe('false');
    expect(names()).toHaveLength(3);
    expect(names()).not.toContain('Domestic card payment');
    expect(fo.getByText('3 of 4 shown · in progress only')).toBeTruthy();

    fireEvent.click(running);
    expect(names()).toHaveLength(4);
    expect(fo.queryByText(/ shown · /)).toBeNull();
  });

  it('sorts the functions by a step column: its start, then its end; the third click goes back to the normal order', async () => {
    const fn = (id: string, name: string, balr: [string, string] | null) => ({ id, name, ba_id: 'an', steps: [
      step(`${id}1`, 'create', 'C'),
      balr ? step(`${id}2`, 'balr', 'W', { planned_start: balr[0], planned_end: balr[1] }) : step(`${id}2`, 'balr', 'N', { planned_start: null, planned_end: null }),
      step(`${id}3`, 'fixb', 'N')] });
    const c = content('2026-10-07', '');
    c.groups = [{ name: 'Implement_Coding', state: 'current', pct: 48, closed: 20, total: 60, late: 0, sub_phases: [
      task('PAY-1102', 'Payment flow revision', { functions: [
        fn('A', 'Alpha', ['2026-10-03', '2026-10-06']), fn('B', 'Bravo', ['2026-10-03', '2026-10-04']),
        fn('C', 'Charlie', ['2026-10-01', '2026-10-09']), fn('D', 'Aardvark', null)] })] }];
    server.use(http.get('*/api/v1/daily', () => HttpResponse.json({ ...live([]), content: c })));
    renderApp('/daily?anken=PAY-1100');
    const fo = await screen.findByRole('region', { name: 'Function overview' });
    const order = () => within(fo).getAllByText(/^(Aardvark|Alpha|Bravo|Charlie)$/).map((e) => e.textContent);
    const head = () => within(fo).getByRole('button', { name: /^BAL Review · sort by start, then end/ });
    expect(order()).toEqual(['Aardvark', 'Alpha', 'Bravo', 'Charlie']); // normal: Create start, then name

    fireEvent.click(head());
    expect(head().getAttribute('aria-label')).toMatch(/ascending$/);
    expect(order()).toEqual(['Charlie', 'Bravo', 'Alpha', 'Aardvark']); // a function without a planned start comes last
    fireEvent.click(head());
    expect(head().getAttribute('aria-label')).toMatch(/descending$/);
    expect(order()).toEqual(['Alpha', 'Bravo', 'Charlie', 'Aardvark']);
    fireEvent.click(head());
    expect(head().getAttribute('aria-label')).toBe('BAL Review · sort by start, then end');
    expect(order()).toEqual(['Aardvark', 'Alpha', 'Bravo', 'Charlie']);
  });

  it('asks for an anken under "All my anken"', async () => {
    renderApp('/daily');
    expect(await screen.findByText('Pick an anken to see this view.')).toBeTruthy();
  });
});
