import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import meBa from './fixtures/me-ba.json';
import mePim from './fixtures/me-pim.json';
import { renderApp, server } from './renderApp';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => { cleanup(); server.resetHandlers(); localStorage.clear(); });
afterAll(() => server.close());

export const catalog = {
  types: [{ id: 1, name: 'iPhone', kind: 'ios' }, { id: 2, name: 'Printer', kind: 'printer' }, { id: 3, name: 'Android', kind: 'other' }],
  paper_sizes: [{ id: 1, name: 'A4' }, { id: 2, name: 'A3' }],
  projects: [{ id: 1, name: 'BookUI' }, { id: 2, name: 'Payment' }],
  anken: [{ key: 'PAY-1100', title: 'Payment revamp' }, { key: 'PAY-1300', title: 'Wallet' }],
};

const device = (id: number, code: string, over: Record<string, unknown> = {}) => ({
  id, asset_code: code, name: `Device ${code}`, type_id: 1, brand: 'Apple', ios_version: '18.1', other_info: '', source: 'customer',
  imported_on: '2026-09-01', expires_on: null, responsible: { epic: 'PAY-1100', project_id: null }, using_project_id: 1,
  using_member_id: null, paper_size_ids: [], hidden: false, ...over,
});

const borrowing = (id: number, deviceId: number, status: string, over: Record<string, unknown> = {}) => ({
  id, device_id: deviceId, borrower_id: 'binh', project: { epic: 'PAY-1300', project_id: null }, from: '2026-10-08T09:00:00',
  to: '2026-10-09T18:00:00', status, requested_by: 'binh', requested_at: '2026-10-07T01:00:00Z', decided_by: null, decided_at: null,
  handed_over_at: null, returned_at: null, note: '', ...over,
});

export const rows = [
  { device: device(1, 'IP-001'), open: null, expired: false, overdue: false },
  { device: device(2, 'IPD-001', { expires_on: '2026-10-01' }), open: null, expired: true, overdue: false },
  { device: device(3, 'PR-001', { type_id: 2, ios_version: null, paper_size_ids: [1, 2], brand: 'HP' }), open: null, expired: false, overdue: false },
  {
    device: device(4, 'AN-001', { type_id: 3, ios_version: null, brand: 'Google' }),
    open: borrowing(9, 4, 'handed_over', { borrower_id: 'dung', to: '2026-10-06T18:00:00' }), expired: false, overdue: true,
  },
];

export const borrowings = [
  { borrowing: borrowing(1, 1, 'pending'), asset_code: 'IP-001', device_name: 'iPhone 15', overdue: false },
  { borrowing: borrowing(2, 3, 'accepted', { borrower_id: 'chi' }), asset_code: 'PR-001', device_name: 'LaserJet', overdue: false },
  { borrowing: borrowing(9, 4, 'handed_over', { borrower_id: 'dung', to: '2026-10-06T18:00:00' }), asset_code: 'AN-001', device_name: 'Pixel 8', overdue: true },
  { borrowing: borrowing(4, 3, 'returned', { returned_at: '2026-09-22T17:30:00' }), asset_code: 'PR-001', device_name: 'LaserJet', overdue: false },
  { borrowing: borrowing(5, 1, 'rejected'), asset_code: 'IP-001', device_name: 'iPhone 15', overdue: false },
];

function as(me: object) {
  server.use(http.get('*/api/v1/me', () => HttpResponse.json(me)));
}

beforeEach(() => {
  server.use(
    http.get('*/api/v1/devices/catalog', () => HttpResponse.json(catalog)),
    http.get('*/api/v1/devices', () => HttpResponse.json(rows)),
    http.get('*/api/v1/devices/borrowings', () => HttpResponse.json(borrowings)),
  );
});

describe('the Devices area', () => {
  it('a BA reaches the Devices area from the top bar and sees its tabs', async () => {
    as(meBa);
    const { router } = renderApp('/my-work');
    fireEvent.click(await screen.findByRole('link', { name: 'Devices' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/devices'));
    const tabs = await screen.findByRole('navigation', { name: 'Devices screens' });
    expect(within(tabs).getAllByRole('link').map((l) => l.textContent)).toEqual(['Devices', 'Requests', 'History', 'Settings']);
    expect(screen.queryByRole('navigation', { name: 'Anken screens' })).toBeNull();
    expect(within(screen.getByRole('navigation', { name: 'Global' })).getByRole('link', { name: 'Team Tracker' })).toBeTruthy();
  });

  it('a user without Devices has no Devices link and no access at /devices', async () => {
    as({ ...meBa, permissions: { ...meBa.permissions, devices: 'none' } });
    renderApp('/devices');
    expect(await screen.findByText("You don't have access to this screen")).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Devices' })).toBeNull();
  });

  it('opens each Devices tab', async () => {
    as(mePim);
    const { router } = renderApp('/devices/requests');
    expect(await screen.findByRole('heading', { name: 'Requests' })).toBeTruthy();
    await router.navigate({ to: '/devices/history' });
    expect(await screen.findByRole('heading', { name: 'History' })).toBeTruthy();
    await router.navigate({ to: '/devices/settings' });
    expect(await screen.findByRole('heading', { name: 'Device settings' })).toBeTruthy();
  });
});

describe('Devices › Devices', () => {
  it('lists devices with Expired and Overdue and filters by type from the URL', async () => {
    as(meBa);
    renderApp('/devices');
    const table = await screen.findByRole('table', { name: 'Devices' });
    expect(within(table).getByText('PR-001')).toBeTruthy();
    expect(within(within(table).getByText('IPD-001').closest('tr')!).getByText('Expired')).toBeTruthy();
    const overdue = within(table).getByText('AN-001').closest('tr')!;
    expect(within(overdue).getByText('Overdue')).toBeTruthy();
    expect(within(overdue).getByText(/Dũng|dung/)).toBeTruthy();
    cleanup();
    renderApp('/devices?type=1');
    const iphones = await screen.findByRole('table', { name: 'Devices' });
    expect(within(iphones).getByText('IP-001')).toBeTruthy();
    expect(within(iphones).queryByText('PR-001')).toBeNull();
  });

  it('the add dialog shows iOS version for an iOS type and paper sizes for a printer', async () => {
    as(mePim);
    let posted: Record<string, unknown> | null = null;
    server.use(http.post('*/api/v1/devices', async ({ request }) => {
      posted = await request.json() as Record<string, unknown>;
      return HttpResponse.json(rows[0], { status: 201 });
    }));
    renderApp('/devices');
    fireEvent.click(await screen.findByRole('button', { name: 'Add device' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add device' });
    fireEvent.change(within(dialog).getByLabelText('Type'), { target: { value: '1' } });
    expect(within(dialog).getByLabelText('iOS version')).toBeTruthy();
    expect(within(dialog).queryByRole('group', { name: 'Paper sizes' })).toBeNull();
    fireEvent.change(within(dialog).getByLabelText('Type'), { target: { value: '2' } });
    expect(within(dialog).queryByLabelText('iOS version')).toBeNull();
    fireEvent.click(within(within(dialog).getByRole('group', { name: 'Paper sizes' })).getByLabelText('A4'));
    fireEvent.change(within(dialog).getByLabelText('Asset code'), { target: { value: 'PR-009' } });
    fireEvent.change(within(dialog).getByLabelText('Device name'), { target: { value: 'Laser' } });
    fireEvent.change(within(dialog).getByLabelText('Responsible project'), { target: { value: 'epic:PAY-1100' } });
    fireEvent.change(within(dialog).getByLabelText('Using project'), { target: { value: '2' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(posted).not.toBeNull());
    expect(posted).toMatchObject({ asset_code: 'PR-009', type_id: 2, paper_size_ids: [1], using_project_id: 2, responsible: { epic: 'PAY-1100' }, ios_version: null });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add device' })).toBeNull());
  });

  it('shows a server error on its field', async () => {
    as(mePim);
    server.use(http.post('*/api/v1/devices', () => HttpResponse.json(
      { status: 409, title: 'Conflict', detail: 'Asset code PR-001 is already used', code: 'conflict', errors: [{ field: 'asset_code', message: 'Asset code PR-001 is already used' }] },
      { status: 409, headers: { 'Content-Type': 'application/problem+json' } })));
    renderApp('/devices');
    fireEvent.click(await screen.findByRole('button', { name: 'Add device' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add device' });
    fireEvent.change(within(dialog).getByLabelText('Asset code'), { target: { value: 'PR-001' } });
    fireEvent.change(within(dialog).getByLabelText('Device name'), { target: { value: 'Laser' } });
    fireEvent.change(within(dialog).getByLabelText('Type'), { target: { value: '3' } });
    fireEvent.change(within(dialog).getByLabelText('Responsible project'), { target: { value: 'project:1' } });
    fireEvent.change(within(dialog).getByLabelText('Using project'), { target: { value: '1' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('Asset code PR-001 is already used')).toBeTruthy();
  });

  it('a BA sees no Add, Edit or Delete', async () => {
    as(meBa);
    renderApp('/devices');
    await screen.findByRole('table', { name: 'Devices' });
    expect(screen.queryByRole('button', { name: 'Add device' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Edit / })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Delete / })).toBeNull();
  });

  it('a write user edits and deletes a device', async () => {
    as(mePim);
    let deleted = false;
    server.use(http.delete('*/api/v1/devices/3', () => { deleted = true; return new HttpResponse(null, { status: 204 }); }));
    renderApp('/devices');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit PR-001' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit PR-001' });
    expect((within(dialog).getByLabelText('Asset code') as HTMLInputElement).value).toBe('PR-001');
    expect((within(within(dialog).getByRole('group', { name: 'Paper sizes' })).getByLabelText('A3') as HTMLInputElement).checked).toBe(true);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete PR-001' }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Delete PR-001' })).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(deleted).toBe(true));
  });
});
