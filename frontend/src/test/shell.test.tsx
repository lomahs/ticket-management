import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ankenGroup, ankenOptions, pickAnken, pickedKey, pickedLabel, switcher } from './ankenSwitcher';
import { fixtures, renderApp, server } from './renderApp';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => { server.resetHandlers(); cleanup(); localStorage.clear(); });
afterAll(() => server.close());

const TAB_LABELS = ['Overview', 'Daily', 'Function matrix', 'Tickets', 'Ticket check', 'Planning', 'Effort', 'Testing'];
const request = (id: number) => ({
  id, email: `p${id}@acme.vn`, name: `P${id}`, note: '', requested_at: '2026-10-06T08:00:00Z', status: 'pending',
  decided_by: null, decided_at: null, member_id: null,
});
const DRAFT = {
  epic_key: 'draft-1', title: 'Book Tracker', anken_prefix: '', labels: [] as string[], step: 2, started_at: '2026-10-05T09:00:00Z',
  started_by: 'minh.hoang@acme.vn', saved_at: '2026-10-07T09:00:00Z', saved_by: 'minh.hoang@acme.vn', finished_at: null, draft: true,
};

describe('app shell', () => {
  it('shows the anken screens as tabs and marks the current one', async () => {
    renderApp('/anken/PAY-1100/matrix');
    const nav = await screen.findByRole('navigation', { name: 'Anken screens' });
    await waitFor(() => expect(within(nav).getAllByRole('link').map((a) => a.textContent)).toEqual(TAB_LABELS));
    expect(within(nav).getByRole('link', { name: 'Function matrix' }).getAttribute('aria-current')).toBe('page');
    expect(within(nav).getAllByRole('link').filter((a) => a.getAttribute('aria-current')).map((a) => a.textContent)).toEqual(['Function matrix']);
  });

  it('keeps My Work and Calendar in the top bar with no tab active', async () => {
    renderApp('/my-work?member=binh');
    const global = await screen.findByRole('navigation', { name: 'Global' });
    await waitFor(() => expect(within(global).getByRole('link', { name: 'My Work' }).getAttribute('aria-current')).toBe('page'));
    expect(within(global).getByRole('link', { name: 'Calendar' })).toBeTruthy();
    const tabs = screen.getByRole('navigation', { name: 'Anken screens' });
    expect(within(tabs).getAllByRole('link').filter((a) => a.getAttribute('aria-current'))).toEqual([]);
  });

  it('gives the admin a gear menu with the pending count', async () => {
    server.use(http.get('*/api/v1/admin/access-requests', () => HttpResponse.json([request(1), request(2)])));
    renderApp('/my-work?member=binh');
    const gear = await screen.findByRole('button', { name: 'Admin' });
    await waitFor(() => expect(gear.textContent).toContain('2'));
    fireEvent.click(gear);
    const menu = screen.getByRole('menu', { name: 'Admin' });
    expect(within(menu).getAllByRole('menuitem').map((a) => a.textContent)).toEqual(['Onboarding', 'Users2', 'Settings']);
  });

  it('has no gear menu for a non-admin', async () => {
    server.use(http.get('*/api/v1/me', () => HttpResponse.json({ ...fixtures.me, admin: false })));
    renderApp('/my-work?member=binh');
    await screen.findByRole('button', { name: 'Account' });
    expect(screen.queryByRole('button', { name: 'Admin' })).toBeNull();
  });

  it('puts Sync Jira in the top bar next to the anken switcher, not in the account menu', async () => {
    renderApp('/my-work?member=binh');
    const top = (await switcher()).closest('header')!;
    const sync = within(top).getByRole('button', { name: 'Sync Jira' });
    expect(sync.closest('[role="menu"]')).toBeNull();
    await waitFor(() => expect(sync.textContent).toContain('Synced'));
    fireEvent.click(screen.getByRole('button', { name: 'Account' }));
    expect(within(screen.getByRole('menu', { name: 'Account' })).queryByRole('button', { name: 'Sync Jira' })).toBeNull();
  });

  it('polls a server sync and refreshes screens once when it finishes', async () => {
    let reads = 0;
    let work = 0;
    server.use(
      http.get('*/api/v1/meta', () => HttpResponse.json(++reads === 1
        ? { ...fixtures.meta, sync: { ...fixtures.meta.sync, status: 'running', finished_at: null } }
        : fixtures.meta)),
      http.get('*/api/v1/my-work', () => { work++; return HttpResponse.json(fixtures.myWork); }),
    );
    renderApp('/my-work?member=binh');
    const sync = await screen.findByRole('button', { name: 'Sync Jira' }) as HTMLButtonElement;
    await waitFor(() => expect(sync.textContent).toContain('Syncing…'));
    expect(sync.disabled).toBe(true);
    await waitFor(() => expect(work).toBe(2), { timeout: 4500 });
    expect(sync.disabled).toBe(false);
    await waitFor(() => expect(reads).toBe(3));
  });

  it('a Save reports success while a refetch is blocked and immediately checks meta', async () => {
    let saved = false;
    let unblock!: () => void;
    const gate = new Promise<void>((resolve) => { unblock = resolve; });
    server.use(
      http.get('*/api/v1/settings/status-mapping', async () => {
        if (saved) await gate;
        return HttpResponse.json([{ name: 'Open', category: 'new', mapped: null, effective: 'N' }]);
      }),
      http.put('*/api/v1/settings/status-mapping', () => { saved = true; return HttpResponse.json([]); }),
      http.get('*/api/v1/meta', () => HttpResponse.json(saved
        ? { ...fixtures.meta, sync: { ...fixtures.meta.sync, status: 'running', finished_at: null } }
        : fixtures.meta)),
    );
    renderApp('/settings/status-mapping');
    const button = await screen.findByRole('button', { name: 'Save' }) as HTMLButtonElement;
    try {
      fireEvent.click(button);
      expect(await screen.findByText('Status mapping saved')).toBeTruthy();
      expect(button.disabled).toBe(false);
      expect(await screen.findByText('Syncing…')).toBeTruthy();
    } finally {
      unblock();
    }
  });

  it('marks a failed sync on the sync button', async () => {
    server.use(http.get('*/api/v1/meta', () => HttpResponse.json({ ...fixtures.meta, sync: { ...fixtures.meta.sync, status: 'failed', error: 'boom' } })));
    renderApp('/my-work?member=binh');
    const sync = await screen.findByRole('button', { name: 'Sync Jira' });
    await waitFor(() => expect(sync.getAttribute('title')).toBe('Sync Jira · last sync failed: boom'));
  });

  it('shows a draft anken in the chip', async () => {
    localStorage.setItem('tt.anken', 'draft-1');
    server.use(http.get('*/api/v1/onboarding', () => HttpResponse.json([DRAFT])));
    renderApp('/daily');
    expect(await screen.findByText('Book Tracker has no epic yet')).toBeTruthy();
    const chip = await switcher();
    expect(within(chip).getByText('Draft')).toBeTruthy();
    expect(await pickedKey()).toBe('draft-1');
    expect(await pickedLabel()).toBe('draft-1 · Book Tracker');
  });

  it('keeps the sync button busy while a sync runs, then reports it', async () => {
    let finish: (() => void) | null = null;
    server.use(http.post('*/api/v1/sync', () => new Promise<Response>((done) => { finish = () => done(HttpResponse.json(fixtures.meta.sync)); })));
    renderApp('/my-work?member=binh');
    const sync = await screen.findByRole('button', { name: 'Sync Jira' }) as HTMLButtonElement;
    fireEvent.click(sync);
    await waitFor(() => expect(sync.disabled).toBe(true));
    expect(sync.textContent).toContain('Syncing…');
    await waitFor(() => expect(finish).not.toBeNull());
    finish!();
    expect(await screen.findByText('Synced with Jira')).toBeTruthy();
  });

  it('starts the ticket panel under the top bar', async () => {
    renderApp('/my-work?member=binh&ticket=PAY-1213');
    const panel = await screen.findByRole('complementary', { name: 'Ticket PAY-1213' });
    expect(panel.style.top).toBe('100px');
  });

  it('opens the anken list in the app style, with a tile per anken and the picked one checked', async () => {
    localStorage.setItem('tt.anken', 'PAY-1100');
    server.use(http.get('*/api/v1/onboarding', () => HttpResponse.json([DRAFT])));
    renderApp('/daily');
    const button = await switcher();
    await waitFor(async () => expect((await ankenOptions()).at(-1)).toBe('draft-1 · Book Tracker'));
    expect((await ankenOptions()).slice(0, 3)).toEqual(['All my anken', 'PAY-1100 · Payment flow revision', 'PAY-1300 · e-KYC integration']);
    fireEvent.click(button);
    const list = screen.getByRole('listbox', { name: 'Anken' });
    expect(list.closest('.tt-menu')).toBeTruthy();
    const picked = within(list).getByRole('option', { name: 'PAY-1100 · Payment flow revision' });
    expect(picked.getAttribute('aria-selected')).toBe('true');
    expect(within(picked).getByText('PAY')).toBeTruthy();
    expect(within(list).getByRole('group', { name: 'Draft · no epic' })).toBeTruthy();
  });

  it('groups the anken by Jira project, named in full, each with its epic status', async () => {
    server.use(http.get('*/api/v1/anken', () => HttpResponse.json([
      { key: 'APYDEV-12345', title: 'Refund flow', project: 'APYDEV', status: 'W' },
      { key: 'PAY-1100', title: 'Payment flow revision', project: 'PAY', status: 'N' },
      { key: 'APYDEV-12400', title: 'Card wallet', project: 'APYDEV', status: 'C' },
    ])));
    renderApp('/daily');
    await waitFor(async () => expect(await ankenGroup('APYDEV')).toEqual(['APYDEV-12345 · Refund flow', 'APYDEV-12400 · Card wallet']));
    expect(await ankenGroup('PAY')).toEqual(['PAY-1100 · Payment flow revision']);
    expect((await ankenOptions()).slice(0, 4)).toEqual(['All my anken', 'APYDEV-12345 · Refund flow', 'APYDEV-12400 · Card wallet',
      'PAY-1100 · Payment flow revision']);
    fireEvent.click(await switcher());
    const list = screen.getByRole('listbox', { name: 'Anken' });
    const refund = within(list).getByRole('option', { name: 'APYDEV-12345 · Refund flow' });
    expect(within(refund).getByText('APYDEV')).toBeTruthy();
    expect(within(refund).getByText('WIP')).toBeTruthy();
    expect(within(within(list).getByRole('option', { name: 'APYDEV-12400 · Card wallet' })).getByText('Done')).toBeTruthy();
    expect(within(within(list).getByRole('option', { name: 'PAY-1100 · Payment flow revision' })).getByText('NYS')).toBeTruthy();
  });

  it('shows the ticket ID and the anken prefix, and the name while no prefix is set', async () => {
    localStorage.setItem('tt.anken', 'APYDEV-12345');
    server.use(http.get('*/api/v1/anken', () => HttpResponse.json([
      { key: 'APYDEV-12345', title: 'Refund flow', project: 'APYDEV', status: 'W', anken_prefix: 'BookUI' },
      { key: 'PAY-1100', title: 'Payment flow revision', project: 'PAY', status: 'N', anken_prefix: null },
    ])));
    renderApp('/daily');
    await waitFor(async () => expect(await pickedLabel()).toBe('APYDEV-12345 · BookUI'));
    fireEvent.click(await switcher());
    const list = screen.getByRole('listbox', { name: 'Anken' });
    expect(within(within(list).getByRole('option', { name: 'APYDEV-12345 · Refund flow' })).getByText('BookUI')).toBeTruthy();
    expect(within(within(list).getByRole('option', { name: 'PAY-1100 · Payment flow revision' })).getByText('Payment flow revision')).toBeTruthy();
  });

  it('picks an anken from the list and closes it', async () => {
    renderApp('/daily');
    await waitFor(async () => expect((await ankenOptions()).length).toBeGreaterThan(1));
    await pickAnken('PAY-1300');
    expect(screen.queryByRole('listbox')).toBeNull();
    await waitFor(async () => expect(await pickedKey()).toBe('PAY-1300'));
    expect(localStorage.getItem('tt.anken')).toBe('PAY-1300');
  });

  it('filters the list as you type and picks with the keyboard', async () => {
    renderApp('/daily');
    await waitFor(async () => expect((await ankenOptions()).length).toBeGreaterThan(1));
    fireEvent.click(await switcher());
    const find = screen.getByRole('searchbox', { name: 'Find an anken' });
    expect(document.activeElement).toBe(find);
    fireEvent.change(find, { target: { value: 'kyc' } });
    expect(within(screen.getByRole('listbox')).getAllByRole('option').map((o) => o.getAttribute('aria-label'))).toEqual(['PAY-1300 · e-KYC integration']);
    fireEvent.keyDown(find, { key: 'Enter' });
    await waitFor(async () => expect(await pickedKey()).toBe('PAY-1300'));
  });

  it('closes the list on Escape and gives focus back to the button', async () => {
    renderApp('/daily');
    const button = await switcher();
    fireEvent.click(button);
    fireEvent.keyDown(screen.getByRole('searchbox', { name: 'Find an anken' }), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('keeps the tab row on one line', async () => {
    renderApp('/my-work?member=binh');
    expect((await screen.findByRole('navigation', { name: 'Anken screens' })).className).toContain('tt-tabs');
  });

  it.each([
    ['/effort/timesheet', 'Effort', ['Timesheet', 'Analysis', 'Burndown']],
    ['/planning', 'Planning', ['Gantt', 'Master schedule', 'Detail plan']],
  ])('puts the sub-tabs of %s in the header, under the tab row', async (url, label, names) => {
    renderApp(url);
    const tabs = await screen.findByRole('tablist', { name: label });
    expect(within(tabs).getAllByRole('tab').map((t) => t.textContent)).toEqual(names);
    const row = tabs.closest('.tt-subnav');
    expect(row).not.toBeNull();
    expect(row!.previousElementSibling?.className).toContain('tt-tabs');
    expect(tabs.closest('main')).toBeNull();
  });

  it('shows no sub-tab row on a screen without sub-tabs', async () => {
    renderApp('/my-work?member=binh');
    await screen.findByRole('navigation', { name: 'Anken screens' });
    expect(document.querySelector('.tt-subnav')?.childElementCount ?? 0).toBe(0);
  });

  it('has no second sync control and no sub-tab row on the Function Matrix', async () => {
    renderApp('/anken/PAY-1100/matrix');
    await screen.findByRole('button', { name: 'Phase settings' });
    expect(screen.queryByRole('button', { name: 'Sync again from Jira' })).toBeNull();
    expect(document.querySelector('.tt-subnav')?.childElementCount ?? 0).toBe(0);
  });
});
