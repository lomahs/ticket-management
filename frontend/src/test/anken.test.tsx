import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse, type JsonBodyType } from 'msw';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import meBa from './fixtures/me-ba.json';
import { ankenGroup, ankenOptions, pickAnken, pickedKey, pickedLabel, switcher } from './ankenSwitcher';
import { fixtures, renderApp, server } from './renderApp';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => { cleanup(); server.resetHandlers(); localStorage.clear(); });
afterAll(() => server.close());

const two = fixtures.anken.slice(0, 2); // PAY-1100, PAY-1300
const hidden = (key: string) => HttpResponse.json(
  { code: 'not_found', detail: `Anken ${key} is not tracked`, errors: [{ field: 'anken', message: `Anken ${key} is not tracked` }] },
  { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
);

describe('global anken switcher', () => {
  it('switcher lists all my anken and narrows the overview', async () => {
    const asked: (string | null)[] = [];
    server.use(http.get('*/api/v1/anken', ({ request }) => {
      const anken = new URL(request.url).searchParams.get('anken');
      asked.push(anken);
      return HttpResponse.json(anken ? two.filter((a) => a.key === anken) : two);
    }));
    const { router } = renderApp('/anken');
    await switcher();
    await waitFor(async () => expect(await ankenOptions()).toEqual(['All my anken', 'PAY-1100 · Payment flow revision', 'PAY-1300 · e-KYC integration']));
    expect(await pickedLabel()).toBe('All my anken');
    await pickAnken('PAY-1300');
    await waitFor(() => expect(asked).toContain('PAY-1300'));
    expect((router.state.location.search as { anken?: string }).anken).toBe('PAY-1300');
    expect(localStorage.getItem('tt.anken')).toBe('PAY-1300');
  });

  it.each(['PAY-1300', ''])('clears Daily search with a stored scope switch to "%s" before any new request', async (key) => {
    localStorage.setItem('tt.anken', 'PAY-1100');
    const asked: [string | null, string | null][] = [];
    server.use(http.get('*/api/v1/daily', ({ request }) => {
      const q = new URL(request.url).searchParams;
      asked.push([q.get('anken'), q.get('date')]);
      return HttpResponse.json({ detail: 'Missing day', code: 'not_found', errors: [] }, { status: 404 });
    }));
    const { router } = renderApp('/daily?date=2026-10-06&phase=ITA');
    await screen.findByRole('alert');
    const storedBeforeNavigation: (string | null)[] = [];
    const stop = router.subscribe('onBeforeNavigate', () => storedBeforeNavigation.push(localStorage.getItem('tt.anken')));
    await pickAnken(key);
    await waitFor(() => expect(router.state.location.search).not.toHaveProperty('date'));
    stop();
    expect(storedBeforeNavigation).toEqual(['PAY-1100']);
    expect(router.state.location.search).not.toHaveProperty('phase');
    if (!key) {
      await screen.findByText('Pick an anken to see this view.');
      expect(localStorage.getItem('tt.anken')).toBe('');
      await pickAnken('PAY-1300');
    }
    await waitFor(() => expect(asked).toContainEqual(['PAY-1300', null]));
    expect(asked).toEqual([['PAY-1100', '2026-10-06'], ['PAY-1300', null]]);
    expect(localStorage.getItem('tt.anken')).toBe('PAY-1300');
  });

  it('an explicit ?anken= wins over the stored one and is stored', async () => {
    localStorage.setItem('tt.anken', 'PAY-1100');
    const asked: (string | null)[] = [];
    server.use(http.get('*/api/v1/planning', ({ request }) => {
      asked.push(new URL(request.url).searchParams.get('anken'));
      return HttpResponse.json({ start: '2026-10-05', end: '2026-10-18', projects: ['PAY'], capacity: [], days: [], rows: [] });
    }));
    renderApp('/planning?anken=PAY-1300');
    await waitFor(() => expect(asked).toContain('PAY-1300'));
    expect(asked).not.toContain('PAY-1100');
    await waitFor(() => expect(localStorage.getItem('tt.anken')).toBe('PAY-1300'));
  });

  it('burndown asks for an anken under All', async () => {
    const asked: (string | null)[] = [];
    server.use(http.get('*/api/v1/effort/burndown', ({ request }) => {
      asked.push(new URL(request.url).searchParams.get('anken'));
      return HttpResponse.json({ code: 'not_found', detail: 'stop here', errors: [] }, { status: 404, headers: { 'Content-Type': 'application/problem+json' } });
    }));
    const { router } = renderApp('/effort/burndown');
    expect(await screen.findByText('Pick an anken to see this view.')).toBeTruthy();
    expect(asked).toEqual([]); // nothing is asked under All
    fireEvent.change(await screen.findByRole('combobox', { name: 'Pick an anken' }), { target: { value: 'PAY-1300' } });
    await waitFor(() => expect(asked).toEqual(['PAY-1300']));
    expect((router.state.location.search as { anken?: string }).anken).toBe('PAY-1300');
    expect(await pickedLabel()).toBe('PAY-1300 · e-KYC integration');
  });

  it('analysis asks for an anken under All', async () => {
    renderApp('/effort/analysis');
    expect(await screen.findByText('Pick an anken to see this view.')).toBeTruthy();
  });

  it('opening an anken\'s matrix selects it', async () => {
    server.use(http.get('*/api/v1/anken/PAY-1300/matrix', () => HttpResponse.json(fixtures.matrix)));
    const { router } = renderApp('/anken/PAY-1300/matrix');
    await switcher();
    await waitFor(async () => expect(await pickedKey()).toBe('PAY-1300'));
    expect(localStorage.getItem('tt.anken')).toBe('PAY-1300');
    // Another anken in the switcher opens that anken's matrix.
    server.use(http.get('*/api/v1/anken/PAY-1100/matrix', () => HttpResponse.json(fixtures.matrix)));
    await pickAnken('PAY-1100');
    await waitFor(() => expect(router.state.location.pathname).toBe('/anken/PAY-1100/matrix'));
  });

  it('opening an anken\'s detail keeps All my anken', async () => {
    const asked: (string | null)[] = [];
    server.use(
      http.get('*/api/v1/anken', ({ request }) => {
        const anken = new URL(request.url).searchParams.get('anken');
        asked.push(anken);
        return HttpResponse.json(anken ? two.filter((a) => a.key === anken) : two);
      }),
      http.get('*/api/v1/anken/PAY-1300', () => HttpResponse.json({ card: { ...two[1], phases: [] }, attention: [], tasks: [], not_members: [] })),
      http.get('*/api/v1/anken/PAY-1300/members', () => HttpResponse.json({ epic_key: 'PAY-1300', members: [], not_members: [], candidates: [] })),
    );
    renderApp('/anken/PAY-1300');
    expect(await screen.findByRole('region', { name: 'PAY-1300 details' })).toBeTruthy();
    await switcher();
    await waitFor(async () => expect((await ankenOptions()).length).toBe(3));
    await new Promise((r) => setTimeout(r, 50));
    expect(await pickedLabel()).toBe('All my anken');
    expect(localStorage.getItem('tt.anken')).toBeNull();
    // The overview still lists every anken, with the opened one picked.
    expect(asked).toContain(null);
    expect(asked).not.toContain('PAY-1300');
    expect(screen.getAllByRole('button', { pressed: true }).map((b) => b.textContent)).toEqual([expect.stringContaining('e-KYC integration')]);
  });

  it('the overview of a viewer in no anken says so', async () => {
    server.use(
      http.get('*/api/v1/me', () => HttpResponse.json({ ...meBa, anken: [] })),
      http.get('*/api/v1/anken', () => HttpResponse.json([])),
    );
    renderApp('/anken');
    expect(await screen.findByText('You are not a member of any anken yet.')).toBeTruthy();
    expect(screen.queryByText(/No epics are tracked yet/)).toBeNull();
  });

  it('the admin\'s empty overview points to Settings', async () => {
    server.use(http.get('*/api/v1/anken', () => HttpResponse.json([])));
    renderApp('/anken');
    expect(await screen.findByText(/No epics are tracked yet/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Settings → Jira' })).toBeTruthy();
    expect(screen.queryByText('You are not a member of any anken yet.')).toBeNull();
  });

  it('a hidden stored anken resets to All', async () => {
    localStorage.setItem('tt.anken', 'CRM-400');
    server.use(http.get('*/api/v1/anken', ({ request }) => {
      const anken = new URL(request.url).searchParams.get('anken');
      return anken === 'CRM-400' ? hidden('CRM-400') : HttpResponse.json(two);
    }));
    renderApp('/anken');
    await switcher();
    await waitFor(() => expect(localStorage.getItem('tt.anken')).toBe(''));
    expect(await pickedLabel()).toBe('All my anken');
    expect((await screen.findAllByText('Payment flow revision')).length).toBeGreaterThan(0); // the overview of every visible anken
  });

  it('scoped requests send the switcher\'s anken', async () => {
    const seen: Record<string, (string | null)[]> = { members: [], myWork: [] };
    const record = (name: string, body: JsonBodyType) => ({ request }: { request: Request }) => {
      seen[name].push(new URL(request.url).searchParams.get('anken'));
      return HttpResponse.json(body);
    };
    server.use(http.get('*/api/v1/members', record('members', fixtures.members)), http.get('*/api/v1/my-work', record('myWork', fixtures.myWork)));
    localStorage.setItem('tt.anken', 'PAY-1100');
    renderApp('/my-work');
    await waitFor(() => expect(seen.myWork).toEqual(['PAY-1100']));
    expect(seen.members).toEqual(['PAY-1100']);
  });

  it('without read on the Overview the switcher lists the anken from /me', async () => {
    server.use(http.get('*/api/v1/me', () => HttpResponse.json({ ...meBa, permissions: { ...meBa.permissions, overview: 'none' } })));
    renderApp('/planning');
    await switcher();
    await waitFor(async () => expect(await ankenOptions()).toEqual(['All my anken', 'PAY-1100']));
  });

  it('leave for a member outside the anken shows the server\'s message', async () => {
    server.use(
      http.get('*/api/v1/calendar', () => HttpResponse.json({ month: '2026-10', days: [{ date: '2026-10-07', extra_note: null, is_today: true }], rows: [] })),
      http.post('*/api/v1/leaves', () => HttpResponse.json(
        { code: 'not_found', detail: 'Member binh was not found', errors: [{ field: 'member_id', message: 'Member binh was not found' }] },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      )),
    );
    renderApp('/calendar/leave/new?member=binh&date=2026-10-07');
    const dialog = await screen.findByRole('dialog', { name: 'Add leave' });
    await waitFor(() => expect((within(dialog).getByLabelText('Member') as HTMLSelectElement).value).toBe('binh'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect((await within(dialog).findByRole('alert')).textContent).toBe('Member binh was not found');
    expect(localStorage.getItem('tt.anken')).toBeNull(); // not about the anken: the switcher is left alone
  });

  it('my work drops a picked member when another anken is chosen', async () => {
    const asked: { member: string | null; anken: string | null }[] = [];
    server.use(http.get('*/api/v1/my-work', ({ request }) => {
      const q = new URL(request.url).searchParams;
      asked.push({ member: q.get('member'), anken: q.get('anken') });
      return q.get('member') === 'binh' && q.get('anken') !== 'PAY-1100'
        ? HttpResponse.json({ code: 'not_found', detail: 'Member binh was not found', errors: [{ field: 'member', message: 'Member binh was not found' }] },
          { status: 404, headers: { 'Content-Type': 'application/problem+json' } })
        : HttpResponse.json(fixtures.myWork);
    }));
    const { router } = renderApp('/my-work?member=binh&anken=PAY-1100');
    await waitFor(() => expect(asked).toContainEqual({ member: 'binh', anken: 'PAY-1100' }));
    await switcher();
    await waitFor(async () => expect(await pickedKey()).toBe('PAY-1100'));
    await pickAnken('PAY-1300');
    await waitFor(() => expect(asked.at(-1)?.anken).toBe('PAY-1300'));
    expect(asked.filter((a) => a.anken === 'PAY-1300').map((a) => a.member)).toEqual(['minh']); // the viewer's own member
    expect((router.state.location.search as { member?: string }).member).toBeUndefined();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('draft anken in the switcher', () => {
  const draft = { epic_key: 'draft-1', title: 'Refund automation', anken_prefix: '', labels: [], step: 5, started_at: '2026-10-05T09:00:00Z',
    started_by: 'minh.hoang@acme.vn', saved_at: '2026-10-07T09:00:00Z', saved_by: 'minh.hoang@acme.vn', finished_at: null, draft: true };
  const tracked = { ...draft, epic_key: 'PAY-1500', title: 'Wallet', draft: false };

  it('lists the draft anken being onboarded after the tracked ones, for an admin', async () => {
    server.use(http.get('*/api/v1/onboarding', () => HttpResponse.json([tracked, draft])));
    renderApp('/anken');
    await switcher();
    await waitFor(async () => expect(await ankenGroup('Draft · no epic')).toEqual(['draft-1 · Refund automation']));
  });

  it('says a screen has nothing to show for a draft anken and points to its plan', async () => {
    server.use(http.get('*/api/v1/onboarding', () => HttpResponse.json([draft])));
    renderApp('/anken?anken=draft-1');
    expect(await screen.findByText('Refund automation has no epic yet')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Master schedule' })).toBeNull(); // made from the plan: nothing to plan there
    expect(screen.getByRole('link', { name: 'Detail plan' }).getAttribute('href')).toBe('/planning/detail?anken=draft-1');
    expect(await pickedLabel()).toBe('draft-1 · Refund automation');
  });

  it('asks nobody but the admin for the draft anken', async () => {
    server.use(http.get('*/api/v1/me', () => HttpResponse.json(meBa)));
    renderApp('/anken');
    await switcher();
    await waitFor(async () => expect((await ankenOptions()).length).toBeGreaterThan(1));
    fireEvent.click(await switcher());
    expect(screen.queryByRole('group', { name: 'Draft · no epic' })).toBeNull(); // GET /api/v1/onboarding is not called: an unhandled request fails the test
  });

  it('opens the Matrix and Tickets of a draft anken on the notice, not on another anken', async () => {
    server.use(http.get('*/api/v1/onboarding', () => HttpResponse.json([draft])));
    const { router } = renderApp('/matrix?anken=draft-1');
    await waitFor(() => expect(router.state.location.pathname).toBe('/anken/draft-1/matrix'));
    expect(await screen.findByText('Refund automation has no epic yet')).toBeTruthy();
    cleanup();
    const second = renderApp('/tickets?anken=draft-1');
    await waitFor(() => expect(second.router.state.location.pathname).toBe('/tickets/draft-1'));
    expect(await screen.findByText('Refund automation has no epic yet')).toBeTruthy();
  });
});

