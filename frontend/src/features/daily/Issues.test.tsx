import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { renderApp, server } from '../../test/renderApp';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => { cleanup(); server.resetHandlers(); localStorage.clear(); });
afterAll(() => server.close());

it('returns focus to the note action after dismissal and when saving replaces Add with the pencil', async () => {
  let note = '';
  const today = '2026-10-07';
  const key = 'PAY-1173';
  server.use(
    http.get('*/api/v1/daily', () => HttpResponse.json({
      today, live: true, auto_capture: 'off', snapshots: [], daily_phases: [], captured_at: null, captured_by: null,
      content: { date: today, epic: 'PAY-1100', title: 'Payment flow', pct: 0, diff_h: 0, plan_remain_h: 0, actual_remain_h: 0,
        groups: [], burndowns: [], typed: [{ type: 'qna', key, summary: 'Card limit', status: 'W', assignee_id: 'an',
          created: today, closed_on: null, held_days: 0, with_jm: false, note }] },
    })),
    http.put('*/api/v1/daily/notes/:key', async ({ request }) => {
      note = (await request.json() as { note: string }).note;
      return HttpResponse.json({ key, note });
    }),
  );
  renderApp('/daily?anken=PAY-1100');
  const add = await screen.findByText('Add a note…');
  expect(add.tagName).toBe('BUTTON');
  expect(screen.queryByTitle('Edit note on PAY-1173')).toBeNull();
  add.focus();
  fireEvent.click(add);
  expect(document.activeElement).toBe(screen.getByRole('textbox'));
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(document.activeElement).toBe(add);

  fireEvent.click(add);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Checking limit' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
  const pencil = await screen.findByTitle('Edit note on PAY-1173');
  await waitFor(() => expect(document.activeElement).toBe(pencil));
  fireEvent.click(pencil);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(document.activeElement).toBe(pencil);

  fireEvent.click(pencil);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
  const again = await screen.findByText('Add a note…');
  await waitFor(() => expect(document.activeElement).toBe(again));
});
