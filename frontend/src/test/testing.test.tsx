import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { groupsQuery } from '../features/testing/api';
import * as detailModel from '../features/testing/model/detail';
import { toolIssue } from '../features/testing/model/toolIssue';
import type { Schemas } from '../shared/api/types';
import meBa from './fixtures/me-ba.json';
import { burndownView, cases, dailyView, day, fileView, functions, release, releaseSummary, source, summary, tasks, testingConfig } from './fixtures/testing';
import { pickAnken } from './ankenSwitcher';
import { renderApp, server } from './renderApp';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => { cleanup(); server.resetHandlers(); localStorage.clear(); sessionStorage.clear(); });
afterAll(() => server.close());

const API = '*/api/v1/testing';
const ankenConfig = (settings = testingConfig) => ({ settings, own: [], group: null });
const reader = { ...meBa, permissions: { ...meBa.permissions, testing: 'read' } };
const pim = { ...reader, role: 'PIM', permissions: { ...reader.permissions, testing: 'write' } };
/** The requests the screen sent, as "METHOD path" plus the JSON body. */
let sent: { call: string; body: unknown }[] = [];

/** Notes a request the screen sent. */
async function log(request: Request) {
  const body = request.method === 'GET' || request.method === 'DELETE' ? undefined : await request.clone().json().catch(() => undefined);
  sent.push({ call: `${request.method} ${new URL(request.url).pathname.replace('/api/v1/testing', '')}`, body });
}

let current: Schemas['RunView'] | null;
let sourceReads: number;
function progress(file: string, state: Schemas['FileProgress']['state'] = 'done', overrides: Partial<Schemas['FileProgress']> = {}): Schemas['FileProgress'] {
  return { file, state, issues: [], sheets: [], already_up_to_date: false, can_update: false, ...overrides };
}
function issue(code: Schemas['ToolIssue']['code'], details: Partial<Schemas['ToolIssue']>): Schemas['ToolIssue'] {
  return { code, sheet: null, device: null, header_row: null, labels: null, scan_limit: null,
    field: null, sheet_value: null, tool_value: null, keywords: null, message: null, cells: null, ...details };
}
const ok = (row: number | null, ref: string | null, text: string | null = null): Schemas['Check'] =>
  ({ state: 'OK', row, ref, text, reason: null, expected: null, differences: [], cells: null });
const missing = (expected: string[]): Schemas['Check'] =>
  ({ ...ok(2, null), state: 'NG', reason: 'MISSING', expected, cells: [] });
const differs = (item: Schemas['Check'], ...differences: Schemas['Difference'][]): Schemas['Check'] =>
  ({ ...item, state: 'NG', reason: 'CHANGED', differences });
function report(sheet = 'Login', device = 'iPhone'): Schemas['SheetReport'] {
  return {
    sheet, in_workbook: true, expected_header: null, test_no: ok(2, 'A2', 'No.'), scope: ok(3, 'B3', '担当者'),
    result: ok(2, 'C2:G2'), device: ok(1, null),
    blocks: [{ no: 1, from: 'C2', to: 'G2', device: ok(1, 'C1', device), rows: ok(null, '4:9'), order: ok(2, null), columns: {
      result_col: ok(2, 'C2', '結果'), test_date_col: ok(2, 'D2', '確認日'), pic_col: ok(2, 'E2', '確認者'),
      ticket_id_col: ok(2, 'F2', 'チケット'), note_col: ok(2, 'G2', '備考'),
    } }],
  };
}
function addedBlock() {
  const sheet = report('Login', 'iPad');
  sheet.blocks[0].device = { ...ok(1, 'C1', 'iPad'), state: 'NG', reason: 'NOT_IN_TOOL_DATA' };
  return sheet;
}
function accepted(kind: Schemas['RunView']['kind'], files: Schemas['FileProgress'][] = []) {
  current = { run_id: crypto.randomUUID(), kind, running: false, files, total: files.length, completed: files.length,
    failed: files.filter((f) => f.state === 'failed').length, error: null };
  return HttpResponse.json({ ...current, running: true, completed: 0, failed: 0,
    files: files.map(({ file }) => progress(file, 'waiting')) }, { status: 202 });
}
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
function openClear() {
  fireEvent.click(button('More actions'));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Clear results…' }));
}
async function openFilters() {
  fireEvent.click(await screen.findByRole('button', { name: /^Filter( |$)/ }));
  return within(await screen.findByRole('dialog', { name: 'Filters' }));
}
const ready = () => waitFor(() => expect(button('Load').disabled).toBe(false));

beforeEach(() => {
  current = null;
  sourceReads = 0;
  sent = [];
  server.use(
    http.get('*/api/v1/testing-groups', () => HttpResponse.json([])),
    http.get(`${API}/config`, () => HttpResponse.json(testingConfig)),
    http.get(`${API}/:epic/config`, () => HttpResponse.json(ankenConfig())),
    http.get(`${API}/PAY-1100/source`, () => { sourceReads++; return HttpResponse.json(source); }),
    http.get(`${API}/PAY-1100/runs/current`, () => current ? HttpResponse.json(current) : new HttpResponse(null, { status: 204 })),
    http.post(`${API}/PAY-1100/runs/load`, async ({ request }) => { await log(request); return accepted('load'); }),
    http.get(`${API}/PAY-1100/summary`, () => HttpResponse.json(summary)),
    http.get(`${API}/PAY-1100/functions`, () => HttpResponse.json(functions)),
    http.get(`${API}/PAY-1100/tasks`, () => HttpResponse.json(tasks)),
    http.put(`${API}/PAY-1100/files/phase`, async ({ request }) => { await log(request); return HttpResponse.json(source); }),
    http.put(`${API}/PAY-1100/files/task`, async ({ request }) => { await log(request); return HttpResponse.json(source); }),
    http.post(`${API}/PAY-1100/auto-link`, async ({ request }) => { await log(request); return HttpResponse.json({ results: [], source }); }),
    http.get(`${API}/PAY-1100/burndown`, () => HttpResponse.json(burndownView)),
    http.put(`${API}/PAY-1100/source`, async ({ request }) => { await log(request); return HttpResponse.json(source); }),
    http.post(`${API}/PAY-1100/load`, async ({ request }) => { await log(request); return HttpResponse.json(source); }),
    http.post(`${API}/PAY-1100/upload`, async ({ request }) => { await log(request); return HttpResponse.json(source); }),
    http.post(`${API}/PAY-1100/files/remove`, async ({ request }) => { await log(request); return HttpResponse.json(source); }),
    http.delete(`${API}/PAY-1100/files/:id`, async ({ request }) => { await log(request); return HttpResponse.json(source); }),
    http.put(`${API}/PAY-1100/files/:id/function`, async ({ request }) => { await log(request); return HttpResponse.json(source); }),
  );
});

const asReader = () => server.use(http.get('*/api/v1/me', () => HttpResponse.json(reader)));
const row = async (name: string) => screen.findByRole('row', { name: new RegExp(name.replace('.', '\\.')) });

describe('Testing › Tool', () => {
  it('keeps compact global actions and the selection independent of the filters', async () => {
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    for (const name of ['Browse', 'Check TOOL_DATA (all 3)', 'Auto-detect functions', 'More actions']) {
      const action = button(name);
      expect(action.textContent).toBe('');
      expect(action.title).toContain(name);
    }
    expect(button('Load').title).toMatch(/until.*uploaded/);
    const actions = within(screen.getByRole('group', { name: 'File actions' }));
    expect(actions.getAllByRole('button').filter((b) => b.textContent).map((b) => b.textContent))
      .toEqual(['Create TOOL_DATA · 1', 'Upload all']);
    expect(screen.getByText(/^Loaded /)).toBeTruthy();
    const attention = button('Needs attention · 2');
    expect(attention.textContent).toBe('2');
    const description = document.getElementById(attention.getAttribute('aria-describedby') ?? '');
    expect(description?.className).toBe('sr-only');
    expect(attention.title).toBe('Needs attention · 2. ' + description?.textContent);
    expect(attention.querySelector('.lucide-check')).toBeNull();
    expect(attention.title).toContain('2 files have results to upload');
    const changed = screen.getByText('Changed 3');
    expect(changed.title).toContain('3 results differ');
    expect(screen.getByText(/3 results differ/).className).toBe('sr-only');
    expect(changed.tabIndex).toBe(0);
    expect(document.getElementById(changed.getAttribute('aria-describedby') ?? '')?.textContent).toBe(changed.title);
    fireEvent.click(screen.getByLabelText('Select TC_Sample_01.xlsx'));
    expect(screen.queryByRole('button', { name: /Check TOOL_DATA/ })).toBeNull();
    expect(screen.getByLabelText('Search files')).toBeTruthy();
    expect(button('Needs attention · 2')).toBe(attention);
    fireEvent.click(button('More actions'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Auto-detect all functions' }));
    await waitFor(() => expect(sent).toEqual([{ call: 'POST /PAY-1100/auto-link', body: { files: [8] } }]));
    expect(button('Upload · 1')).toBeTruthy();
    fireEvent.click(button('Clear selection'));
    expect(button('Upload all')).toBeTruthy();
    expect((screen.getByLabelText('Select TC_Sample_01.xlsx') as HTMLInputElement).checked).toBe(false);
  });

  it('keeps Upload all secondary when every counted file is current', async () => {
    server.use(http.get(API + '/PAY-1100/source', () => HttpResponse.json({ ...source, files: [source.files[3]] })));
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    expect(screen.queryByRole('button', { name: /^Create TOOL_DATA/ })).toBeNull();
    expect(button('Upload all').style.background).toBe('transparent');
    expect(button('Upload all').disabled).toBe(false);
    expect(button('Not in folder 0')).toBeTruthy();
    expect(button('Not tracked 0')).toBeTruthy();
    fireEvent.click(button('Upload all'));
    await waitFor(() => expect(sent.at(-1)?.body).toEqual({ files: [] }));
  });

  it('distinguishes Tasks with the same display name in the picker', async () => {
    server.use(http.get('*/api/v1/testing/PAY-1100/tasks', () => HttpResponse.json(tasks.map((t) => ({ ...t, phase: 'ITA', name: 'ITA Execute' })))));
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    fireEvent.click(button('Edit the link of TC_Sample_04.xlsx'));
    const picker = screen.getByLabelText('Task of TC_Sample_04.xlsx') as HTMLSelectElement;
    expect([...picker.options].map((o) => o.text)).toEqual(['Not linked', 'ITA Execute (BARO-14)', 'ITA Execute (BARO-19)']);
  });

  it('sends no revision: an Upload after another Load is not refused', async () => {
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    fireEvent.click(button('Upload all'));
    await waitFor(() => expect(sent.at(-1)?.body).toEqual({ files: [] }));
  });

  it('preserves Keep ticks and enabled actions across a background Source refetch', async () => {
    const { queryClient } = renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    openClear();
    const checked = (name: string) => (screen.getByRole('checkbox', { name }) as HTMLInputElement).checked;
    fireEvent.click(screen.getByRole('checkbox', { name: 'Pending' }));
    // Every Cancel row is kept as it is: Cancel and OOS are not choices.
    expect(screen.queryByRole('checkbox', { name: 'Cancel' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'Out Of Scope' })).toBeNull();
    expect(screen.getByText(/Cancel rows are always kept as they are/)).toBeTruthy();
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    server.use(http.get('*/api/v1/testing/PAY-1100/source', async () => {
      sourceReads++;
      await pending;
      return HttpResponse.json(source);
    }));
    const refresh = queryClient.refetchQueries({ queryKey: ['testing', 'PAY-1100', 'source'] });
    try {
      await waitFor(() => expect(sourceReads).toBe(2));
      expect(button('Upload all').disabled).toBe(false);
      expect(button('Preview').disabled).toBe(false);
      expect(checked('Pending')).toBe(true);
    } finally {
      release();
      await refresh;
    }
    await screen.findByRole('button', { name: 'Preview' });
    expect(checked('Pending')).toBe(true);
  });

  it('leaves Upload enabled while Source refreshes after Create', async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    let refreshing = false;
    let written = false;
    server.use(
      http.get('*/api/v1/testing/PAY-1100/source', async () => {
        if (!written) return HttpResponse.json(source);
        refreshing = true;
        await pending;
        return HttpResponse.json(source);
      }),
      http.post('*/api/v1/testing/PAY-1100/runs/tool-data', async ({ request }) => {
        const input = await request.json() as Schemas['ToolDataIn'];
        written = true;
        return accepted(input.operation, [progress(input.files[0])]);
      }),
    );
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    fireEvent.click(button(/^Create TOOL_DATA · 1/));
    try {
      await waitFor(() => expect(refreshing).toBe(true));
      await waitFor(() => expect(button('Upload all').disabled).toBe(false));
      fireEvent.click(button('Upload all'));
      await waitFor(() => expect(sent.at(-1)?.body).toEqual({ files: [] }));
    } finally {
      release();
    }
  });

  it('uses the Source returned by Upload without fetching it twice', async () => {
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    fireEvent.click(button('Upload all'));
    await screen.findByText('Uploaded 2 files');
    expect(sourceReads).toBe(1);
  });

  it('uses the selected anken’s result statuses for Clear', async () => {
    const settings = { ...testingConfig, result_status: JSON.stringify({ statuses: [{ key: 'X', label: 'Custom result' }] }) };
    server.use(http.get(`${API}/PAY-1100/config`, () => HttpResponse.json(ankenConfig(settings))));
    renderApp('/testing/tool?anken=PAY-1100');
    fireEvent.click(within(await row('TC_Sample_01.xlsx')).getByRole('checkbox'));
    await ready();
    openClear();
    expect(await screen.findByRole('checkbox', { name: 'Custom result' })).toBeTruthy();
  });

  it('keeps both Clear actions unavailable until configuration succeeds', async () => {
    let fail!: () => void;
    const config = new Promise<Response>((resolve) => { fail = () => resolve(HttpResponse.error()); });
    server.use(http.get('*/api/v1/testing/PAY-1100/config', () => config));
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    expect(button('More actions').disabled).toBe(true);
    fireEvent.click(button('Actions for TC_Sample_01.xlsx'));
    expect(screen.queryByRole('menuitem', { name: 'Clear results' })).toBeNull();
    fail();
    await screen.findByRole('alert');
    expect(button('More actions').disabled).toBe(true);
  });

  it('shows whether a file has TOOL_DATA as an icon, with no Cases column, block count or upload line', async () => {
    renderApp('/testing/tool?anken=PAY-1100');
    const withTool = within(await row('TC_Sample_04.xlsx'));
    expect(withTool.getByRole('img', { name: 'TOOL_DATA read' })).toBeTruthy();
    expect(within(await row('TC_Sample_03.xlsx')).getByRole('img', { name: 'No TOOL_DATA' })).toBeTruthy();
    const table = within(screen.getByRole('region', { name: 'Test case files' }));
    expect(table.queryByRole('columnheader', { name: 'Cases' })).toBeNull();
    expect(table.queryByText(/TOOL_DATA · \d+ blocks?/)).toBeNull();
    expect(table.queryByText(/^Uploaded by/)).toBeNull();
  });

  it('hides folder controls and unused columns on missing files', async () => {
    renderApp('/testing/tool?anken=PAY-1100&view=missing');
    const old = within(await row('Old.xlsx'));
    const files = within(screen.getByRole('region', { name: 'Test case files' }));
    expect(files.queryByText(/1 file needs TOOL_DATA/)).toBeNull();
    for (const name of [/^Create TOOL_DATA/, /^Check TOOL_DATA/, /^Upload all/, /^More actions$/]) {
      expect(files.queryByRole('button', { name })).toBeNull();
    }
    expect(files.getByText('Uploaded results kept on the server.')).toBeTruthy();
    expect(old.getByRole('checkbox', { name: 'Select Old.xlsx' })).toBeTruthy();
    expect(files.queryByRole('columnheader', { name: 'Next' })).toBeNull();
    expect(files.getAllByRole('columnheader')).toHaveLength(4);
    expect(old.getAllByRole('cell')).toHaveLength(4);
    expect(old.getByRole('button', { name: 'Actions for Old.xlsx' })).toBeTruthy();
    expect(old.getByRole('button', { name: 'Edit the link of Old.xlsx' })).toBeTruthy();
    expect(old.queryByText(/^Uploaded by/)).toBeNull();
    expect(files.getByRole('button', { name: /^Uploaded .* by Minh$/ }).querySelector('time')?.title).toBe('Uploaded by Minh');
  });

  it('keeps the bulk Upload selection across both non-folder views', async () => {
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    const names = ['TC_Sample_01.xlsx', 'TC_Sample_02.xlsx'];
    for (const name of names) fireEvent.click(screen.getByRole('checkbox', { name: 'Select ' + name }));
    const reads = sourceReads;
    fireEvent.click(button('Not in folder 1'));
    await row('Old.xlsx');
    expect(screen.queryByRole('button', { name: 'Clear selection' })).toBeNull();
    fireEvent.click(button('Not tracked 0'));
    await screen.findByText('Left out of workbook actions.');
    expect(screen.queryByRole('button', { name: 'Clear selection' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^(Create TOOL_DATA|Check TOOL_DATA|Upload |More actions)/ })).toBeNull();
    fireEvent.click(button('In folder 4'));
    await row(names[0]);
    expect(sourceReads).toBe(reads);
    expect(sent).toEqual([]);
    fireEvent.click(button('Upload · 2'));
    await waitFor(() => expect(sent.at(-1)?.body).toEqual({ files: names }));
  });

  it.each(['Cancel', 'Discard', 'Apply'])('keeps the bulk selection after row Clear and %s', async (action) => {
    const selected = ['TC_Sample_01.xlsx', 'TC_Sample_02.xlsx'];
    const other = 'TC_Sample_04.xlsx';
    const requests: unknown[] = [];
    server.use(http.post(`${API}/PAY-1100/clear`, async ({ request }) => {
      requests.push(await request.json());
      return HttpResponse.json([{ file: other, blocks: [], rows: 12, error: null, token: 'clear-1' }]);
    }));
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    const select = (name: string) => screen.getByRole('checkbox', { name: 'Select ' + name }) as HTMLInputElement;
    for (const name of selected) fireEvent.click(select(name));
    fireEvent.click(button('Actions for ' + other));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Clear results' }));
    expect(screen.getByText('Clear results of ' + other)).toBeTruthy();
    expect(select(other).checked).toBe(false);
    if (action === 'Cancel') {
      fireEvent.click(button('Cancel'));
      expect(requests).toEqual([]);
    } else {
      fireEvent.click(button('Preview'));
      const preview = await screen.findByRole('region', { name: 'Clear results' });
      fireEvent.click(within(preview).getByRole('button', { name: action }));
      await waitFor(() => expect(screen.queryByRole('region', { name: 'Clear results' })).toBeNull());
      const target = { files: [other], keep: [] };
      expect(requests).toEqual(action === 'Discard' ? [{ ...target, apply: false }]
        : [{ ...target, apply: false }, { ...target, apply: true, tokens: { [other]: 'clear-1' } }]);
    }
    for (const name of selected) expect(select(name).checked).toBe(true);
    expect(select(other).checked).toBe(false);
    openClear();
    expect(screen.getByText('Clear results of 2 files')).toBeTruthy();
  });

  it('shows Clear and its preview only in the folder and restores both without refetching', async () => {
    const file = 'TC_Sample_01.xlsx';
    const requests: unknown[] = [];
    server.use(http.post(`${API}/PAY-1100/clear`, async ({ request }) => {
      requests.push(await request.json());
      return HttpResponse.json([{ file, blocks: [], rows: 12, error: null, token: 'clear-1' }]);
    }));
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    const reads = sourceReads;
    const leaveAndReturn = async () => {
      for (const tab of ['Not in folder 1', 'Not tracked 0']) {
        fireEvent.click(button(tab));
        await waitFor(() => expect(button(tab).getAttribute('aria-pressed')).toBe('true'));
        expect(screen.queryByRole('group', { name: 'Keep these results' })).toBeNull();
        expect(screen.queryByRole('region', { name: 'Clear results' })).toBeNull();
      }
      fireEvent.click(button('In folder 4'));
      await row(file);
    };
    fireEvent.click(within(await row(file)).getByRole('checkbox'));
    openClear();
    const pending = () => screen.getByRole('checkbox', { name: 'Pending' }) as HTMLInputElement;
    fireEvent.click(pending());
    await leaveAndReturn();
    expect(pending().checked).toBe(true);
    expect(requests).toEqual([]);
    fireEvent.click(button('Preview'));
    await screen.findByRole('region', { name: 'Clear results' });
    await leaveAndReturn();
    const preview = within(screen.getByRole('region', { name: 'Clear results' }));
    expect(preview.getByText(file)).toBeTruthy();
    expect(preview.getByText('12 rows')).toBeTruthy();
    expect(requests).toEqual([{ files: [file], keep: ['Pending'], apply: false }]);
    expect(sourceReads).toBe(reads);
    expect(sent).toEqual([]);
  });

  it('keeps progress and result actions across file views and opens failures in the folder', async () => {
    const name = source.files[0].name;
    current = { run_id: 'check-1', kind: 'check', running: true, total: 1, completed: 0, failed: 0,
      error: null, files: [progress(name, 'working')] };
    renderApp('/testing/tool?anken=PAY-1100&view=missing');
    await row('Old.xlsx');
    expect(await screen.findByRole('progressbar', { name: 'Checking TOOL_DATA' })).toBeTruthy();
    fireEvent.click(button('Not tracked 0'));
    await waitFor(() => expect(button('Not tracked 0').getAttribute('aria-pressed')).toBe('true'));
    current = { ...current, running: false, completed: 1, failed: 1, files: [progress(name, 'failed', { can_update: true })] };
    const summary = within(await screen.findByRole('region', { name: 'Check TOOL_DATA' }));
    expect(summary.getByRole('button', { name: 'Update TOOL_DATA in 1 file' })).toBeTruthy();
    expect(summary.getByRole('button', { name: 'Dismiss' })).toBeTruthy();
    fireEvent.click(summary.getByRole('button', { name: 'View failures' }));
    await row(name);
    expect(button('In folder 4').getAttribute('aria-pressed')).toBe('true');
    expect(button('Needs attention · 3').getAttribute('aria-pressed')).toBe('true');
    expect(button('Needs attention · 3').querySelector('.lucide-check')).toBeTruthy();
  });

  it('keeps row selection after Create and Upload so bulk Upload still targets only the selection', async () => {
    const [other, , missing] = source.files;
    let created = false;
    let uploaded = false;
    const view = () => HttpResponse.json({ ...source, files: source.files.map((f) =>
      created && f.name === missing.name ? { ...f, has_tool_data: true, blocks: 1, id: uploaded ? 21 : null } : f) });
    server.use(
      http.get(`${API}/PAY-1100/source`, view),
      http.post(`${API}/PAY-1100/runs/tool-data`, () => {
        created = true;
        return accepted('create', [progress(missing.name)]);
      }),
      http.post(`${API}/PAY-1100/upload`, async ({ request }) => {
        sent.push({ call: 'upload', body: await request.json() });
        uploaded = true;
        return view();
      }),
    );
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    const target = within(await row(missing.name));
    const checkbox = target.getByRole('checkbox') as HTMLInputElement;
    fireEvent.click(checkbox);
    fireEvent.click(target.getByRole('button', { name: 'Create' }));
    await target.findByText('Ready to upload');
    expect(checkbox.checked).toBe(true);
    expect(button('Upload · 1').disabled).toBe(false);

    const second = within(await row(other.name)).getByRole('checkbox') as HTMLInputElement;
    fireEvent.click(second);
    fireEvent.click(target.getByRole('button', { name: 'Upload' }));
    await screen.findByText('Uploaded 1 file');
    expect(sent[0].body).toEqual({ files: [missing.name] });
    expect(checkbox.checked).toBe(true);
    expect(second.checked).toBe(true);
    fireEvent.click(button('Upload · 2'));
    await screen.findByRole('button', { name: 'Upload all' });
    expect(sent[1].body).toEqual({ files: [other.name, missing.name] });
    expect(checkbox.checked).toBe(false);
    expect(second.checked).toBe(false);
  });

  it('keeps row selection through failed Create, Retry, Check and Update', async () => {
    const [other, target, missing] = source.files;
    let attempts = 0;
    server.use(http.post(`${API}/PAY-1100/runs/tool-data`, async ({ request }) => {
      const { operation } = await request.json() as Schemas['ToolDataIn'];
      if (operation === 'create') return accepted(operation, [progress(missing.name, ++attempts === 1 ? 'failed' : 'done')]);
      return accepted(operation, [operation === 'check' ? progress(target.name, 'failed', { can_update: true }) : progress(target.name)]);
    }));
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    const box = (name: string) => screen.getByRole('checkbox', { name: 'Select ' + name }) as HTMLInputElement;
    for (const f of [other, target, missing]) fireEvent.click(box(f.name));
    const create = within(await row(missing.name));
    fireEvent.click(create.getByRole('button', { name: 'Create' }));
    await create.findByText('Create failed');
    expect(box(missing.name).checked).toBe(true);
    fireEvent.click(create.getByRole('button', { name: 'Retry' }));
    await create.findByText('Success');
    expect(box(missing.name).checked).toBe(true);
    expect(box(target.name).checked).toBe(true);
    const check = within(await row(target.name));
    fireEvent.click(check.getByRole('button', { name: 'Actions for ' + target.name }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Check TOOL_DATA' }));
    await check.findByText('TOOL_DATA differs');
    expect(box(target.name).checked).toBe(true);
    fireEvent.click(check.getByRole('button', { name: 'Update' }));
    await check.findByText('Success');
    expect(box(target.name).checked).toBe(true);
    expect(box(other.name).checked).toBe(true);
  });

  it('separates the repairable count from other failed files', async () => {
    server.use(http.post(`${API}/PAY-1100/runs/tool-data`, () => accepted('check', [
      progress(source.files[0].name, 'failed', { can_update: true }), progress(source.files[1].name, 'failed'),
    ])));
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    fireEvent.click(button('Check TOOL_DATA (all 3)'));
    await screen.findByText('TOOL_DATA differs');
    expect(screen.getByText(/1 to update/).textContent).toContain('1 file with errors');
  });

  it('shows the failed Update reason before the earlier Load error', async () => {
    const error = 'Run Check, then Update.';
    const message = 'Close the workbook in Excel and try again.';
    const file = { ...source.files[0], state: 'error', error, has_tool_data: true };
    server.use(
      http.get(`${API}/PAY-1100/source`, () => HttpResponse.json({ ...source, files: [file] })),
      http.post(`${API}/PAY-1100/runs/tool-data`, async ({ request }) => {
        const { operation } = await request.json() as Schemas['ToolDataIn'];
        return accepted(operation, [progress(file.name, 'failed', operation === 'check'
          ? { can_update: true } : { issues: [issue('FILE_ERROR', { message })] })]);
      }),
    );
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    const workbook = within(await row(file.name));
    fireEvent.click(workbook.getByRole('button', { name: 'Check' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Update TOOL_DATA in 1 file' }));
    const expand = await workbook.findByRole('button', { name: 'Show all 2 issues' });
    expect(workbook.getByText(message)).toBeTruthy();
    expect(workbook.queryByText(error)).toBeNull();
    fireEvent.click(expand);
    expect(workbook.getByRole('listitem').textContent).toBe(error);
  });

  it('only offers issue disclosure when extra text is available', async () => {
    const message = 'x'.repeat(90);
    server.use(http.post(`${API}/PAY-1100/runs/tool-data`, () => accepted('check',
      [message, message + 'y'].map((text, i) => progress(source.files[i].name, 'failed', {
        issues: [issue('FILE_ERROR', { message: text })],
      })))));
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    fireEvent.click(button('Check TOOL_DATA (all 3)'));
    await screen.findByText(message);
    expect(within(await row(source.files[0].name)).queryByRole('button', { name: 'Details' })).toBeNull();
    fireEvent.click(within(await row(source.files[1].name)).getByRole('button', { name: 'Details' }));
    expect(screen.getByText(message + 'y')).toBeTruthy();
  });

  it('checks one file and updates its repairable difference without touching another checked file', async () => {
    const asked: unknown[] = [];
    const [a, b] = source.files.slice(0, 2).map((f) => ({ ...f, state: 'same', task: functions[0].task, function: 'Login' }));
    const diff = issue('BLOCK_ADDED', { sheet: 'Login', device: 'iPad' });
    server.use(
      http.get(`${API}/PAY-1100/source`, () => HttpResponse.json({ ...source, files: [a, b] })),
      http.post(`${API}/PAY-1100/runs/tool-data`, async ({ request }) => {
        const body = await request.json() as Schemas['ToolDataIn'];
        asked.push(body);
        return accepted(body.operation, (body.files ?? []).map((file) => body.operation === 'check'
          ? progress(file, 'failed', { issues: [diff], can_update: true, sheets: [addedBlock()] }) : progress(file)));
      }),
    );
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    const healthy = within(await row(a.name));
    expect(healthy.queryByRole('button', { name: 'Check' })).toBeNull();
    fireEvent.click(healthy.getByRole('button', { name: 'Actions for ' + a.name }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Check TOOL_DATA' }));
    await screen.findByText('TOOL_DATA differs');
    expect(asked[0]).toEqual({ operation: 'check', files: [a.name] });
    expect(screen.queryByText('Every file is up to date.')).toBeNull();
    fireEvent.click(button('Check TOOL_DATA (all 2)'));
    await screen.findByRole('button', { name: 'Update TOOL_DATA in 2 files' });
    expect(button('Needs attention · 2')).toBeTruthy();
    fireEvent.click(within(await row(b.name)).getByRole('button', { name: 'Update' }));
    await waitFor(() => expect(asked.at(-1)).toEqual({ operation: 'update', files: [b.name] }));
  });

  it.each(['create', 'update'] as const)('forces only the selected wrong-order file after a failed %s', async (operation) => {
    const names = ['A/Login.xlsx', 'B/Login.xlsx'];
    const sheet = report();
    const cells = [
      { ref: 'C2', text: '結果' }, { ref: 'D2', text: '確認者' }, { ref: 'E2', text: '確認日' },
      { ref: 'F2', text: 'Ticket' }, { ref: 'G2', text: 'Note' },
    ];
    const block = sheet.blocks[0];
    block.columns.pic_col = ok(2, 'D2', '確認者');
    block.columns.test_date_col = ok(2, 'E2', '確認日');
    block.order = { ...ok(2, null), state: 'NG', reason: 'WRONG_ORDER', cells };
    const order = issue('RESULT_COLUMNS_ORDER', { sheet: 'Login', device: 'iPhone', header_row: 2, cells });
    expect(toolIssue(order)).toContain('D2 “確認者” → E2 “確認日”');
    const template = source.files[operation === 'create' ? 2 : 0];
    server.use(
      http.get(`${API}/PAY-1100/source`, () => HttpResponse.json({ ...source, files: names.map((name) => ({ ...template, name })) })),
      http.post(`${API}/PAY-1100/runs/tool-data`, async ({ request }) => {
        await log(request);
        const body = await request.json() as Schemas['ToolDataIn'];
        if (body.force) return accepted(operation, [progress(names[0])]);
        return accepted(body.operation, [
          progress(names[0], 'failed', { issues: [order], sheets: [sheet], can_update: body.operation === 'check' }),
          progress(names[1], 'failed', { issues: [order, issue('RESULT_COLUMNS_MISSING', { sheet: 'Search' })], sheets: [sheet] }),
        ]);
      }),
    );
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    const target = within(await row(names[0]));
    if (operation === 'update') {
      fireEvent.click(button('Check TOOL_DATA (all 2)'));
      fireEvent.click(await target.findByRole('button', { name: 'Details' }));
      expect(screen.queryByRole('button', { name: /^Force/ })).toBeNull();
      fireEvent.click(button('Close'));
      fireEvent.click(await target.findByRole('button', { name: 'Update' }));
      await target.findByText('Update failed');
    } else {
      fireEvent.click(button('Create TOOL_DATA · 2'));
      fireEvent.click(await within(await row(names[1])).findByRole('button', { name: 'Details' }));
      expect(screen.queryByRole('button', { name: /^Force/ })).toBeNull();
      fireEvent.click(button('Close'));
    }
    await target.findByText('1 sheet with errors · 1 error');
    fireEvent.click(target.getByRole('button', { name: 'Details' }));
    const popup = within(screen.getByRole('dialog'));
    expect(popup.getAllByLabelText('Error')).toHaveLength(1);
    const message = popup.getByText(/Wrong order/).textContent;
    expect(message).toContain('Expected Result → Test date → PIC → Ticket ID → Note');
    expect(message).toContain('Found C2 “結果” → D2 “確認者” → E2 “確認日” → F2 “Ticket” → G2 “Note”');
    expect(popup.getByText(`Force ${operation} writes TOOL_DATA with each result column where its label is, even when they are out of order.`)).toBeTruthy();
    fireEvent.click(popup.getByRole('button', { name: `Force ${operation}` }));
    await waitFor(() => expect(sent.at(-1)?.body).toEqual({ operation, files: [names[0]], force: true }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('shows a failed Check as a summary and opens a table of what was read on each sheet with an error', async () => {
    const sheet = report();
    sheet.result = ok(2, 'C2:K2');
    const cells = [{ ref: 'H1', text: 'Pixel' }];
    sheet.blocks.push({ no: 2, from: 'H2', to: 'K2', rows: null, order: null, columns: {},
      device: { ...ok(1, 'H1', 'Pixel'), state: 'NG', reason: 'INVALID', cells } });
    const header = { test_no_col: ['No.'], scope_col: ['担当者'] };
    const other = { ...report('Search'), expected_header: header, test_no: null, scope: null, device: null, result: null, blocks: [] };
    server.use(http.post(`${API}/PAY-1100/runs/tool-data`, () => accepted('check', [
      progress(source.files[0].name, 'failed', { issues: [issue('DEVICE_INVALID', { sheet: 'Login', cells, header_row: 2 }),
        issue('HEADER_NOT_FOUND', { sheet: 'Search', labels: header, scan_limit: 100 })], sheets: [sheet, other] }),
    ])));
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    const failed = within(await row(source.files[0].name));
    fireEvent.click(failed.getByRole('button', { name: 'Actions for ' + source.files[0].name }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Check TOOL_DATA' }));
    expect(await failed.findByText('2 sheets with errors · 2 errors')).toBeTruthy();
    expect(failed.getByText(/Device name is invalid/).textContent).toContain('H1 “Pixel”');
    const details = failed.getByRole('button', { name: 'Details' });
    fireEvent.click(details);
    const popup = screen.getByRole('dialog', { name: `Errors in ${source.files[0].name}` });
    expect(popup.closest('table')).toBeNull();
    const dialog = within(popup);
    const [login, search] = dialog.getAllByRole('region');
    expect(within(login).getByRole('row', { name: 'Block 2' }).closest('table')).toBeTruthy();
    expect(within(login).getByText('Header rows 2–3')).toBeTruthy();
    expect(within(search).getByText('Header not found')).toBeTruthy();
    expect(within(search).getByText(/Test No. “No.” · Scope “担当者”/)).toBeTruthy();
    const block2 = within(dialog.getByRole('row', { name: 'Block 2' }));
    expect(block2.getByText('H1')).toBeTruthy();
    expect(block2.getByText('“Pixel”')).toBeTruthy();
    expect(block2.getAllByLabelText('Not read')).toHaveLength(7);
    expect(dialog.getAllByLabelText('Error')).toHaveLength(2);
    expect(within(dialog.getByRole('row', { name: 'Block 1' })).getAllByLabelText('OK')).toHaveLength(8);
    const close = dialog.getByRole('button', { name: 'Close' });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(dialog.getByRole('row', { name: 'Block 2' }).closest('[tabindex]'));
    fireEvent.keyDown(document.activeElement ?? popup, { key: 'Tab' });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(details);
  });

  it.each([true, false])('shows a single workbook error when no sheet qualifies, managed scope %s', async (managed) => {
    const labels = { test_no_col: ['No.'], ...(managed ? { scope_col: ['Owner'] } : {}) };
    server.use(http.post(`${API}/PAY-1100/runs/tool-data`, () => accepted('create', [
      progress(source.files[2].name, 'failed', { issues: [issue('NO_TEST_SHEET', { labels, scan_limit: 42 })] }),
    ])));
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    const file = within(await row(source.files[2].name));
    fireEvent.click(file.getByRole('button', { name: 'Create' }));
    await file.findByText('1 workbook error');
    fireEvent.click(file.getByRole('button', { name: 'Details' }));
    const popup = within(screen.getByRole('dialog'));
    expect(popup.getByText('No test case sheet found')).toBeTruthy();
    expect(popup.getByText(/No\.\s*”.*first 42 rows/).textContent?.includes('Owner')).toBe(managed);
    expect(popup.getAllByLabelText('Error')).toHaveLength(1);
    expect(popup.queryByRole('region')).toBeNull();
    fireEvent.click(popup.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows only the failed Update findings after a repairable Check', async () => {
    const file = source.files[0].name;
    const login = report();
    const changes = [
      { device: 'iPhone', field: 'start_row', tool_value: '3', sheet_value: '4' },
      { device: 'iPhone', field: 'end_row', tool_value: '10', sheet_value: '9' },
    ];
    login.blocks[0].rows = differs(ok(null, '4:9'), ...changes);
    const labels = { test_no_col: ['No.'], scope_col: ['担当者'] };
    const partial = { ...report(), expected_header: labels, scope: { ...missing(labels.scope_col), row: null },
      result: null, device: null, blocks: [] };
    server.use(http.post(`${API}/PAY-1100/runs/tool-data`, async ({ request }) => {
      const { operation } = await request.json() as Schemas['ToolDataIn'];
      return accepted(operation, [progress(file, 'failed', operation === 'check' ? {
        can_update: true, sheets: [login], issues: changes.map((change) => issue('FIELD_CHANGED', { sheet: 'Login', ...change })),
      } : {
        sheets: [partial], issues: [issue('HEADER_NOT_FOUND', { sheet: 'Login', labels, scan_limit: 100 })],
      })]);
    }));
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    const target = within(await row(file));
    fireEvent.click(button(/^Check TOOL_DATA \(all /));
    await target.findByText('1 sheet with errors · 1 error');
    fireEvent.click(target.getByRole('button', { name: 'Details' }));
    expect(screen.getByText(/iPhone start row · TOOL_DATA 3 · Sheet 4/).textContent).toContain('iPhone end row · TOOL_DATA 10 · Sheet 9');
    expect(screen.getAllByLabelText('Error')).toHaveLength(1);
    fireEvent.click(button('Close'));
    fireEvent.click(await target.findByRole('button', { name: 'Update' }));
    await target.findByText('Update failed');
    fireEvent.click(target.getByRole('button', { name: 'Details' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Header not found')).toBeTruthy();
    expect(dialog.getByText('A2')).toBeTruthy();
    expect(dialog.getAllByLabelText('OK')).toHaveLength(1);
    expect(dialog.getAllByLabelText('Error')).toHaveLength(1);
    expect(dialog.queryByText(/start row/)).toBeNull();
    fireEvent.click(screen.getByRole('dialog').parentElement as HTMLElement);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps partial Create failures on their own paths, expands issues and retries one file', async () => {
    const names = ['A/Login.xlsx', 'B/Login.xlsx', 'C/Login.xlsx'];
    const asked: unknown[] = [];
    const errors = ['First problem', 'Another problem'].map((message) => issue('FILE_ERROR', { message }));
    server.use(
      http.get(`${API}/PAY-1100/source`, () => HttpResponse.json({ ...source, files: [
        ...names.map((name) => ({ ...source.files[2], name })),
        { ...source.files[0], name: 'Broken.xlsx', state: 'error', error: 'Missing Scope mapping' }, source.files[0],
      ] })),
      http.post(`${API}/PAY-1100/runs/tool-data`, async ({ request }) => {
        asked.push(await request.json());
        return accepted('create', [progress(names[0]), progress(names[1], 'failed', { issues: errors }), progress(names[2])]);
      }),
    );
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    fireEvent.click(button('Create TOOL_DATA · 3'));
    const summary = await screen.findByRole('region', { name: 'Create TOOL_DATA' });
    expect(summary.textContent).toContain('3 files · 2 successful · 1 failed');
    expect(screen.getAllByText(/^[ABC]\/Login\.xlsx$/).map((el) => el.textContent)).toEqual(names);
    const failed = within(await row(names[1]));
    expect(failed.getByText('First problem')).toBeTruthy();
    expect(failed.queryByText('Another problem')).toBeNull();
    const details = failed.getByRole('button', { name: 'Show all 2 issues' });
    fireEvent.click(details);
    expect(details.getAttribute('aria-expanded')).toBe('true');
    expect(failed.getByText('Another problem')).toBeTruthy();
    fireEvent.click(button('View failures'));
    await waitFor(() => expect(button('Needs attention · 4').getAttribute('aria-pressed')).toBe('true'));
    expect(screen.queryByText('TC_Sample_01.xlsx')).toBeNull();
    fireEvent.click(failed.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(asked.at(-1)).toEqual({ operation: 'create', files: [names[1]] }));
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText('First problem')).toBeNull();
    expect(screen.getByText('Missing Scope mapping')).toBeTruthy();
  });

  it('shows server uploads before Load, then promotes Upload and keeps the all-files request', async () => {
    let loaded = false;
    const files = [source.files[1], source.files[3]];
    server.use(
      http.get(`${API}/PAY-1100/source`, () => HttpResponse.json(loaded ? { ...source, files }
        : { ...source, loaded_at: null, files: files.map((f) => ({ ...f, state: 'uploaded' })) })),
      http.post(`${API}/PAY-1100/runs/load`, () => { loaded = true; return accepted('load'); }),
    );
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    expect(button('On the server 2')).toBeTruthy();
    expect(button('Load').style.background).toBe('var(--button-primary-bg)');
    expect(screen.queryByRole('button', { name: /Not in folder/ })).toBeNull();
    fireEvent.click(button('Load'));
    await screen.findByRole('button', { name: 'In folder 2' });
    expect(button('Load').style.background).toBe('transparent');
    expect(button('Upload all').style.background).toBe('var(--button-primary-bg)');
    expect(screen.getByText('Changed 3')).toBeTruthy();
    fireEvent.click(button('Upload all'));
    await waitFor(() => expect(sent.at(-1)?.body).toEqual({ files: [] }));
  });

  it('creates and uploads one workbook, links it to the Execute Task asked for, then auto-detects its function', async () => {
    const file = source.files[2];
    const created = { ...file, has_tool_data: true, blocks: 1, cases: 30 };
    const uploaded = { ...created, id: 12, state: 'same', name: 'ITA-Execute_Checkout.xlsx' };
    const tasked = { ...uploaded, task_key: 'BARO-14', task: 'ITA Execute', phase: 'ITA' };
    const linked = { ...tasked, function: 'Checkout' };
    let files: unknown[] = [{ ...file, name: uploaded.name }, source.files[0]];
    const view = () => HttpResponse.json({ ...source, files });
    server.use(
      http.get(`${API}/PAY-1100/source`, view),
      http.post(`${API}/PAY-1100/runs/tool-data`, async () => {
        files = [{ ...created, name: uploaded.name }, source.files[0]];
        return accepted('create', [progress(uploaded.name)]);
      }),
      http.post(`${API}/PAY-1100/upload`, async ({ request }) => {
        expect(await request.json()).toEqual({ files: [uploaded.name] });
        files = [uploaded, source.files[0]];
        return view();
      }),
      http.put(`${API}/PAY-1100/files/phase`, async ({ request }) => {
        await log(request);
        files = [{ ...uploaded, phase: 'ITA' }, source.files[0]];
        return view();
      }),
      http.put(`${API}/PAY-1100/files/task`, async ({ request }) => {
        await log(request);
        files = [tasked, source.files[0]];
        return view();
      }),
      http.post(`${API}/PAY-1100/auto-link`, async ({ request }) => {
        await log(request);
        files = [linked, source.files[0]];
        return HttpResponse.json({ results: [{ file_id: 12, file: uploaded.name, function: 'Checkout', outcome: 'linked' }], source: { ...source, files } });
      }),
    );
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    const target = within(await row(uploaded.name));
    fireEvent.click(target.getByRole('button', { name: 'Create' }));
    await target.findByText('Ready to upload');
    fireEvent.click(target.getByRole('button', { name: 'Upload' }));
    const ask = await screen.findByRole('region', { name: 'Link the files just uploaded' });
    const task = within(ask).getByRole('combobox', { name: 'Task of the files just uploaded' }) as HTMLSelectElement;
    const phase = within(ask).getByLabelText('Phase of the files just uploaded');
    expect(phase.id).toBe(within(ask).getByText('Phase').getAttribute('for'));
    expect(document.activeElement).toBe(phase);
    expect(task.id).toBe(within(ask).getByText('Task').getAttribute('for'));
    expect(task.disabled).toBe(true);
    expect(button('Link').disabled).toBe(true);
    fireEvent.change(within(ask).getByLabelText('Phase of the files just uploaded'), { target: { value: 'ITA' } });
    expect([...task.options].map((o) => o.text)).toEqual(['Task (optional)', 'ITA Execute']);
    fireEvent.change(task, { target: { value: 'BARO-14' } });
    fireEvent.click(within(ask).getByRole('button', { name: 'Link' }));
    await waitFor(() => expect(sent.at(-1)).toEqual({ call: 'PUT /PAY-1100/files/task', body: { files: [12], task: 'BARO-14' } }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Link the files just uploaded' })).toBeNull());
    fireEvent.click(await within(await row(uploaded.name)).findByRole('button', { name: 'Auto-detect' }));
    await waitFor(() => expect(sent.at(-1)).toEqual({ call: 'POST /PAY-1100/auto-link', body: { files: [12] } }));
    expect(await screen.findByText('Linked 1 file to its function')).toBeTruthy();
    expect(await within(await row(uploaded.name)).findByText('ITA Execute › Checkout')).toBeTruthy();
    fireEvent.click(button('Edit the link of ' + uploaded.name));
    const edit = within(await row(uploaded.name)).getByRole('combobox', { name: 'Function of ' + uploaded.name });
    fireEvent.keyDown(edit, { key: 'Escape' });
    expect(document.activeElement).toBe(button('Edit the link of ' + uploaded.name));
  });

  it('asks nothing after re-uploading a file with a Phase, so its Task and function stay', async () => {
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    fireEvent.click(within(await row('TC_Sample_02.xlsx')).getByRole('button', { name: 'Upload' }));
    await waitFor(() => expect(sent.some((r) => r.call === 'POST /PAY-1100/upload')).toBe(true));
    expect(await screen.findByText('Uploaded 1 file')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Link the files just uploaded' })).toBeNull();
    expect(sent.some((r) => r.call.startsWith('PUT'))).toBe(false);
  });

  it('asks only about the uploads with no Phase after Upload all', async () => {
    server.use(http.post(`${API}/PAY-1100/upload`, async ({ request }) => {
      await log(request);
      return HttpResponse.json({ ...source, files: source.files.map((f) => f.name === 'TC_Sample_01.xlsx' ? { ...f, id: 20, state: 'same' } : f) });
    }));
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    fireEvent.click(button('Upload all'));
    const ask = within(await screen.findByRole('region', { name: 'Link the files just uploaded' }));
    expect(ask.getByText('Link the file just uploaded')).toBeTruthy();
    fireEvent.change(ask.getByLabelText('Phase of the files just uploaded'), { target: { value: 'ITB' } });
    fireEvent.click(ask.getByRole('button', { name: 'Link' }));
    await waitFor(() => expect(sent.filter((r) => r.call.startsWith('PUT')))
      .toEqual([{ call: 'PUT /PAY-1100/files/phase', body: { files: [20], phase: 'ITB' } }]));
  });

  it('links only checked uploads, keeping the selection for a Task of their common Phase', async () => {
    const mixed = source.files.map((f) => f.id === 8 ? { ...f, phase: null, task_key: null, task: null } : f);
    server.use(
      http.get(`${API}/PAY-1100/source`, () => HttpResponse.json({ ...source, files: mixed })),
      http.get(`${API}/PAY-1100/tasks`, () => HttpResponse.json([...tasks, { ...tasks[0], key: 'T3', name: 'ITA Prepare', functions: [] }])),
    );
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    expect(screen.queryByLabelText('Phase for selected files')).toBeNull();
    fireEvent.click(screen.getByLabelText('Select TC_Sample_01.xlsx'));
    expect(screen.queryByLabelText('Phase for selected files')).toBeNull();
    for (const name of ['TC_Sample_02.xlsx', 'TC_Sample_04.xlsx']) fireEvent.click(screen.getByLabelText('Select ' + name));
    expect(button('Link Task').disabled).toBe(true);
    expect(button('Link Task').textContent).toBe('');
    expect(button('Link Phase').textContent).toBe('');
    expect(screen.getByText('2 uploaded')).toBeTruthy();
    expect((screen.getByLabelText('Task for selected files') as HTMLSelectElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Phase for selected files'), { target: { value: 'ITA' } });
    fireEvent.click(button('Link Phase'));
    await waitFor(() => expect((screen.getByLabelText('Task for selected files') as HTMLSelectElement).disabled).toBe(false));
    const task = screen.getByLabelText('Task for selected files') as HTMLSelectElement;
    expect([...task.options].map((o) => o.text)).toEqual(['Pick a Task', 'ITA Execute', 'ITA Prepare']);
    fireEvent.change(task, { target: { value: 'T3' } });
    fireEvent.click(button('Link Task'));
    await waitFor(() => expect(sent).toEqual([
      { call: 'PUT /PAY-1100/files/phase', body: { files: [7, 8], phase: 'ITA' } },
      { call: 'PUT /PAY-1100/files/task', body: { files: [7, 8], task: 'T3' } },
    ]));
  });

  it('closes the upload question without a link', async () => {
    server.use(http.post(`${API}/PAY-1100/upload`, () => HttpResponse.json({ ...source,
      files: source.files.map((f) => f.name === 'TC_Sample_01.xlsx' ? { ...f, id: 20, state: 'same' } : f) })));
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    fireEvent.click(within(await row('TC_Sample_01.xlsx')).getByRole('button', { name: 'Upload' }));
    const ask = await screen.findByRole('region', { name: 'Link the files just uploaded' });
    fireEvent.click(within(ask).getByRole('button', { name: 'Not now' }));
    expect(screen.queryByRole('region', { name: 'Link the files just uploaded' })).toBeNull();
    expect(sent.some((r) => r.call.startsWith('PUT /PAY-1100/files/'))).toBe(false);
  });

  it('keeps hidden selections for Upload while Check includes all checkable files', async () => {
    const asked: unknown[] = [];
    server.use(http.post(`${API}/PAY-1100/runs/tool-data`, async ({ request }) => {
      asked.push(await request.json());
      return accepted('check');
    }));
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select TC_Sample_01.xlsx' }));
    fireEvent.click(button('Needs attention · 2'));
    await screen.findByText(/1 hidden/);
    expect(screen.queryByRole('button', { name: /^Create TOOL_DATA/ })).toBeNull();
    fireEvent.click(button('More actions'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Check TOOL_DATA in all 3' }));
    await screen.findByRole('region', { name: 'Check TOOL_DATA' });
    expect(asked).toEqual([{ operation: 'check', files: ['TC_Sample_01.xlsx', 'TC_Sample_02.xlsx', 'TC_Sample_04.xlsx'] }]);
    fireEvent.click(button('Upload · 1'));
    await waitFor(() => expect(sent.at(-1)?.body).toEqual({ files: ['TC_Sample_01.xlsx'] }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Clear selection' })).toBeNull());
  });

  it('separates folder files from historical uploads and prioritises Create in a mixed folder', async () => {
    const { router } = renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    expect(button('In folder 4').getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByText('Old.xlsx')).toBeNull();
    expect(button('Create TOOL_DATA · 1').style.background).toBe('var(--button-primary-bg)');
    expect(button('Upload all').style.background).toBe('transparent');
    expect(screen.getByText(/1 file needs TOOL_DATA/)).toBeTruthy();
    expect(screen.getByText(/2 files have results to upload/)).toBeTruthy();
    expect(screen.getByText(/1 to link to a function/)).toBeTruthy();
    fireEvent.click(button('Needs attention · 2'));
    await waitFor(() => expect(router.state.location.search.attention).toBe(true));
    expect(screen.queryByText('TC_Sample_01.xlsx')).toBeNull();
    expect(screen.queryByText('TC_Sample_02.xlsx')).toBeNull();
    expect(within(await row('TC_Sample_03.xlsx')).getByText('Needs TOOL_DATA')).toBeTruthy();
    expect(within(await row('TC_Sample_04.xlsx')).getByText('ITA Execute · Function not linked')).toBeTruthy();
    fireEvent.click(button('Not in folder 1'));
    await row('Old.xlsx');
    expect(router.state.location.search.view).toBe('missing');
    expect(router.state.location.search.attention).toBeUndefined();
    const switched = router.buildLocation({ to: '/testing/tool', search: { anken: 'PAY-1213', view: 'untracked', attention: true } });
    expect(switched.searchStr).not.toContain('view=');
    expect(switched.searchStr).not.toContain('attention=');
    expect(screen.queryByRole('button', { name: /Needs attention/ })).toBeNull();
  });

  it('shows the Testing tab to readers and opens Summary', async () => {
    asReader();
    renderApp('/testing?anken=PAY-1100');
    const tab = await screen.findByRole('link', { name: 'Testing' });
    expect(tab.getAttribute('aria-current')).toBeTruthy();
    const tabs = await screen.findByRole('tablist', { name: 'Testing' });
    expect(within(tabs).getAllByRole('tab').map((t) => t.textContent)).toEqual(['Summary', 'Daily', 'Detail']);
    expect(within(tabs).getByRole('tab', { name: 'Summary' }).getAttribute('aria-selected')).toBe('true');
  });

  it('changes scope immediately, refreshes figures and requires a new Load', async () => {
    let manage = true;
    let summaryReads = 0;
    const view = () => manage ? source : { ...source, manage_scope: false, loaded_at: null, files: [] };
    server.use(
      http.get(`${API}/PAY-1100/source`, () => HttpResponse.json(view())),
      http.get(`${API}/PAY-1100/summary`, () => { summaryReads++; return HttpResponse.json(summary); }),
      http.put(`${API}/PAY-1100/scope`, async ({ request }) => {
        const body = await request.json() as { manage: boolean };
        manage = body.manage;
        sent.push({ call: request.method, body });
        return HttpResponse.json(view());
      }),
    );
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    const toggle = screen.getByRole('switch', { name: 'Manage scope' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(toggle);
    await screen.findByText(/Manage scope turned off/);
    fireEvent.click(button('Dismiss'));
    expect(screen.getByText(/Load the folder to read its test case files/)).toBeTruthy();
    expect(button('Load').title).toContain('Load reads the workbooks');
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(sent).toEqual([{ call: 'PUT', body: { manage: false } }]);
    expect(summaryReads).toBe(0);
    expect(button('Load').style.background).toBe('var(--button-primary-bg)');
    fireEvent.click(toggle);
    await screen.findByText(/Manage scope turned on/);
    fireEvent.click(button('Dismiss'));
    expect(screen.queryByText(/Manage scope turned/)).toBeNull();
    expect(toggle.getAttribute('aria-checked')).toBe('true');
  });

  it('allows Check and Update for an empty scope mapping without allowing Upload or Clear', async () => {
    const file = { ...source.files[0], state: 'error', error: 'Missing Scope mapping' };
    const change = { device: 'iPhone', field: 'scope_col', tool_value: '', sheet_value: 'B' };
    const diff = issue('FIELD_CHANGED', { sheet: 'Login', ...change });
    const sheet = report();
    sheet.scope = differs(ok(3, 'B3', '担当者'), change);
    server.use(
      http.get(`${API}/PAY-1100/source`, () => HttpResponse.json({ ...source, files: [file] })),
      http.post(`${API}/PAY-1100/runs/tool-data`, () => accepted('check', [progress(file.name, 'failed', { issues: [diff], can_update: true, sheets: [sheet] })])),
    );
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    expect(button('Upload all').disabled).toBe(true);
    expect(button('More actions').disabled).toBe(true);
    fireEvent.click(button(/^Check TOOL_DATA \(all /));
    expect(await screen.findByRole('button', { name: 'Update TOOL_DATA in 1 file' })).toBeTruthy();
    expect(screen.queryByText(/Missing Scope mapping/)).toBeNull();
    fireEvent.click(button('Details'));
    expect(screen.getByText('iPhone · TOOL_DATA (empty) · Sheet B')).toBeTruthy();
  });

  it('names only the required labels for header issues', () => {
    const labels = { test_no_col: ['No.'] };
    expect(toolIssue(issue('NO_TEST_SHEET', { labels, scan_limit: 10 }))).toContain('Expected “No.” within the first 10 rows and at least two result column labels on one row at most 2 rows above or below it');
    expect(toolIssue(issue('HEADER_NOT_FOUND', { sheet: 'A', labels: { ...labels, scope_col: ['Owner'] } })))
      .toContain('Expected “No.” with “Owner” to its right, at most 2 rows above or below it');
  });

  it('names the device cells and a fix for each device issue', () => {
    const base = { sheet: 'Login', header_row: 3, keywords: ['iPhone', 'iPad'] };
    expect(toolIssue(issue('DEVICE_MISSING', { ...base, cells: [{ ref: 'H2', text: 'Round 1' }] }), true))
      .toBe('Sheet Login · Header row 3 · No device name matching Device families (“iPhone” or “iPad”) above the result columns. '
        + 'Nearest cells above the result columns: H2 “Round 1”. Write each device name over its own result columns, or add a word of it to a family in Config › Device families.');
    expect(toolIssue(issue('DEVICE_MISSING', { ...base, cells: [] }))).not.toContain('Nearest cells');
    expect(toolIssue(issue('DEVICE_INVALID', { ...base, cells: [{ ref: 'H2', text: 'Android' }] }), true))
      .toBe('Sheet Login · Header row 3 · Device name is invalid: H2 “Android” matches no word of Device families (“iPhone” or “iPad”). '
        + 'Fix the name, or add a word of it to a family in Config › Device families.');
    expect(toolIssue(issue('DEVICE_MANY', { ...base, cells: [{ ref: 'C2', text: 'iPhone' }, { ref: 'E2', text: 'iPad' }] })))
      .toBe('Sheet Login · Header row 3 · Many device names in the same result block: C2 “iPhone”, E2 “iPad”. Keep one device name over each set of result columns.');
    expect(toolIssue(issue('RESULT_COLUMNS_MISSING', { sheet: 'Login', header_row: 3, device: null, labels: { result_col: ['結果'] } })))
      .toBe('Sheet Login · Missing column on rows 3–4 · Result (“結果”).');
  });

  it('loads the folder and uploads the selected files', async () => {
    renderApp('/testing/tool?anken=PAY-1100');
    const folder = await screen.findByRole('textbox', { name: 'Test case folder' });
    expect((folder as HTMLInputElement).value).toBe('/data/PAY-1100');
    await ready();
    fireEvent.click(button('Load'));
    await waitFor(() => expect(sent.map((s) => s.call)).toEqual(['POST /PAY-1100/runs/load']));
    await waitFor(() => expect(sourceReads).toBe(2));
    expect(button('Upload all')).toBeTruthy();
    fireEvent.click(within(await row('TC_Sample_01.xlsx')).getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Upload · 1' }));
    await waitFor(() => expect(sent.at(-1)).toEqual({ call: 'POST /PAY-1100/upload', body: { files: ['TC_Sample_01.xlsx'] } }));
  });

  it('saves a changed folder before loading it', async () => {
    renderApp('/testing/tool?anken=PAY-1100');
    const folder = await screen.findByRole('textbox', { name: 'Test case folder' });
    await waitFor(() => expect((folder as HTMLInputElement).value).toBe('/data/PAY-1100'));
    fireEvent.change(folder, { target: { value: '/data/other' } });
    await ready();
    fireEvent.click(button('Load'));
    await waitFor(() => expect(sent).toEqual([{ call: 'PUT /PAY-1100/source', body: { path: '/data/other' } }, { call: 'POST /PAY-1100/runs/load', body: undefined }]));
  });

  it('creates TOOL_DATA immediately and retains a dismissible success without values', async () => {
    const asked: unknown[] = [];
    server.use(http.post(`${API}/PAY-1100/runs/tool-data`, async ({ request }) => {
      asked.push(await request.json());
      return accepted('create', [progress('TC_Sample_03.xlsx')]);
    }));
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    const r = await row('TC_Sample_03.xlsx');
    expect(within(r).getByText('Needs TOOL_DATA')).toBeTruthy();
    fireEvent.click(within(r).getByRole('button', { name: 'Actions for TC_Sample_03.xlsx' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Create TOOL_DATA' }));
    const panel = await screen.findByRole('region', { name: 'Create TOOL_DATA' });
    expect(asked).toEqual([{ files: ['TC_Sample_03.xlsx'], operation: 'create' }]);
    expect(within(r).getByText('Success')).toBeTruthy();
    expect(within(panel).queryByRole('table')).toBeNull();
    expect(within(panel).queryByText(/Login|iPhone|3–42/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull();
    await waitFor(() => expect(sourceReads).toBe(2));
    expect(sent.filter((s) => s.call.endsWith('/load'))).toEqual([]);
    fireEvent.click(button('Dismiss'));
    expect(screen.queryByRole('region', { name: 'Create TOOL_DATA' })).toBeNull();
  });

  it('reconnects to a running Load and reports each completion before refreshing Source', async () => {
    current = { run_id: 'load-1', kind: 'load', running: true, completed: 1, failed: 0, total: 3, error: null,
      files: [progress('A.xlsx', 'working'), progress('B.xlsx', 'done'),
        progress('C.xlsx', 'waiting')] };
    const first = renderApp('/testing/tool?anken=PAY-1100');
    expect(await screen.findByText('1 / 3 files · 0 failed')).toBeTruthy();
    first.unmount();
    renderApp('/testing/tool?anken=PAY-1100');
    const bar = await screen.findByRole('progressbar', { name: 'Loading test cases' });
    expect(bar.getAttribute('value')).toBe('1');
    expect((screen.getByRole('switch', { name: 'Manage scope' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('B.xlsx').parentElement?.textContent).toContain('Done');
    expect(screen.getByText('Working')).toBeTruthy();
    expect(screen.getByText('Waiting')).toBeTruthy();
    for (const name of ['Load', /^Check TOOL_DATA \(all /, /^Create TOOL_DATA · /, 'Upload all', 'More actions', 'Actions for TC_Sample_01.xlsx']) {
      expect(button(name).disabled).toBe(true);
    }
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Test case folder' }), { key: 'Enter' });
    current = { ...current, completed: 2, failed: 1, files: [
      progress('A.xlsx', 'failed', { issues: [issue('FILE_ERROR', { message: 'Corrupt file' })] }), current.files[1], progress('C.xlsx', 'working'),
    ] };
    expect(await screen.findByText('2 / 3 files · 1 failed')).toBeTruthy();
    expect(within(await row('A.xlsx')).getByText('Corrupt file')).toBeTruthy();
    current = { ...current, running: false, completed: 3, files: [...current.files.slice(0, 2), progress('C.xlsx', 'done')] };
    expect(await screen.findByText('3 / 3 files · 1 failed')).toBeTruthy();
    await waitFor(() => expect(sourceReads).toBe(3));
    expect(sent).toEqual([]);
    expect(button('Load').disabled).toBe(false);
  });

  it('separates the selected missing files from selected usable files and never expands an empty subset', async () => {
    const asked: unknown[] = [];
    server.use(http.post(`${API}/PAY-1100/runs/tool-data`, async ({ request }) => {
      asked.push(await request.json());
      return accepted('create', [progress('TC_Sample_03.xlsx')]);
    }));
    const first = renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    const withTool = screen.getByRole('checkbox', { name: 'Select TC_Sample_01.xlsx' });
    const withoutTool = screen.getByRole('checkbox', { name: 'Select TC_Sample_03.xlsx' });
    fireEvent.click(withTool);
    expect(screen.queryByRole('button', { name: /^Create TOOL_DATA/ })).toBeNull();
    fireEvent.click(withTool);
    fireEvent.click(withoutTool);
    expect(button('Upload · 0').disabled).toBe(true);
    fireEvent.click(button('More actions'));
    expect((screen.getByRole('menuitem', { name: 'Clear results…' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Clear results…' }));
    expect(screen.queryByRole('group', { name: 'Keep these results' })).toBeNull();
    expect(asked).toEqual([]);
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(withTool);
    expect(button('Upload · 1').disabled).toBe(false);
    openClear();
    expect(screen.getByText('Clear results of TC_Sample_01.xlsx')).toBeTruthy();
    fireEvent.click(button('Create TOOL_DATA · 1'));
    expect(await screen.findByRole('progressbar', { name: 'Creating TOOL_DATA' })).toBeTruthy();
    const preview = await screen.findByRole('region', { name: 'Create TOOL_DATA' });
    expect(asked).toEqual([{ files: ['TC_Sample_03.xlsx'], operation: 'create' }]);
    fireEvent.click(within(preview).getByRole('button', { name: 'Dismiss' }));
    first.unmount();
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    expect(screen.queryByRole('region', { name: 'Create TOOL_DATA' })).toBeNull();
  });

  it('creates for all missing files when nothing is selected, skipping missing uploads and errors', async () => {
    const asked: unknown[] = [];
    const extra = { ...source.files[2], name: 'New.xlsx' };
    server.use(
      http.get(`${API}/PAY-1100/source`, () => HttpResponse.json({ ...source, files: [...source.files, extra,
        { ...extra, name: 'Bad.xlsx', state: 'error', error: 'Unreadable' }, { ...extra, name: 'Gone.xlsx', state: 'missing' }] })),
      http.post(`${API}/PAY-1100/runs/tool-data`, async ({ request }) => {
        asked.push(await request.json());
        return accepted('create', ['TC_Sample_03.xlsx', 'New.xlsx'].map((file) => progress(file)));
      }),
    );
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    fireEvent.click(button('Create TOOL_DATA · 2'));
    await waitFor(() => expect(asked).toEqual([{ files: ['TC_Sample_03.xlsx', 'New.xlsx'], operation: 'create' }]));
  });

  it.each(['update', 'create', 'check'] as const)('silently marks an unseen completed %s run handled on first fetch', async (kind) => {
    accepted(kind, [progress('TC_Sample_03.xlsx')]);
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    await waitFor(() => expect(sessionStorage.getItem('testing.handled.PAY-1100')).toBe(current?.run_id));
    expect(screen.queryByText('Success')).toBeNull();
    expect(screen.queryByRole('region', { name: /Create TOOL_DATA/ })).toBeNull();
    expect(sourceReads).toBe(1);
  });

  it('restores a successful write on return without refreshing Source twice', async () => {
    const result = progress('TC_Sample_03.xlsx');
    server.use(http.post(`${API}/PAY-1100/runs/tool-data`, async ({ request }) => {
      expect(await request.json()).toMatchObject({ operation: 'create' });
      const response = accepted('create', [result]);
      if (current) current = { ...current, running: true, completed: 0,
        files: [progress(result.file, 'working')] };
      return response;
    }));
    const first = renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    fireEvent.click(button('Create TOOL_DATA · 1'));
    await screen.findByRole('progressbar', { name: 'Creating TOOL_DATA' });
    first.unmount();
    const second = renderApp('/testing/tool?anken=PAY-1100');
    await screen.findByRole('progressbar', { name: 'Creating TOOL_DATA' });
    expect(screen.getByText('Working')).toBeTruthy();
    if (!current) throw new Error('Missing active write');
    current = { ...current, running: false, completed: 1, files: [result] };
    expect(await screen.findByText('Success')).toBeTruthy();
    await waitFor(() => expect(sourceReads).toBe(3));
    second.unmount();
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    expect(await screen.findByText('Success')).toBeTruthy();
    expect(sourceReads).toBe(4);
  });

  it('previews Clear results with the statuses picked; Cancel is never a choice', async () => {
    const asked: unknown[] = [];
    server.use(http.post(`${API}/PAY-1100/clear`, async ({ request }) => {
      asked.push(await request.json());
      return HttpResponse.json([{ file: 'TC_Sample_01.xlsx', blocks: [{ sheet: 'Login', device: 'iPhone', rows: 30 }], rows: 30, error: null, token: "clear-1" }]);
    }));
    renderApp('/testing/tool?anken=PAY-1100');
    fireEvent.click(within(await row('TC_Sample_01.xlsx')).getByRole('checkbox'));
    await ready();
    openClear();
    const keep = await screen.findByRole('group', { name: 'Keep these results' });
    expect(within(keep).queryByRole('checkbox', { name: 'Cancel' })).toBeNull();
    expect((within(keep).getByRole('checkbox', { name: 'OK' }) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(within(keep).getByRole('checkbox', { name: 'Pending' }));
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    const preview = await screen.findByRole('region', { name: 'Clear results' });
    expect(asked).toEqual([{ files: ['TC_Sample_01.xlsx'], keep: ['Pending'], apply: false }]);
    expect(within(preview).getByText('30 rows')).toBeTruthy();
    fireEvent.click(within(preview).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(asked.at(-1)).toEqual({ files: ['TC_Sample_01.xlsx'], keep: ['Pending'], apply: true, tokens: { 'TC_Sample_01.xlsx': 'clear-1' } }));
    expect(JSON.parse(localStorage.getItem('tt.testing.keep') ?? '[]')).toEqual(['Pending']);
  });

  it('says which file Apply could not write', async () => {
    server.use(http.post(`${API}/PAY-1100/clear`, async ({ request }) => {
      const body = await request.json() as { apply: boolean };
      return HttpResponse.json([{ file: 'TC_Sample_01.xlsx', blocks: [{ sheet: 'Login', device: 'iPhone', rows: 30 }], rows: 30,
        token: 'clear-1', error: body.apply ? 'TC_Sample_01.xlsx is open in Excel: close it, then apply again' : null }]);
    }));
    renderApp('/testing/tool?anken=PAY-1100');
    fireEvent.click(within(await row('TC_Sample_01.xlsx')).getByRole('checkbox'));
    await ready();
    openClear();
    fireEvent.click(await screen.findByRole('button', { name: 'Preview' }));
    const preview = await screen.findByRole('region', { name: 'Clear results' });
    fireEvent.click(within(preview).getByRole('button', { name: 'Apply' }));
    expect(await screen.findByText(/TC_Sample_01\.xlsx is open in Excel/)).toBeTruthy();
    expect(screen.queryByText('Results cleared')).toBeNull();
  });

  it('restores a failed Check and its Update action until dismissed', async () => {
    const changed = progress('TC_Sample_01.xlsx', 'failed', { can_update: true, sheets: [addedBlock()], issues: [
      issue('BLOCK_ADDED', { sheet: 'Login', device: 'iPad' }),
    ] });
    server.use(http.post(`${API}/PAY-1100/runs/tool-data`, () => accepted('check', [changed])));
    const first = renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    fireEvent.click(button(/^Check TOOL_DATA \(all /));
    await screen.findByRole('button', { name: 'Update TOOL_DATA in 1 file' });
    first.unmount();

    const second = renderApp('/testing/tool?anken=PAY-1100');
    await screen.findByRole('region', { name: 'Check TOOL_DATA' });
    expect(screen.queryByText(/Each error is on its file below/)).toBeNull();
    expect(within(await row(changed.file)).getByText(/sheet with errors/).parentElement?.previousElementSibling?.textContent).toContain(changed.file);
    expect(within(await row(changed.file)).getByText(/Device block missing from TOOL_DATA/)).toBeTruthy();
    fireEvent.click(within(await row(changed.file)).getByRole('button', { name: 'Details' }));
    expect(screen.getByText('Not in TOOL_DATA')).toBeTruthy();
    fireEvent.click(button('Close'));
    expect(button('Update TOOL_DATA in 1 file').disabled).toBe(false);
    fireEvent.click(button('Dismiss'));
    second.unmount();

    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    expect(screen.queryByRole('region', { name: 'Check TOOL_DATA' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Update TOOL_DATA/ })).toBeNull();
  });

  it('reports Check failures as they finish and updates only valid differences', async () => {
    const asked: unknown[] = [];
    const login = report();
    const change = { device: 'iPhone', field: 'result_col', tool_value: 'H', sheet_value: 'C' };
    login.blocks[0].columns.result_col = differs(ok(2, 'C2', '結果'), change);
    const changed = progress('TC_Sample_01.xlsx', 'failed', { can_update: true, sheets: [login],
      issues: [issue('FIELD_CHANGED', { sheet: 'Login', ...change })] });
    const search = report('Search', 'iPad');
    search.blocks[0].rows = null;
    search.blocks[0].columns.note_col = missing(['Note']);
    search.blocks[0].columns.pic_col = missing(['確認者']);
    const invalid = progress('TC_Sample_02.xlsx', 'failed', { sheets: [search], issues: [
      issue('RESULT_COLUMNS_MISSING', { sheet: 'Search', device: 'iPad', header_row: 2, labels: { note_col: ['Note'], pic_col: ['確認者'] } }),
    ] });
    const matching = progress('TC_Sample_04.xlsx');
    server.use(http.post(`${API}/PAY-1100/runs/tool-data`, async ({ request }) => {
      const body = await request.json() as Schemas['ToolDataIn'];
      asked.push(body);
      if (body.operation === 'update') return accepted('update', [progress(changed.file, 'done', { already_up_to_date: true })]);
      const response = accepted('check', [changed, invalid, matching]);
      if (current) current = { ...current, running: true, completed: 2, files: [changed, invalid, progress(matching.file, 'working')] };
      return response;
    }));
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    fireEvent.click(button(/^Check TOOL_DATA \(all /));
    expect(await screen.findByText('1 sheet with errors · 1 error')).toBeTruthy();
    expect(screen.getByText('1 sheet with errors · 2 errors')).toBeTruthy();
    fireEvent.click(within(await row(changed.file)).getByRole('button', { name: 'Details' }));
    expect(screen.getByText('iPhone · TOOL_DATA H · Sheet C')).toBeTruthy();
    fireEvent.click(button('Close'));
    fireEvent.click(within(await row(invalid.file)).getByRole('button', { name: 'Details' }));
    expect(screen.getByText('Expected “Note”')).toBeTruthy();
    expect(screen.getByText('Expected “確認者”')).toBeTruthy();
    fireEvent.click(button('Close'));
    expect(screen.queryByRole('button', { name: /Update TOOL_DATA/ })).toBeNull();
    expect(sourceReads).toBe(1);
    if (!current) throw new Error('Missing Check');
    current = { ...current, running: false, completed: 3, files: [changed, invalid, matching] };
    const panel = await screen.findByRole('region', { name: 'Check TOOL_DATA' });
    expect(within(panel).queryByRole('table')).toBeNull();
    expect(within(await row(changed.file)).getByText('TOOL_DATA differs')).toBeTruthy();
    expect(within(await row(invalid.file)).getByText('Check failed')).toBeTruthy();
    expect(within(await row(invalid.file)).queryByRole('button', { name: 'Update' })).toBeNull();
    fireEvent.click(button('Update TOOL_DATA in 1 file'));
    expect(await screen.findByText('Success · Already up to date')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Details' })).toBeNull();
    expect(asked).toEqual([
      { operation: 'check', files: [changed.file, invalid.file, matching.file] },
      { operation: 'update', files: [changed.file] },
    ]);
    await waitFor(() => expect(sourceReads).toBe(2));
  });

  it('fetches the Tool view again when a link write is refused', async () => {
    let reads = 0;
    server.use(
      http.get(`${API}/PAY-1100/source`, () => { reads++; return HttpResponse.json(source); }),
      http.post(`${API}/PAY-1100/auto-link`, () => HttpResponse.json({ code: 'invalid', detail: 'Choose a tracked Task' },
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } })),
    );
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    const before = reads;
    fireEvent.click(button('Auto-detect functions'));
    await waitFor(() => expect(reads).toBe(before + 1));
  });

  it('links a file to a function of its Task, and to another Task, from its pickers', async () => {
    server.use(http.put(`${API}/PAY-1100/files/phase`, async ({ request }) => {
      await log(request);
      return HttpResponse.json({ ...source, files: source.files.map((f) => f.id === 8 ? { ...f, phase: 'ITB', task: null, task_key: null } : f) });
    }));
    renderApp('/testing/tool?anken=PAY-1100');
    const file = within(await row('TC_Sample_04.xlsx'));
    expect(file.getByText('ITA Execute · Function not linked')).toBeTruthy();
    fireEvent.click(file.getByRole('button', { name: 'Edit the link of TC_Sample_04.xlsx' }));
    const fn = within(await row('TC_Sample_04.xlsx')).getByRole('combobox', { name: 'Function of TC_Sample_04.xlsx' }) as HTMLSelectElement;
    expect([...fn.options].map((o) => [o.text, o.disabled])).toEqual([['Not linked', false], ['Checkout', false], ['Login', true]]);
    fireEvent.change(fn, { target: { value: 'Checkout' } });
    await waitFor(() => expect(sent.at(-1)).toEqual({ call: 'PUT /PAY-1100/files/8/function', body: { function: 'Checkout' } }));
    fireEvent.click(within(await row('TC_Sample_04.xlsx')).getByRole('button', { name: 'Edit the link of TC_Sample_04.xlsx' }));
    const task = within(await row('TC_Sample_04.xlsx')).getByRole('combobox', { name: 'Task of TC_Sample_04.xlsx' }) as HTMLSelectElement;
    expect([...task.options].map((o) => o.text)).toEqual(['Not linked', 'ITA Execute']);
    fireEvent.change(screen.getByLabelText('Phase of TC_Sample_04.xlsx'), { target: { value: 'ITB' } });
    await waitFor(() => expect([...task.options].map((o) => o.text)).toEqual(['Not linked', 'ITB Execute']));
    expect(sent.at(-1)).toEqual({ call: 'PUT /PAY-1100/files/phase', body: { files: [8], phase: 'ITB' } });
    fireEvent.change(task, { target: { value: 'BARO-19' } });
    await waitFor(() => expect(sent.at(-1)).toEqual({ call: 'PUT /PAY-1100/files/task', body: { files: [8], task: 'BARO-19' } }));
    // a file that is not on the server yet cannot be linked
    expect(within(await row('TC_Sample_01.xlsx')).queryByRole('combobox')).toBeNull();
  });

  it('auto-detects the function of every file with a Phase, a Task and no function, and says what it could not link', async () => {
    server.use(http.post(`${API}/PAY-1100/auto-link`, async ({ request }) => {
      await log(request);
      return HttpResponse.json({ source, results: [
        { file_id: 8, file: 'TC_Sample_04.xlsx', function: 'Checkout', outcome: 'linked' },
        { file_id: 10, file: 'A.xlsx', function: null, outcome: 'none' },
        { file_id: 11, file: 'B.xlsx', function: null, outcome: 'several' },
        { file_id: 13, file: 'C.xlsx', function: 'Login', outcome: 'taken' },
      ] });
    }));
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    fireEvent.click(button('Auto-detect functions'));
    await waitFor(() => expect(sent.at(-1)).toEqual({ call: 'POST /PAY-1100/auto-link', body: { files: [8] } }));
    expect(await screen.findByText('Linked 1 of 4 files · A.xlsx: no function matches · B.xlsx: several functions match · '
      + 'C.xlsx: Login is linked to another file')).toBeTruthy();
  });

  it('groups the files by the phase of their Task', async () => {
    renderApp('/testing/tool?anken=PAY-1100');
    const files = await screen.findByRole('region', { name: 'Test case files' });
    const groups = await within(files).findAllByRole('row', { name: /^(ITA|No phase)\b/ });
    expect(groups.map((r) => r.textContent)).toEqual([expect.stringMatching(/^ITA/), expect.stringMatching(/^No phase/)]);
    const rows = within(files).getAllByRole('row').map((r) => r.textContent ?? '');
    expect(rows.findIndex((t) => t.includes('TC_Sample_04.xlsx'))).toBeLessThan(rows.findIndex((t) => t.startsWith('No phase')));
  });

  it('links the function of its Task that a file name suggests, and suggests none to a file with no Task', async () => {
    server.use(http.get(`${API}/PAY-1100/source`, () => HttpResponse.json({ ...source, files: source.files.map((f) => f.id === 8
      ? { ...f, suggestion: { task_key: 'BARO-14', task: 'ITA Execute', function: 'Checkout' } }
      : f.id === 9 ? { ...f, suggestion: { task_key: 'BARO-14', task: 'ITA Execute', function: 'Login' } } : f) })));
    const { router } = renderApp('/testing/tool?anken=PAY-1100');
    const unlinked = await row('TC_Sample_04.xlsx');
    expect(within(unlinked).getByText(/Suggested: ITA Execute › Checkout/)).toBeTruthy();
    fireEvent.click(within(unlinked).getByRole('button', { name: 'Link TC_Sample_04.xlsx to ITA Execute › Checkout' }));
    await waitFor(() => expect(sent.at(-1)).toEqual({ call: 'PUT /PAY-1100/files/8/function', body: { function: 'Checkout' } }));
    // "bắt buộc phải gắn Task trước rồi mới gắn function trong task đó"
    await router.navigate({ to: '/testing/tool', search: { anken: 'PAY-1100', view: 'missing' } });
    expect(within(await row('Old.xlsx')).queryByText(/Suggested/)).toBeNull();
  });

  it('asks for the Task before the function of a file with no Task', async () => {
    renderApp('/testing/tool?anken=PAY-1100&view=missing');
    fireEvent.click(within(await row('Old.xlsx')).getByRole('button', { name: 'Edit the link of Old.xlsx' }));
    const fn = within(await row('Old.xlsx')).getByRole('combobox', { name: 'Function of Old.xlsx' }) as HTMLSelectElement;
    expect(fn.disabled).toBe(true);
    expect([...fn.options].map((o) => o.text)).toEqual(['Pick the Task first']);
  });

  it('lists the phases in their declared order, not the Detail plan\'s', async () => {
    const ITB = '[BookUI][LocalTask] ITB Execute';
    server.use(
      http.get(`${API}/PAY-1100/functions`, () => HttpResponse.json([{ ...functions[1], task: ITB, phase: 'ITB' }, ...functions])),
      http.get(`${API}/PAY-1100/source`, () => HttpResponse.json({ ...source, phases: ['ITB', 'ITA'], files: [...source.files,
        { ...source.files[3], id: 11, name: 'ITB-Execute_Checkout.xlsx', task_key: 'BARO-19', task: ITB, function: 'Checkout', phase: 'ITB' }] })),
      http.get(`${API}/PAY-1100/summary`, () => HttpResponse.json({ ...summary, phases: ['ITA', 'ITB'] })),
    );
    renderApp('/testing/tool?anken=PAY-1100');
    const files = await screen.findByRole('region', { name: 'Test case files' });
    await within(files).findByRole('row', { name: /^ITB\b/ });
    await waitFor(() => expect(within(files).getAllByRole('row', { name: /^(ITA|ITB|No phase)\b/ }).map((r) => r.textContent?.slice(0, 3)))
      .toEqual(['ITB', 'ITA', 'No ']));
  });

  it('stops tracking a linked workbook, keeping its upload and link, and tracks it again', async () => {
    const name = 'TC_Sample_02.xlsx';
    const requests: unknown[] = [];
    let view = source;
    const change = (state: string) => async ({ request }: { request: Request }) => {
      requests.push([new URL(request.url).pathname, await request.json()]);
      view = { ...source, files: source.files.map((f) => f.name === name && state === 'untracked'
        ? { ...f, state, has_tool_data: false, blocks: 0, changed: 0 } : f) };
      return HttpResponse.json(view);
    };
    server.use(
      http.get(`${API}/PAY-1100/source`, () => HttpResponse.json(view)),
      http.post(`${API}/PAY-1100/untrack`, change('untracked')),
      http.post(`${API}/PAY-1100/track`, change('changed')),
    );
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    fireEvent.click(within(await row(name)).getByRole('checkbox'));
    fireEvent.click(button(`Actions for ${name}`));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Stop tracking…' }));
    const dialog = await screen.findByRole('dialog', { name: `Stop tracking ${name}` });
    expect(dialog.textContent).toMatch(/uploaded results and its link to Login stay and still count/);
    expect(dialog.textContent).toContain('The workbook itself is not touched.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Stop tracking' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Not tracked 1' }));
    await ready();
    const excluded = within(await row(name));
    expect((excluded.getByRole('checkbox') as HTMLInputElement).disabled).toBe(true);
    expect(excluded.queryByRole('combobox')).toBeNull();
    expect(excluded.getByText(/Login/)).toBeTruthy();
    expect(excluded.queryByRole('button', { name: `Edit the link of ${name}` })).toBeNull();
    expect(excluded.queryByText('Missing')).toBeNull();
    fireEvent.click(button(`Actions for ${name}`));
    expect(screen.getAllByRole('menuitem')).toHaveLength(1);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Track again' }));
    fireEvent.click(await screen.findByRole('button', { name: 'In folder 4' }));
    const restored = within(await row(name));
    expect(restored.getByText('Changed 3')).toBeTruthy();
    expect(restored.getByRole('button', { name: `Edit the link of ${name}` })).toBeTruthy();
    expect(restored.getByRole('img', { name: 'TOOL_DATA read' })).toBeTruthy();
    expect((restored.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
    expect(requests).toEqual([['/api/v1/testing/PAY-1100/untrack', { name }], ['/api/v1/testing/PAY-1100/track', { name }]]);
  });

  it('drops only the deleted file from a Clear preview and a finished Check', async () => {
    const name = 'TC_Sample_01.xlsx';
    const other = 'TC_Sample_02.xlsx';
    const asked: unknown[] = [];
    let view = source;
    server.use(
      http.get(`${API}/PAY-1100/source`, () => HttpResponse.json(view)),
      http.post(`${API}/PAY-1100/untrack`, () => {
        view = { ...source, files: source.files.map((f) => f.name === name
          ? { ...f, state: 'untracked', has_tool_data: false, blocks: 0, cases: 0 } : f) };
        return HttpResponse.json(view);
      }),
      http.post(`${API}/PAY-1100/runs/tool-data`, async ({ request }) => {
        const body = await request.json() as Schemas['ToolDataIn'];
        asked.push(body);
        return body.operation === 'check'
          ? accepted('check', [name, other].map((file) => progress(file, 'failed', { can_update: true })))
          : accepted('update', [progress(other)]);
      }),
      http.post(`${API}/PAY-1100/clear`, async ({ request }) => {
        const body = await request.json() as Schemas['ClearIn'];
        asked.push(body);
        return HttpResponse.json(body.files?.map((file) => ({ file, rows: 2, blocks: [], error: null, token: 'clear-1' })));
      }),
    );
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    fireEvent.click(button(/^Check TOOL_DATA \(all /));
    await screen.findByRole('button', { name: 'Update TOOL_DATA in 2 files' });
    for (const file of [name, other]) fireEvent.click(within(await row(file)).getByRole('checkbox'));
    openClear();
    fireEvent.click(button('Preview'));
    const preview = await screen.findByRole('region', { name: 'Clear results' });
    expect(within(preview).getByText(name)).toBeTruthy();
    fireEvent.click(button(`Actions for ${name}`));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Stop tracking…' }));
    const dialog = screen.getByRole('dialog', { name: `Stop tracking ${name}` });
    expect(dialog.textContent).not.toMatch(/uploaded results|link/);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Stop tracking' }));
    await screen.findByRole('button', { name: 'Not tracked 1' });
    await waitFor(() => expect(within(preview).queryByText(name)).toBeNull());
    expect(within(preview).getByText(other)).toBeTruthy();
    fireEvent.click(within(preview).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(asked.at(-1)).toMatchObject({ files: [other], apply: true }));
    fireEvent.click(button('Update TOOL_DATA in 1 file'));
    await waitFor(() => expect(asked.at(-1)).toEqual({ files: [other], operation: 'update' }));
  });

  it('shows a partial scan warning with the unreadable folder', async () => {
    server.use(http.get(API + '/PAY-1100/source', () => HttpResponse.json({ ...source, unreadable_folder: 'archive/ITA' })));
    renderApp('/testing/tool?anken=PAY-1100');
    await screen.findByRole('button', { name: 'Not in folder 1' });
    expect(screen.getByText(/archive\/ITA/).textContent).toMatch(/scan incomplete/i);
  });

  it('marks a file not in the folder and removes it', async () => {
    renderApp('/testing/tool?anken=PAY-1100');
    fireEvent.click(await screen.findByRole('button', { name: 'Not in folder 1' }));
    const r = await row('Old.xlsx');
    expect(within(r).getByText('Not in folder')).toBeTruthy();
    fireEvent.click(within(r).getByRole('button', { name: 'Actions for Old.xlsx' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove Old.xlsx' });
    expect(dialog.textContent).toContain('The workbook itself is not touched.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(sent.at(-1)?.call).toBe('DELETE /PAY-1100/files/9'));
    // a file still in the folder offers no Remove
    fireEvent.click(button('In folder 4'));
    fireEvent.click(within(await row('TC_Sample_04.xlsx')).getByRole('button', { name: 'Actions for TC_Sample_04.xlsx' }));
    expect(screen.queryByRole('menuitem', { name: 'Remove' })).toBeNull();
  });

  describe('removing several files', () => {
    const old = source.files.find((f) => f.name === 'Old.xlsx')!;
    const gone = [{ ...old, function: 'Login' }, { ...old, id: 31, name: 'Older.xlsx', function: null }, { ...old, id: 32, name: 'Third.xlsx', function: null }];
    let view: { files: { id: number | null }[] };
    beforeEach(() => {
      view = { ...source, files: [...source.files.filter((f) => f.name !== 'Old.xlsx'), ...gone] };
      server.use(
        http.get(`${API}/PAY-1100/source`, () => HttpResponse.json(view)),
        http.post(`${API}/PAY-1100/files/remove`, async ({ request }) => {
          const body = await request.clone().json() as { files: number[] };
          await log(request);
          view = { ...view, files: view.files.filter((f) => f.id == null || !body.files.includes(f.id)) };
          return HttpResponse.json(view);
        }),
      );
    });

    it('names the checked files, hidden ones too, and removes them after one confirmation', async () => {
      renderApp('/testing/tool?anken=PAY-1100&view=missing');
      await ready();
      expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
      fireEvent.click(screen.getByLabelText('Select Old.xlsx'));
      fireEvent.click(screen.getByLabelText('Select Older.xlsx'));
      fireEvent.change(screen.getByLabelText('Search files'), { target: { value: 'Older' } });
      await screen.findByText('2 selected · 1 hidden');
      fireEvent.click(button('Remove · 2'));
      const dialog = within(await screen.findByRole('dialog', { name: 'Remove 2 files' }));
      expect(dialog.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Old.xlsx', 'Older.xlsx']);
      expect(dialog.getByText(/deletes their uploaded results and function links/)).toBeTruthy();
      expect(document.activeElement).toBe(dialog.getByRole('button', { name: 'Cancel' }));
      expect(sent).toHaveLength(0);
      fireEvent.click(dialog.getByRole('button', { name: 'Remove' }));
      await screen.findByText('2 files removed');
      expect(sent).toEqual([{ call: 'POST /PAY-1100/files/remove', body: { files: [9, 31] } }]);
      expect(await screen.findByRole('button', { name: 'Not in folder 1' })).toBeTruthy();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.queryByText(/selected/)).toBeNull();
    });

    it('removes nothing on Cancel, and keeps the selection when the server refuses', async () => {
      server.use(http.post(`${API}/PAY-1100/files/remove`, () =>
        HttpResponse.json({ code: 'invalid', detail: 'Older.xlsx is still in the loaded folder' }, { status: 422 })));
      renderApp('/testing/tool?anken=PAY-1100&view=missing');
      await ready();
      fireEvent.click(screen.getByLabelText('Select every file shown'));
      fireEvent.click(button('Remove · 3'));
      fireEvent.click(button('Cancel'));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.getByText('3 selected')).toBeTruthy();
      fireEvent.click(button('Remove · 3'));
      fireEvent.click(button('Remove'));
      await screen.findByText(/Older.xlsx is still in the loaded folder/);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.getByText('3 selected')).toBeTruthy();
    });

    it('offers no Remove for files in the folder', async () => {
      renderApp('/testing/tool?anken=PAY-1100');
      await ready();
      fireEvent.click(screen.getByLabelText('Select every file shown'));
      expect(await screen.findByText(/selected/)).toBeTruthy();
      expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
    });
  });

  it.each([reader, { ...reader, role: 'PIM' }])('replaces Tool with Summary for a $role with Testing read', async (me) => {
    server.use(http.get('*/api/v1/me', () => HttpResponse.json(me)));
    const { router } = renderApp('/testing/tool?anken=PAY-1100&view=missing&attention=true&ticket=PAY-1213');
    await screen.findByRole('tab', { name: 'Summary', selected: true });
    expect(router.state.location.href).toBe('/testing?anken=PAY-1100');
    expect(router.history.length).toBe(1);
    expect(sourceReads).toBe(0);
    expect(screen.queryByRole('tab', { name: 'Tool' })).toBeNull();
  });

  it('keeps Tool and its config data for a PIM with write and directs device fixes to an admin', async () => {
    const config = vi.fn(() => HttpResponse.json(ankenConfig()));
    const issues = [issue('DEVICE_MISSING', { sheet: 'Login' }), issue('DEVICE_INVALID', { sheet: 'Login' })];
    server.use(
      http.get('*/api/v1/me', () => HttpResponse.json(pim)),
      http.get(`${API}/PAY-1100/config`, config),
      http.post(`${API}/PAY-1100/runs/load`, () => accepted('load', [progress(source.files[0].name, 'failed', { issues })])),
    );
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    expect(screen.getByRole('tab', { name: 'Tool', selected: true })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Config' })).toBeNull();
    expect(config).toHaveBeenCalled();
    fireEvent.click(button('Load'));
    fireEvent.click(await screen.findByRole('button', { name: 'Show all 2 issues' }));
    expect(screen.getAllByText(/ask an admin/)).toHaveLength(2);
    expect(screen.queryByText(/Config › Device families/)).toBeNull();
  });

  it.each(['tool', 'config'])('keeps the shell no-access view for %s without Testing read', async (page) => {
    server.use(http.get('*/api/v1/me', () => HttpResponse.json(meBa)));
    renderApp(`/testing/${page}?anken=PAY-1100`);
    await screen.findByText("You don't have access to this screen");
    expect(screen.queryByRole('tablist', { name: 'Testing' })).toBeNull();
  });
});

describe('Testing › Config', () => {
  it('drops drafts on switch and uses the shared endpoint under All my anken', async () => {
    const other = vi.fn(() => HttpResponse.json(ankenConfig()));
    server.use(http.get(`${API}/PAY-1300/config`, other),
      http.put(`${API}/config/result_status`, async ({ request }) => { await log(request); return HttpResponse.json(testingConfig); }));
    renderApp('/testing/config?anken=PAY-1100&group=12');
    await screen.findByText('Settings of PAY-1100 · Payment flow revision');
    fireEvent.change(await screen.findByLabelText('Label of NG'), { target: { value: 'Edited' } });
    await pickAnken('PAY-1300');
    await screen.findByText(/^Settings of PAY-1300/);
    expect((await screen.findByLabelText('Label of NG') as HTMLInputElement).value).toBe('NG');
    expect(other).toHaveBeenCalled();
    await pickAnken('PAY-1100');
    await screen.findByText(/^Settings of PAY-1100/);
    expect(screen.queryByText('Unsaved')).toBeNull();
    await pickAnken('');
    await screen.findByText('Shared settings');
    expect(screen.getByText('An anken uses these until it has its own setting.')).toBeTruthy();
    fireEvent.change(await screen.findByLabelText('Label of NG'), { target: { value: 'Shared' } });
    expect(screen.queryByText('Shared setting')).toBeNull();
    expect(screen.queryByText('Use shared setting')).toBeNull();
    fireEvent.click(button('Save'));
    await waitFor(() => expect(sent[0]?.call).toBe('PUT /config/result_status'));
  });

  it('shows legacy membership conflicts instead of promising a group save', async () => {
    const conflict = 'PAY-1300 is in multiple report groups: First, Second. To change these settings, leave it in one group in Settings › Jira.';
    const group = { name: 'First', members: ['PAY-1100', 'PAY-1300'], off: 0, conflict };
    server.use(http.get(`${API}/PAY-1100/config`, () => HttpResponse.json({ ...ankenConfig(), group })));
    renderApp('/testing/config?anken=PAY-1100');
    await screen.findByText(conflict);
    expect(screen.queryByText(/Saving changes the setting/)).toBeNull();
    fireEvent.change(screen.getByLabelText('Label of NG'), { target: { value: 'Edited' } });
    expect(button('Save').disabled).toBe(true);
  });

  it('keeps the draft when a background config refetch fails', async () => {
    const { queryClient } = renderApp('/testing/config?anken=PAY-1100');
    const key = ['testing-config', 'PAY-1100'];
    fireEvent.change(await screen.findByLabelText('Label of NG'), { target: { value: 'Edited' } });
    server.use(http.get(`${API}/PAY-1100/config`, () => HttpResponse.error()));
    await queryClient.invalidateQueries({ queryKey: key });
    await waitFor(() => expect(queryClient.getQueryState(key)?.status).toBe('error'));
    await screen.findByText('Unsaved');
    expect((screen.getByLabelText('Label of NG') as HTMLInputElement).value).toBe('Edited');
  });

  it('names affected members and restores focus after cancelling or confirming a reset', async () => {
    const group = { name: 'Pay report', members: ['PAY-1100', 'PAY-1300'], off: 1, conflict: null };
    const response = () => HttpResponse.json({ settings: testingConfig, own: sent.length ? [] : ['result_status'], group });
    server.use(http.get(`${API}/PAY-1100/config`, response),
      http.delete(`${API}/PAY-1100/config/result_status`, async ({ request }) => { await log(request); return response(); }));
    renderApp('/testing/config?anken=PAY-1100');
    const notice = 'PAY-1100 is in the report group Pay report. Saving changes the setting for every anken in it: PAY-1100, PAY-1300 and 1 turned-off anken.';
    await screen.findByText(notice);
    const card = within(screen.getByRole('region', { name: 'Result statuses' }));
    expect(card.getByText('Own setting')).toBeTruthy();
    fireEvent.click(button('Use shared setting'));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByRole('button', { name: 'Cancel' })).toBe(document.activeElement);
    expect(dialog.getByText('PAY-1100, PAY-1300 and 1 turned-off anken will use the shared setting. The saved one is removed.')).toBeTruthy();
    expect(dialog.queryByText('Unsaved changes will be discarded.')).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect(document.activeElement).toBe(button('Use shared setting'));
    fireEvent.change(card.getByLabelText('Label of NG'), { target: { value: 'Edited' } });
    fireEvent.click(button('Use shared setting'));
    expect(screen.getByText('Unsaved changes will be discarded.')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.activeElement).toBe(button('Use shared setting'));
    expect(sent).toHaveLength(0);
    fireEvent.click(button('Use shared setting'));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Use shared setting' }));
    await card.findByText('Shared setting');
    await screen.findByText('Result statuses now uses the shared setting');
    expect(document.activeElement).toBe(screen.getByRole('region', { name: 'Result statuses' }));
    expect(card.queryByText('Unsaved')).toBeNull();
    expect(sent[0].call).toBe('DELETE /PAY-1100/config/result_status');
    expect(screen.queryByRole('button', { name: 'Use shared setting' })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Device families' }));
    await screen.findByText('Words in the device name');
    expect(screen.getByText(notice)).toBeTruthy();
  });

  it('shows setting guidance on focus and dismisses it with Escape', async () => {
    renderApp('/testing/config');
    const card = await screen.findByRole('region', { name: 'Result statuses' });
    expect(within(card).queryByText(/The first status whose word matches wins/)).toBeNull();
    const help = button('About Result statuses');
    fireEvent.focus(help);
    expect(screen.getByRole('tooltip').textContent).toContain('The first status whose word matches wins.');
    fireEvent.keyDown(help, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('keeps status references on the original row when a rename passes through NG', async () => {
    const data = JSON.parse(testingConfig.result_status);
    data.statuses.push({ key: 'NGX', label: 'Extra' }, { key: 'Fixed', label: 'Fixed', derive: { from: 'NG', when: 'no_pic' } });
    const config = { ...testingConfig, result_status: JSON.stringify(data) };
    server.use(http.get('*/api/v1/testing/PAY-1100/config', () => HttpResponse.json(ankenConfig(config))));
    renderApp('/testing/config?anken=PAY-1100');
    const input = await screen.findByLabelText('Key of NGX');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'NG' } });
    fireEvent.change(input, { target: { value: 'NGY' } });
    fireEvent.blur(input);
    expect((screen.getByLabelText('Fixed derived from') as HTMLSelectElement).value).toBe('NG');
    expect((screen.getByLabelText('Needs a reason for NG') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText('Needs a reason for NGY') as HTMLInputElement).checked).toBe(false);
  });

  it('retains drafts across tabs and keeps derived statuses attached on rename', async () => {
    renderApp('/testing/config?anken=PAY-1100');
    fireEvent.change(await screen.findByLabelText('Key of Cancel'), { target: { value: 'Skipped' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Device families' }));
    await screen.findByText('Words in the device name');
    fireEvent.click(screen.getByRole('tab', { name: 'Result statuses' }));
    await screen.findByLabelText('Key of Skipped');
    expect((screen.getByLabelText('OOS derived from') as HTMLSelectElement).value).toBe('Skipped');
  });

  it('turns Total Item on Summary off and on from Result statuses', async () => {
    let sent: Record<string, unknown> | null = null;
    server.use(http.put('*/api/v1/testing/PAY-1100/config/result_status', async ({ request }) => {
      sent = await request.json() as Record<string, unknown>;
      return HttpResponse.json(ankenConfig({ ...testingConfig, result_status: JSON.stringify(sent) }));
    }));
    renderApp('/testing/config?anken=PAY-1100');
    const toggle = await screen.findByRole('checkbox', { name: 'Show Total Item on Summary' }) as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    expect(screen.queryByText(/A test item is one row/)).toBeNull();
    const help = button('About Total Item');
    fireEvent.focus(help);
    const tip = screen.getByRole('tooltip');
    expect(tip.textContent).toContain('A test item is one row');
    expect(help.getAttribute('aria-describedby')).toBe(tip.id);
    fireEvent.keyDown(help, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(toggle.checked).toBe(true);
    fireEvent.click(toggle);
    fireEvent.click(button('Save'));
    await screen.findByText('Result statuses saved');
    expect(sent).toMatchObject({ show_total_item: false });
  });

  it('keeps edits made while a previous save is pending', async () => {
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    let stored = testingConfig;
    server.use(http.get('*/api/v1/testing/PAY-1100/config', () => HttpResponse.json(ankenConfig(stored))),
      http.put('*/api/v1/testing/PAY-1100/config/result_status', async ({ request }) => {
        const json = await request.json();
        await gate;
        stored = { ...testingConfig, result_status: JSON.stringify(json) };
        return HttpResponse.json(ankenConfig(stored));
      }));
    renderApp('/testing/config?anken=PAY-1100');
    const field = await screen.findByLabelText('Label of NG');
    fireEvent.change(field, { target: { value: 'First' } });
    fireEvent.click(button('Save'));
    fireEvent.change(field, { target: { value: 'Second' } });
    finish();
    await screen.findByText('Result statuses saved');
    expect((screen.getByLabelText('Label of NG') as HTMLInputElement).value).toBe('Second');
    expect(screen.getByText('Unsaved')).toBeTruthy();
    fireEvent.click(button('Revert'));
    expect((screen.getByLabelText('Label of NG') as HTMLInputElement).value).toBe('First');
  });

  it('edits a status, saves it and shows the server error on an invalid config', async () => {
    let stored = { ...testingConfig };
    const saved: unknown[] = [];
    server.use(
      http.get(`${API}/PAY-1100/config`, () => HttpResponse.json(ankenConfig(stored))),
      http.put(`${API}/PAY-1100/config/:name`, async ({ request, params }) => {
        const body = await request.json() as { statuses: { key: string }[] };
        if (body.statuses.some((s) => !s.key)) {
          return HttpResponse.json({ code: 'invalid', detail: 'result_status: status 1 has no key' }, { status: 422, headers: { 'Content-Type': 'application/problem+json' } });
        }
        saved.push(body);
        stored = { ...stored, [params.name as string]: JSON.stringify(body) };
        return HttpResponse.json(ankenConfig(stored));
      }),
    );
    renderApp('/testing/config?anken=PAY-1100');
    const card = await screen.findByRole('region', { name: 'Result statuses' });
    expect(within(card).queryByText('Unsaved')).toBeNull();
    fireEvent.change(within(card).getByRole('textbox', { name: 'Label of NG' }), { target: { value: 'NG (bug)' } });
    expect(within(card).getByText('Unsaved')).toBeTruthy();
    fireEvent.click(within(card).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    const body = saved[0] as { statuses: { key: string; label: string; badge?: string }[]; needs_reason: string[] };
    expect(body.statuses[1]).toMatchObject({ key: 'NG', label: 'NG (bug)', badge: 'bg-danger' }); // fields the screen does not show are kept
    expect(body.needs_reason).toEqual(['NG', 'NG-OK', 'Pending', 'Cancel']);
    await waitFor(() => expect(within(screen.getByRole('region', { name: 'Result statuses' })).queryByText('Unsaved')).toBeNull());

    const again = screen.getByRole('region', { name: 'Result statuses' });
    fireEvent.change(within(again).getByRole('textbox', { name: 'Key of OK' }), { target: { value: '' } });
    fireEvent.click(within(again).getByRole('button', { name: 'Save' }));
    expect((await within(again).findByRole('alert')).textContent).toContain('status 1 has no key');
    fireEvent.click(within(again).getByRole('button', { name: 'Revert' }));
    expect((within(screen.getByRole('region', { name: 'Result statuses' })).getByRole('textbox', { name: 'Key of OK' }) as HTMLInputElement).value).toBe('OK');

    fireEvent.click(screen.getByRole('tab', { name: 'Device families' }));
    const devices = await screen.findByRole('region', { name: 'Device families' });
    expect((within(devices).getByRole('textbox', { name: 'Label of iPad' }) as HTMLInputElement).value).toBe('iPad');
    expect(within(devices).queryByText('Add at least one word: this family finds no device.')).toBeNull();
    fireEvent.change(within(devices).getByRole('textbox', { name: 'Words of iPad' }), { target: { value: '' } });
    expect(within(devices).getByText('Add at least one word: this family finds no device.')).toBeTruthy();
  });

  it.each([reader, pim])('replaces Config with Summary for a $role', async (me) => {
    server.use(http.get('*/api/v1/me', () => HttpResponse.json(me)));
    const { router } = renderApp('/testing/config?anken=PAY-1100&group=12');
    await screen.findByRole('tab', { name: 'Summary', selected: true });
    expect(router.state.location.href).toBe('/testing?anken=PAY-1100');
    expect(router.history.length).toBe(1);
    expect(screen.queryByRole('tab', { name: 'Config' })).toBeNull();
  });

  it('shows all Testing tabs to an admin; an old link to Report groups opens the first Config tab', async () => {
    renderApp('/testing/config?tab=groups');
    await screen.findByRole('tab', { name: 'Result statuses', selected: true });
    expect(screen.queryByRole('tab', { name: 'Report groups' })).toBeNull();
    const tabs = within(screen.getByRole('tablist', { name: 'Testing' }));
    expect(tabs.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Summary', 'Daily', 'Detail', 'Tool', 'Config']);
    expect(tabs.getByRole('tab', { name: 'Config', selected: true })).toBeTruthy();
  });
});

describe('Testing › File', () => {
  beforeEach(() => server.use(
    http.get(`${API}/PAY-1100/files/7`, () => HttpResponse.json(fileView)),
    http.get(`${API}/PAY-1100/cases`, ({ request }) => {
      const keys = new URL(request.url).searchParams.getAll('status');
      return HttpResponse.json(fileView.cases.filter((c) => !keys.length || keys.includes(c.status)));
    }),
  ));

  it('groups file figures in one card and clears only applied filters', async () => {
    const { router } = renderApp('/testing/file?anken=PAY-1100&file=7&by=device');
    const figures = await screen.findByRole('group', { name: 'File figures' });
    expect(figures.classList.contains('card')).toBe(true);
    expect(figures.querySelectorAll('.card')).toHaveLength(0);
    expect(within(figures).getAllByRole('button')).toHaveLength(fileView.statuses.length + 1);
    expect(button('Total 4').getAttribute('aria-pressed')).toBe('true');
    const excluded = button(/Out Of Scope 1 Excluded from total/);
    expect(excluded.title).toContain('Excluded from total');
    expect(excluded.querySelector('.lucide-eye-off')).toBeTruthy();
    expect(button('NG 2').querySelector('.lucide-eye-off')).toBeNull();
    expect(figures.textContent).toMatch(/Sheets 2.*Devices 2/);
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
    fireEvent.click(button('NG 2'));
    await screen.findByRole('button', { name: 'NG 2', pressed: true });
    expect(button('NG 2').querySelector('svg')).toBeTruthy();
    fireEvent.click(button('Clear'));
    await waitFor(() => expect(router.state.location.search).toEqual({ anken: 'PAY-1100', file: 7, by: 'device' }));
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
  });

  it('points readers to Summary even with a saved Tool origin', async () => {
    asReader();
    const { router } = renderApp('/testing/file?anken=PAY-1100');
    await screen.findByText('Choose an uploaded file in Summary.');
    await router.navigate({ to: '/testing/file', search: { anken: 'PAY-1100', file: 7 }, state: { testingOrigin: 'tool' } });
    await screen.findByRole('region', { name: 'Case count' });
    expect(screen.getByRole('tab', { name: 'Summary', selected: true })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Tool' })).toBeNull();
  });

  it('returns to Tool after opening and closing a ticket', async () => {
    server.use(http.get('*/api/v1/testing/PAY-1100/files/7', () => HttpResponse.json({ ...fileView,
      cases: [{ ...fileView.cases[0], ticket_id: 'PAY-1213' }] })));
    const { router } = renderApp('/testing/tool?anken=PAY-1100');
    fireEvent.click(await screen.findByRole('link', { name: fileView.file.name }));
    fireEvent.click(await screen.findByRole('button', { name: 'PAY-1213' }));
    const panel = await screen.findByRole('complementary', { name: 'Ticket PAY-1213' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(router.state.location.search.ticket).toBeUndefined());
    fireEvent.click(button('Back'));
    await waitFor(() => expect(router.state.location.pathname).toBe('/testing/tool'));
  });

  it('keeps a long sheet selection accessible in a compact clear control', async () => {
    const sheets = Array.from({ length: 25 }, (_, i) => 'Long sheet name number ' + i);
    const { router } = renderApp('/testing/detail?anken=PAY-1100&file=7&sheet=' + encodeURIComponent(JSON.stringify(sheets)));
    const clear = await screen.findByRole('button', { name: /Clear sheet filter/ });
    expect(clear.textContent).toBe('25 sheets');
    expect(clear.title).toBe(sheets.join(', '));
    fireEvent.click(clear);
    await waitFor(() => expect(router.state.location.search.sheet).toBeUndefined());
  });

  it('opens an uploaded file by name and breaks down its counted cases by scope or device and sheet', async () => {
    const { router } = renderApp('/testing?anken=PAY-1100&phase=ITA&inRows=split');
    const table = await screen.findByRole('region', { name: 'In scope' });
    fireEvent.click(within(table).getAllByRole('link', { name: fileView.file.name })[0]);
    const counts = within(await screen.findByRole('region', { name: 'Case count' }));
    expect(router.state.location.search).toMatchObject({ file: 7, phase: 'ITA', anken: 'PAY-1100' });
    expect(button('Total 4')).toBeTruthy();
    expect(counts.getByRole('row', { name: /Login JP.*1/ })).toBeTruthy();
    expect(counts.getByRole('row', { name: 'Total 4' })).toBeTruthy();
    fireEvent.click(button('By device'));
    expect(await counts.findByText('iPad Air')).toBeTruthy();
    fireEvent.change(counts.getByLabelText('Sheet'), { target: { value: 'Login extra' } });
    expect(await counts.findByRole('row', { name: 'Total 2' })).toBeTruthy();
    expect(counts.queryByText('iPad Air')).toBeNull();
    fireEvent.change(screen.getByLabelText('Scope'), { target: { value: 'JP' } });
    await screen.findByRole('button', { name: 'Total 1' });
    expect(counts.getByRole('row', { name: 'Total 1' })).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Open work' })).queryByText('L1')).toBeNull();
    fireEvent.click(button(/Back/));
    await waitFor(() => expect(router.state.location.pathname).toBe('/testing'));
    expect(router.state.location.search).toMatchObject({ inRows: 'split', phase: 'ITA' });
  });

  it('filters sheets and open work by status while Case count stays independent', async () => {
    renderApp('/testing/file?anken=PAY-1100&file=7');
    const work = within(await screen.findByRole('region', { name: 'Open work' }));
    const sheets = within(screen.getByRole('region', { name: 'By sheet' }));
    expect(work.getByText('E1')).toBeTruthy();
    expect(work.queryByText('E2')).toBeNull();
    fireEvent.click(button('NG 2'));
    await waitFor(() => expect(sheets.queryByText('Login extra')).toBeNull());
    expect(sheets.getByRole('link', { name: '1 Out Of Scope in Login' })).toBeTruthy();
    expect(work.queryByText('E1')).toBeNull();
    expect(within(screen.getByRole('region', { name: 'Case count' })).getByRole('cell', { name: 'Login extra' })).toBeTruthy();
    // All by default: the out-of-scope JP case L3 stays listed with its Missing data, but owes no reason.
    expect(work.getByText('L1')).toBeTruthy();
    expect(work.getByText('L3')).toBeTruthy();
    expect(button('Missing reason · 0').disabled).toBe(true);
    fireEvent.click(button('In scope'));
    await waitFor(() => expect(work.queryByText('L3')).toBeNull());
    expect(work.getByText('L1')).toBeTruthy();
    fireEvent.click(button('Out scope'));
    await work.findByText('L3');
    expect(work.queryByText('L1')).toBeNull();
    fireEvent.click(button('All'));
    await work.findByText('L1');
    fireEvent.click(button('Missing data · 1'));
    await waitFor(() => expect(work.queryByText('L1')).toBeNull());
    expect(work.getByText('L3')).toBeTruthy();
    // Missing data covers every status, OK included, once no status is picked.
    fireEvent.click(button('NG 2'));
    expect(await work.findByText('E3')).toBeTruthy();
    expect(work.getByText('L2')).toBeTruthy();
    expect(button('Missing data · 3').getAttribute('aria-pressed')).toBe('true');
    expect(work.queryByText('E1')).toBeNull();
  });

  it('keeps a filtered footer on the matching sheets when opening Detail', async () => {
    const { router } = renderApp('/testing/file?anken=PAY-1100&file=7&status=NG');
    const sheets = within(await screen.findByRole('region', { name: 'By sheet' }));
    fireEvent.click(sheets.getByRole('link', { name: '2 cases in shown sheets' }));
    await screen.findByText('2 cases');
    expect(router.state.location.search).toMatchObject({ sheet: ['Login'] });
    expect(screen.queryByText('E1')).toBeNull();
  });

  it('links only uploaded Tool files and forces the device breakdown without managed scope', async () => {
    server.use(http.get(`${API}/PAY-1100/files/7`, () => HttpResponse.json({ ...fileView, manage_scope: false,
      scopes: [{ key: 'ALL', label: 'All', match: [], excluded: false, fallback: false }],
      rows: fileView.rows.map((r) => ({ ...r, scope_group: 'ALL' })),
      cases: fileView.cases.map((c) => ({ ...c, scope: '', scope_group: 'ALL' })),
    })));
    const { router } = renderApp('/testing/tool?anken=PAY-1100');
    const link = await screen.findByRole('link', { name: fileView.file.name });
    expect(screen.queryByRole('link', { name: 'TC_Sample_01.xlsx' })).toBeNull();
    fireEvent.click(link);
    const counts = within(await screen.findByRole('region', { name: 'Case count' }));
    expect(screen.getByRole('tab', { name: 'Tool', selected: true })).toBeTruthy();
    expect(counts.getByText('iPad Air')).toBeTruthy();
    expect(screen.queryByLabelText('Scope')).toBeNull();
    expect(screen.queryByRole('button', { name: 'By scope' })).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'Scope' })).toBeNull();
    fireEvent.click(button('Back'));
    await waitFor(() => expect(router.state.location.pathname).toBe('/testing/tool'));
  });

  it('drills into a sheet total including excluded groups, with an exact clearable sheet filter', async () => {
    const { router } = renderApp('/testing/file?anken=PAY-1100&file=7');
    const sheets = within(await screen.findByRole('region', { name: 'By sheet' }));
    fireEvent.click(sheets.getByRole('link', { name: '2 cases in Login' }));
    await screen.findByText('2 cases');
    expect(router.state.location.search).toMatchObject({ file: 7, sheet: 'Login', scope: summary.scopes.map((g) => g.key),
      status: summary.statuses.filter((s) => !s.excluded).map((s) => s.key) });
    expect(screen.getByText('L3')).toBeTruthy();
    expect(screen.queryByText('E1')).toBeNull();
    fireEvent.click(button(/Clear sheet.*Login/));
    expect(await screen.findByText('5 cases')).toBeTruthy();
  });
});

describe('Testing › Summary and Detail', () => {
  beforeEach(() => server.use(http.get(`${API}/PAY-1100/summary`, () => HttpResponse.json(summary))));

  it('limits Summary counts to phased files in Detail and keeps direct Detail unrestricted', async () => {
    const missing = { id: 9, name: 'Unassigned.xlsx', phase: null, task: null, function: null };
    server.use(
      http.get(`${API}/PAY-1100/summary`, ({ request }) => HttpResponse.json(new URL(request.url).searchParams.has('metadata')
        ? { ...summary, files: [...summary.files, missing], rows: [] } : summary)),
      http.get(`${API}/PAY-1100/cases`, () => HttpResponse.json([cases[0], { ...cases[0], file_id: 9, case_no: '999' }])),
    );
    const { router } = renderApp('/testing?anken=PAY-1100');
    fireEvent.click(within(await screen.findByRole('group', { name: 'Totals' })).getByRole('link', { name: /^Total/ }));
    const table = within(await screen.findByRole('table', { name: 'Cases' }));
    expect(router.state.location.search).toMatchObject({ phased: true });
    expect(table.getByText('4')).toBeTruthy();
    expect(table.queryByText('999')).toBeNull();
    await openFilters();
    expect(screen.queryByRole('option', { name: missing.name })).toBeNull();
    await router.navigate({ to: '/testing/detail', search: { anken: 'PAY-1100', status: [] } });
    expect(await screen.findByText('999')).toBeTruthy();
    expect(screen.getByRole('option', { name: missing.name })).toBeTruthy();
  });

  it('explains who uploads results to a reader when no file has a Phase', async () => {
    asReader();
    server.use(http.get(`${API}/PAY-1100/summary`, () => HttpResponse.json({ ...summary, files: [], rows: [], phases: [] })));
    renderApp('/testing?anken=PAY-1100');
    await screen.findByText('No results for files with a Phase. An admin or a PIM uploads results and links a Phase in Tool.');
  });

  it('explains how to include uploaded results when no file has a Phase', async () => {
    server.use(http.get(`${API}/PAY-1100/summary`, () => HttpResponse.json({ ...summary, files: [], rows: [], phases: [] })));
    renderApp('/testing?anken=PAY-1100');
    expect(await screen.findByText(/link a Phase in Tool/)).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Totals' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Burndown chart' })).toBeNull();
  });

  it('lets the user leave a stale Summary file filter', async () => {
    renderApp('/testing?anken=PAY-1100&file=999');
    fireEvent.click(await screen.findByRole('button', { name: 'Show every file' }));
    expect(await screen.findByRole('group', { name: 'Totals' })).toBeTruthy();
  });

  it('narrows Detail to In scope or Out scope cases', async () => {
    server.use(http.get('*/api/v1/testing/PAY-1100/cases', () => HttpResponse.json(cases)));
    const { router } = renderApp('/testing/detail?anken=PAY-1100');
    await router.navigate({ to: '/testing/detail', search: { anken: 'PAY-1100', status: [], scope: ['FPT', 'JP'] } });
    await screen.findByText('4 cases');
    await openFilters();
    fireEvent.click(button('Out scope'));
    await screen.findByText('1 case');
    expect(screen.getByText('9')).toBeTruthy();
    fireEvent.click(button('In scope'));
    await screen.findByText('3 cases');
    expect(screen.queryByText('9')).toBeNull();
  });

  it('counts All, hides Scope and clears stale scope links in Detail', async () => {
    const all = { ...summary, manage_scope: false, scopes: [{ key: 'ALL', label: 'All', match: [], excluded: false, fallback: false }],
      rows: summary.rows.map((r) => ({ ...r, scope_group: 'ALL' })) };
    server.use(
      http.get(`${API}/PAY-1100/summary`, () => HttpResponse.json(all)),
      http.get(`${API}/PAY-1100/cases`, () => HttpResponse.json(cases.map((c) => ({ ...c, scope: '', scope_group: 'ALL' })))),
    );
    const { router } = renderApp('/testing?anken=PAY-1100');
    expect(within(await screen.findByRole('group', { name: 'Totals' })).getByText('45')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'In scope' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Out scope' })).toBeNull();
    expect(screen.queryByRole('group', { name: /^Scope groups of/ })).toBeNull();
    await router.navigate({ to: '/testing/detail', search: { anken: 'PAY-1100', scope: ['JP'], status: [] } });
    await openFilters();
    const chips = await screen.findByRole('group', { name: 'Scope groups' });
    expect(within(chips).getAllByRole('button')).toHaveLength(1);
    const chip = within(chips).getByRole('button', { name: 'All' }) as HTMLButtonElement;
    expect(chip.disabled).toBe(true);
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    expect(await screen.findByText('4 cases')).toBeTruthy();
    expect(screen.queryByRole('columnheader', { name: 'Scope' })).toBeNull();
    await waitFor(() => expect(router.state.location.search.scope).toBeUndefined());
  });

  it('requests only metadata for the Detail filters', async () => {
    const asked: string[] = [];
    server.use(http.get('*/api/v1/testing/PAY-1100/summary', ({ request }) => {
      asked.push(new URL(request.url).searchParams.get('metadata') ?? '');
      return HttpResponse.json({ ...summary, rows: [] });
    }), http.get('*/api/v1/testing/PAY-1100/cases', () => HttpResponse.json(cases)));
    renderApp('/testing/detail?anken=PAY-1100&file=7');
    await screen.findByText('Button does nothing');
    expect(asked).toEqual(['true']);
  });

  it('keeps the phase and requests only the selected file for a row count', async () => {
    const asked: string[] = [];
    server.use(http.get('*/api/v1/testing/PAY-1100/cases', ({ request }) => {
      asked.push(new URL(request.url).searchParams.get('file') ?? '');
      return HttpResponse.json(cases);
    }));
    const { router } = renderApp('/testing?anken=PAY-1100&phase=ITA');
    fireEvent.click(await screen.findByRole('link', { name: '2 NG in TC_Sample_02.xlsx' }));
    await screen.findByText('Button does nothing');
    expect(asked).toEqual(['7']);
    expect(router.state.location.search.phase).toBe('ITA');
  });

  it('ignores and removes obsolete Summary selections when scope is off', async () => {
    server.use(http.get('*/api/v1/testing/PAY-1100/summary', () => HttpResponse.json({ ...summary, manage_scope: false,
      scopes: [{ key: 'ALL', label: 'All', excluded: false }], rows: summary.rows.map((r) => ({ ...r, scope_group: 'ALL' })) })));
    const { router } = renderApp('/testing?anken=PAY-1100&inScopes=["FPT"]');
    await screen.findByRole('link', { name: fileView.file.name });
    await waitFor(() => expect(router.state.location.search.inScopes).toBeUndefined());
  });

  it.each(['device', 'family'] as const)('keeps a valid %s and PIC through a status with no matching cases', async (filter) => {
    const phone = cases[0];
    const tablet = { ...phone, status: 'OK', device: 'iPad', family: 'iPad', pic: 'Bo', note: 'Tablet result' };
    server.use(http.get('*/api/v1/testing/PAY-1100/cases', ({ request }) => {
      const keys = new URL(request.url).searchParams.getAll('status');
      return HttpResponse.json([phone, tablet].filter((r) => !keys.length || keys.includes(r.status)));
    }));
    const { router } = renderApp('/testing/detail?anken=PAY-1100&file=7&status=[]&' + filter + '=' + encodeURIComponent(phone[filter]));
    await screen.findByText(phone.note);
    await openFilters();
    fireEvent.change(screen.getByLabelText('PIC'), { target: { value: phone.pic } });
    const chips = within(screen.getByRole('group', { name: 'Statuses' }));
    fireEvent.click(chips.getByRole('button', { name: 'OK' }));
    await screen.findByRole('option', { name: 'Bo' });
    await waitFor(() => expect(chips.getByRole('button', { name: 'OK' }).getAttribute('aria-pressed')).toBe('true'));
    await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
    expect(router.state.location.search[filter]).toBe(phone[filter]);
    expect((screen.getByLabelText('PIC') as HTMLSelectElement).value).toBe(phone.pic);
    expect(screen.getByText('No case matches these filters.')).toBeTruthy();
    fireEvent.click(chips.getByRole('button', { name: 'OK' }));
    expect(await screen.findByText(phone.note)).toBeTruthy();
    expect(screen.queryByText(tablet.note)).toBeNull();
  });

  it('clears a PIC and device absent from a new Detail phase', async () => {
    server.use(http.get('*/api/v1/testing/PAY-1100/cases', () => HttpResponse.json([...cases,
      { ...cases[0], file_id: 8, device: 'Other phone', pic: 'Bo' }])));
    const { router } = renderApp('/testing/detail?anken=PAY-1100&device=Other%20phone');
    await openFilters();
    await screen.findByRole('option', { name: 'Bo' });
    fireEvent.change(screen.getByLabelText('PIC'), { target: { value: 'Bo' } });
    fireEvent.change(screen.getByLabelText('Phase'), { target: { value: 'ITA' } });
    await waitFor(() => expect(router.state.location.search.device).toBeUndefined());
    expect(await screen.findByText('Button does nothing')).toBeTruthy();
  });

  it('hides previous cases until the new status is loaded', async () => {
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    server.use(http.get('*/api/v1/testing/PAY-1100/cases', async ({ request }) => {
      if (new URL(request.url).searchParams.has('status')) return HttpResponse.json(cases);
      await gate;
      return HttpResponse.json([]);
    }));
    renderApp('/testing/detail?anken=PAY-1100');
    await screen.findByText('Button does nothing');
    fireEvent.click(within(screen.getByRole('group', { name: 'Statuses' })).getByRole('button', { name: 'All' }));
    await screen.findAllByText('Loading…');
    expect(screen.queryByText('Button does nothing')).toBeNull();
    finish();
    await screen.findByText('No case matches these filters.');
  });

  it.each(['detail', 'file'])('does not sort again on page changes in %s', async (page) => {
    const many = Array.from({ length: 55 }, (_, i) => ({ ...cases[0], row: i + 1, case_no: String(i + 1) }));
    server.use(http.get('*/api/v1/testing/PAY-1100/cases', () => HttpResponse.json(many)),
      http.get('*/api/v1/testing/PAY-1100/files/7', () => HttpResponse.json({ ...fileView, cases: many })));
    const spy = vi.spyOn(detailModel, 'sortCases');
    try {
      renderApp('/testing/' + page + '?anken=PAY-1100&file=7');
      const table = await screen.findByRole('table', { name: 'Cases' });
      fireEvent.click(within(table).getByRole('button', { name: 'No.' }));
      expect(spy).toHaveBeenCalled();
      spy.mockClear();
      fireEvent.click(button('Next'));
      expect(within(table).getAllByRole('row')).toHaveLength(6);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('shows Total Item beside the cases when the config turns it on: an item tested on several devices counts once', async () => {
    renderApp('/testing?anken=PAY-1100');
    const fpt = await screen.findByRole('region', { name: 'In scope' });
    const head = within(fpt).getAllByRole('columnheader').map((h) => h.textContent);
    expect(head.indexOf('Total Item')).toBe(head.indexOf('Total') - 1);
    // TC_Sample_02: 20 items, tested on iPhone 15 (20 cases) and iPad Air (10 cases).
    const row = within(fpt).getByRole('row', { name: /^TC_Sample_02\.xlsx/ });
    expect(within(row).getAllByRole('cell')[2].textContent).toBe('20');
    expect(within(row).getAllByRole('cell')[3].textContent).toBe('30');
    const foot = within(fpt).getAllByRole('row').at(-1);
    expect(foot && within(foot).getAllByRole('cell')[2].textContent).toBe('32');
    expect(within(screen.getByRole('region', { name: 'Out scope' })).getByRole('columnheader', { name: /Total Item/ })).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Summary' })).queryByText(/Total Item/)).toBeNull();
  });

  it('hides Total Item when the config turns it off', async () => {
    server.use(http.get(`${API}/PAY-1100/summary`, () => HttpResponse.json({ ...summary, show_total_item: false, rows: summary.rows.map((r) => ({ ...r, items: [] })) })));
    renderApp('/testing?anken=PAY-1100');
    const fpt = await screen.findByRole('region', { name: 'In scope' });
    expect(within(fpt).queryByRole('columnheader', { name: /Total Item/ })).toBeNull();
  });

  it('opens Detail on a count with its filters', async () => {
    server.use(http.get(`${API}/PAY-1100/cases`, () => HttpResponse.json(cases)));
    const { router } = renderApp('/testing?anken=PAY-1100');
    const kpis = await screen.findByRole('group', { name: 'Totals' });
    expect(within(kpis).getByText('42')).toBeTruthy(); // the JP group is not in the total
    const fpt = screen.getByRole('region', { name: 'In scope' });
    expect(within(screen.getByRole('region', { name: 'Out scope' })).getByText('Not in total')).toBeTruthy();
    expect(within(fpt).queryByText(/ITA Execute › Login/)).toBeNull(); // the file name only, no function
    fireEvent.click(within(fpt).getByRole('link', { name: '2 NG in TC_Sample_02.xlsx' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/testing/detail'));
    expect(router.state.location.search).toMatchObject({ status: ['NG'], file: 7, scope: ['FPT', 'JM'] });

    const counted = ['OK', 'NG', 'NG-OK', 'Pending', 'Cancel', 'NYS'];
    await router.navigate({ to: '/testing', search: { anken: 'PAY-1100' } });
    const total = within(await screen.findByRole('region', { name: 'In scope' })).getAllByRole('link', { name: /cases in TC_Sample_02\.xlsx/ })[0];
    fireEvent.click(total);
    await waitFor(() => expect(router.state.location.search).toMatchObject({ status: counted, file: 7, scope: ['FPT', 'JM'] }));
    await router.navigate({ to: '/testing', search: { anken: 'PAY-1100' } });
    fireEvent.click(within(await screen.findByRole('group', { name: 'Totals' })).getByRole('link', { name: /^Total/ }));
    await waitFor(() => expect(router.state.location.search).toMatchObject({ status: counted, scope: ['FPT', 'JM'] }));

    await router.navigate({ to: '/testing', search: { anken: 'PAY-1100', inRows: 'split' } });
    const split = await screen.findByRole('region', { name: 'In scope' });
    fireEvent.click(within(split).getByRole('link', { name: '5 OK in TC_Sample_02.xlsx on iPad Air' }));
    await waitFor(() => expect(router.state.location.search).toMatchObject({ status: ['OK'], file: 7, scope: ['FPT', 'JM'], device: 'iPad Air' }));

    await router.navigate({ to: '/testing', search: { anken: 'PAY-1100', inScopes: ['JM'] } }); // JM Support has no cases here
    const available = within(await screen.findByRole('region', { name: 'In scope' }));
    expect(available.getByText('FPT')).toBeTruthy();
    expect(available.getByText('42 cases')).toBeTruthy();
    expect(available.queryByText('FPT 42')).toBeNull();
    expect(available.queryByText(/JM Support/)).toBeNull();
    expect(available.getByRole('link', { name: '30 cases in TC_Sample_02.xlsx' })).toBeTruthy();
  });

  it('shows a Summary card: the totals of the shown statuses on the left, the ring of their shares on the right', async () => {
    const { router } = renderApp('/testing?anken=PAY-1100&phase=ITA');
    const card = await screen.findByRole('region', { name: 'Summary' });
    const tiles = within(card).getByRole('group', { name: 'Totals' });
    expect(within(tiles).getAllByRole('link').map((a) => a.getAttribute('aria-label')?.split(':')[0]))
      .toEqual(['Total', 'OK', 'NG', 'NG-OK', 'Pending', 'Cancel', 'NYS']);
    expect(within(tiles).queryByText(/Worked|Remaining|To review/)).toBeNull();
    expect(within(tiles).getByRole('link', { name: /^NG:/ }).getAttribute('aria-label')).toMatch(/^NG: \d+ cases?, \d+%$/);
    expect(within(card).queryByText(/cases in scope/)).toBeNull(); // the Total tile says it
    const ring = within(card).getByRole('img', { name: /^Results:/ });
    expect(ring.getAttribute('aria-label')).toMatch(/OK \d+ \(\d+%\)/);
    expect(within(card).queryByRole('list')).toBeNull(); // the table names the statuses: no second legend
    const table = within(card).getByRole('table', { name: 'Summary figures' });
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Status', 'Cases', 'Share']);
    const body = within(table).getAllByRole('row').slice(1);
    expect(body.map((r) => within(r).getAllByRole('cell')[0].textContent)).toEqual(['Total', 'OK', 'NG', 'NG-OK', 'Pending', 'Cancel', 'NYS']);
    expect(body[0].textContent).toContain('100%');
    expect(card.querySelectorAll('.tc-share-bar')).toHaveLength(6); // a share bar on each status row, none on Total
    expect(card.querySelector('.tc-ring-cap')?.textContent).toMatch(/^\d+ of \d+ cases executed$/);
    fireEvent.click(within(tiles).getByRole('link', { name: /^NG:/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/testing/detail'));
    expect(router.state.location.search).toMatchObject({ status: ['NG'], phase: 'ITA' });
  });

  it('puts phase in the report bar and keeps independent row modes', async () => {
    const { router } = renderApp('/testing?anken=PAY-1100');
    const card = await screen.findByRole('region', { name: 'Summary' });
    expect(within(card).queryByLabelText('Phase')).toBeNull();
    expect(screen.getByRole('combobox', { name: 'Phase' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Which phase a file is in' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Filter( |$)/ })).toBeNull();
    fireEvent.change(within(screen.getByRole('region', { name: 'In scope' })).getByLabelText('Rows'), { target: { value: 'split' } });
    await waitFor(() => expect(router.state.location.search).toMatchObject({ inRows: 'split' }));
    expect(router.state.location.search).not.toHaveProperty('outRows');
    // the Rows selectors change their own table only
    const out = within(screen.getByRole('region', { name: 'Out scope' }));
    expect((out.getByLabelText('Rows') as HTMLSelectElement).value).toBe('combined');
    expect(within(screen.getByRole('region', { name: 'In scope' })).getAllByRole('columnheader').map((h) => h.textContent)).toContain('Device');
    expect(out.getAllByRole('columnheader').map((h) => h.textContent)).not.toContain('Device');
  });

  it('resizes the File column of every scope table and keeps the width', async () => {
    renderApp('/testing?anken=PAY-1100');
    const fpt = within(await screen.findByRole('region', { name: 'In scope' }));
    const handle = fpt.getByRole('separator', { name: 'Resize the File column' });
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    const width = (name: string) => (within(screen.getByRole('region', { name })).getAllByRole('columnheader')[0] as HTMLElement).style.width;
    expect(width('In scope')).toBe('252px'); // 220 + 2 × 16
    expect(width('Out scope')).toBe('252px');
    cleanup();
    renderApp('/testing?anken=PAY-1100');
    await screen.findByRole('region', { name: 'In scope' });
    expect(width('In scope')).toBe('252px');
    fireEvent.doubleClick(within(screen.getByRole('region', { name: 'In scope' })).getByRole('separator', { name: 'Resize the File column' }));
    expect(width('In scope')).toBe('');
  });

  it('pages each scope table by 5, 10 or every file, 10 by default, and shows no function under the file name', async () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ id: 100 + i, name: `TC_Many_${String(i + 1).padStart(2, '0')}.xlsx`, task: null, function: null, phase: 'ITA' }));
    server.use(http.get(`${API}/PAY-1100/summary`, () => HttpResponse.json({
      ...summary, files: many,
      rows: many.map((f) => ({ scope_group: 'FPT', file_id: f.id, device: 'iPhone 15', family: 'iPhone', counts: { OK: 1 }, total: 1, items: [0] })),
    })));
    const { router } = renderApp('/testing?anken=PAY-1100');
    const fpt = within(await screen.findByRole('region', { name: 'In scope' }));
    const names = () => fpt.getAllByRole('row').filter((r) => r.parentElement?.tagName === 'TBODY')
      .map((r) => r.textContent?.match(/TC_Many_\d+/)?.[0]);
    expect(fpt.getAllByRole('columnheader')[0].textContent).toBe('File');
    expect(fpt.queryByText('Not linked to a function')).toBeNull();
    expect(names()).toHaveLength(10);
    expect(fpt.getByText('Files 1–10 of 12')).toBeTruthy();
    fireEvent.click(fpt.getByRole('button', { name: 'Next page' }));
    expect(names()).toEqual(['TC_Many_11', 'TC_Many_12']);
    expect(within(fpt.getByRole('row', { name: /^Total/ })).getAllByText('12').length).toBeGreaterThan(0); // the total is still every file
    fireEvent.change(fpt.getByLabelText('Files per page'), { target: { value: '5' } });
    await waitFor(() => expect(router.state.location.search).toMatchObject({ inPer: '5' }));
    expect(names()).toHaveLength(5);
    expect(fpt.getByText('Files 1–5 of 12')).toBeTruthy();
    fireEvent.change(fpt.getByLabelText('Files per page'), { target: { value: 'all' } });
    await waitFor(() => expect(router.state.location.search).toMatchObject({ inPer: 'all' }));
    expect(names()).toHaveLength(12);
    expect(fpt.queryByRole('button', { name: 'Next page' })).toBeNull();
  });

  it('shows an In scope and an Out scope table whose selected scope groups add up per file', async () => {
    server.use(http.get(`${API}/PAY-1100/summary`, () => HttpResponse.json({
      ...summary, rows: [...summary.rows,
        { scope_group: 'JM', file_id: 7, device: 'iPhone 15', family: 'iPhone', counts: { OK: 4 }, total: 4, items: [0, 1, 2, 3] },
        { scope_group: 'Other', file_id: 8, device: 'iPhone 15', family: 'iPhone', counts: { NYS: 2 }, total: 2, items: [0, 1] }],
    })));
    const { router } = renderApp('/testing?anken=PAY-1100');
    const inScope = within(await screen.findByRole('region', { name: 'In scope' }));
    const out = within(screen.getByRole('region', { name: 'Out scope' }));
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label')).filter((n) => /scope$/.test(n ?? ''))).toEqual(['In scope', 'Out scope']);
    const filters = (t: typeof inScope, name: string) => within(t.getByRole('group', { name })).getAllByRole('button');
    expect(filters(inScope, 'Scope groups of In scope').map((c) => [c.textContent, c.getAttribute('aria-pressed')])).toEqual([['FPT 42', 'false'], ['JM Support 4', 'false']]);
    expect(filters(out, 'Scope groups of Out scope').map((c) => c.textContent)).toEqual(['JP 3', 'Other 2']);
    expect(inScope.getByRole('link', { name: '34 cases in TC_Sample_02.xlsx' })).toBeTruthy(); // FPT 30 + JM 4
    expect(out.getByRole('link', { name: '3 cases in TC_Sample_02.xlsx' })).toBeTruthy();
    expect(out.getByRole('link', { name: '2 cases in TC_Sample_04.xlsx' })).toBeTruthy();

    fireEvent.click(filters(inScope, 'Scope groups of In scope')[0]);
    await waitFor(() => expect(router.state.location.search).toMatchObject({ inScopes: ['FPT'] }));
    expect(inScope.getByRole('link', { name: '30 cases in TC_Sample_02.xlsx' })).toBeTruthy();
    expect(out.getByRole('link', { name: '3 cases in TC_Sample_02.xlsx' })).toBeTruthy(); // the other table keeps its ticks
    fireEvent.click(inScope.getByRole('link', { name: '2 NG in TC_Sample_02.xlsx' }));
    await waitFor(() => expect(router.state.location.search).toMatchObject({ status: ['NG'], file: 7, scope: ['FPT'] }));

    await router.navigate({ to: '/testing', search: { anken: 'PAY-1100', inScopes: [] } });
    const reset = within(await screen.findByRole('region', { name: 'In scope' }));
    expect(reset.getByRole('link', { name: '34 cases in TC_Sample_02.xlsx' })).toBeTruthy();
    fireEvent.click(reset.getByRole('button', { name: 'JM Support 4' }));
    await reset.findByRole('link', { name: '4 cases in TC_Sample_02.xlsx' });
    fireEvent.click(reset.getByRole('button', { name: 'JM Support 4', pressed: true }));
    await reset.findByRole('link', { name: '34 cases in TC_Sample_02.xlsx' });
  });

  it('counts the files of a scope table by state and shows the files of one state', async () => {
    const f = (id: number) => ({ id, name: `TC_State_${id}.xlsx`, task: null, function: null, phase: 'ITA' });
    const r = (file_id: number, scope_group: string, c: Record<string, number>) => ({
      scope_group, file_id, device: 'iPhone 15', family: 'iPhone', counts: c, total: Object.values(c).reduce((a, b) => a + b, 0), items: [] });
    server.use(http.get(`${API}/PAY-1100/summary`, () => HttpResponse.json({
      ...summary, files: [f(1), f(2), f(3), f(4)],
      rows: [
        r(1, 'FPT', { OK: 28, Cancel: 2 }), // Done
        r(2, 'FPT', { OK: 20, Pending: 1, NYS: 9 }), // WIP
        r(3, 'FPT', { NYS: 30 }), // NYS
        r(4, 'FPT', { OK: 5, OOS: 3 }), r(4, 'JM', { NYS: 2 }), // WIP; Done once JM Support is unticked (Out Of Scope does not count)
      ],
    })));
    const { router } = renderApp('/testing?anken=PAY-1100');
    const table = within(await screen.findByRole('region', { name: 'In scope' }));
    const states = () => within(table.getByRole('group', { name: 'File status' })).getAllByRole('button').map((b) => b.textContent);
    expect(states()).toEqual(['Total 4', 'Done 1', 'WIP 2', 'NYS 1']);
    const files = () => table.getAllByRole('row').filter((x) => x.parentElement?.tagName === 'TBODY').map((x) => x.textContent?.match(/TC_State_\d/)?.[0]);

    fireEvent.click(table.getByRole('button', { name: 'WIP 2' }));
    await waitFor(() => expect(router.state.location.search).toMatchObject({ inState: 'wip' }));
    expect(files()).toEqual(['TC_State_2', 'TC_State_4']);
    expect(within(table.getByRole('row', { name: /^Total/ })).getAllByText('40').length).toBeGreaterThan(0); // the total of the shown files: 30 + 10

    fireEvent.click(within(table.getByRole('group', { name: 'Scope groups of In scope' })).getAllByRole('button')[0]);
    await waitFor(() => expect(states()).toEqual(['Total 4', 'Done 2', 'WIP 1', 'NYS 1']));
    expect(files()).toEqual(['TC_State_2']);

    fireEvent.click(table.getByRole('button', { name: 'Total 4' }));
    await waitFor(() => expect(router.state.location.search).not.toHaveProperty('inState'));
    expect(files()).toHaveLength(4);
  });

  it('pages the rows of the Rows mode: files when combined, a device of a file when split', async () => {
    const many = Array.from({ length: 6 }, (_, i) => ({ id: 100 + i, name: `TC_Many_${i + 1}.xlsx`, task: null, function: null, phase: 'ITA' }));
    server.use(http.get(`${API}/PAY-1100/summary`, () => HttpResponse.json({
      ...summary, files: many,
      rows: many.flatMap((f) => ['iPhone 15', 'iPad Air'].map((device) => ({ scope_group: 'FPT', file_id: f.id, device, family: device.startsWith('iPad') ? 'iPad' : 'iPhone', counts: { OK: 1 }, total: 1, items: [0] }))),
    })));
    const { router } = renderApp('/testing?anken=PAY-1100');
    const table = within(await screen.findByRole('region', { name: 'In scope' }));
    const body = () => table.getAllByRole('row').filter((r) => r.parentElement?.tagName === 'TBODY');
    fireEvent.change(table.getByLabelText('Files per page'), { target: { value: '5' } });
    expect(await table.findByText('Files 1–5 of 6')).toBeTruthy();
    expect(body()).toHaveLength(5);
    fireEvent.change(table.getByLabelText('Rows'), { target: { value: 'split' } });
    await waitFor(() => expect(router.state.location.search).toMatchObject({ inRows: 'split' }));
    expect(table.getByText('Rows 1–5 of 12')).toBeTruthy();
    expect(body()).toHaveLength(5);
    expect(table.getByRole('combobox', { name: 'Rows per page' })).toBeTruthy();
    fireEvent.change(table.getByLabelText('Rows'), { target: { value: 'family' } });
    expect(await table.findByText('Rows 1–5 of 12')).toBeTruthy();
  });

  it('formats each scope table like the source tool: total first, coloured counts, executed, a total row, sorting', async () => {
    renderApp('/testing?anken=PAY-1100');
    const fpt = await screen.findByRole('region', { name: 'In scope' });
    const heads = within(fpt).getAllByRole('columnheader').map((h) => h.textContent);
    expect(heads).toEqual(['File', 'Devices', 'Total Item', 'Total', 'OK', 'NG', 'NG-OK', 'Pending', 'Cancel', 'NYS', 'Executed']); // all-zero excluded columns left out
    // combined: one row a file with its device count, no rows to unfold
    const first = within(fpt).getAllByRole('row').filter((r) => r.parentElement?.tagName === 'TBODY')[0];
    expect(within(first).getAllByRole('cell').slice(0, 2).map((c) => c.textContent)).toEqual(['TC_Sample_02.xlsx', '2']);
    expect(within(fpt).queryByRole('button', { name: /devices of/ })).toBeNull();
    expect((within(fpt).getByRole('link', { name: '2 NG in TC_Sample_02.xlsx' }) as HTMLElement).style.color).toBe('var(--tr-danger)');
    const body = () => within(fpt).getAllByRole('row').filter((r) => r.parentElement?.tagName === 'TBODY').map((r) => r.textContent ?? '');
    expect(body()[0]).toContain('60%'); // 18 executed of 30
    expect(within(within(fpt).getByRole('row', { name: /^Total/ })).getByText('42')).toBeTruthy();
    const normal = body();
    const totalHead = () => within(fpt).getByRole('columnheader', { name: 'Total' });
    fireEvent.click(within(fpt).getByRole('button', { name: 'Total' }));
    expect(totalHead().getAttribute('aria-sort')).toBe('descending');
    expect(body()[0]).toContain('TC_Sample_02.xlsx');
    fireEvent.click(within(fpt).getByRole('button', { name: 'Total' }));
    expect(totalHead().getAttribute('aria-sort')).toBe('ascending');
    expect(body()[0]).toContain('TC_Sample_04.xlsx');
    fireEvent.click(within(fpt).getByRole('button', { name: 'Total' })); // the third click: back to the normal order
    expect(totalHead().getAttribute('aria-sort')).toBeNull();
    expect(body()).toEqual(normal);
  });

  it('shows one phase: its files only, on Summary and Detail', async () => {
    server.use(http.get(`${API}/PAY-1100/cases`, () => HttpResponse.json([...cases, { ...cases[0], file_id: 8, case_no: '30' }])));
    const { router } = renderApp('/testing?anken=PAY-1100');
    const fpt = await screen.findByRole('region', { name: 'In scope' });
    expect(within(fpt).getByText('TC_Sample_04.xlsx')).toBeTruthy();
    const picker = screen.getByRole('combobox', { name: 'Phase' }) as HTMLSelectElement;
    expect([...picker.options].map((o) => o.text)).toEqual(['Every phase', 'ITA', 'ITB']);
    fireEvent.change(picker, { target: { value: 'ITA' } });
    await waitFor(() => expect(router.state.location.search).toMatchObject({ phase: 'ITA' }));
    await waitFor(() => expect(within(screen.getByRole('region', { name: 'In scope' })).queryByText('TC_Sample_04.xlsx')).toBeNull());
    expect(within(screen.getByRole('group', { name: 'Totals' })).getByText('30')).toBeTruthy(); // file 7's FPT cases only
    fireEvent.click(within(screen.getByRole('group', { name: 'Totals' })).getByRole('link', { name: /^Total/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/testing/detail'));
    expect(router.state.location.search).toMatchObject({ phase: 'ITA' });

    await router.navigate({ to: '/testing', search: { anken: 'PAY-1100', file: 8 } });
    fireEvent.change(await screen.findByRole('combobox', { name: 'Phase' }), { target: { value: 'ITA' } });
    await waitFor(() => expect(router.state.location.search).toMatchObject({ phase: 'ITA' }));
    expect(router.state.location.search).not.toHaveProperty('file', 8); // a file of another phase is let go

    await router.navigate({ to: '/testing/detail', search: { anken: 'PAY-1100', phase: 'ITA', status: [] } });
    const table = await screen.findByRole('table', { name: 'Cases' });
    expect(within(table).queryByText('30')).toBeNull();
    expect(within(table).getByText('12')).toBeTruthy();
    await openFilters();
    const file = screen.getByRole('combobox', { name: 'File' }) as HTMLSelectElement;
    expect([...file.options].map((o) => o.text)).toEqual(['Every file', 'TC_Sample_02.xlsx']);
  });

  it('defaults Detail to the review statuses', async () => {
    let asked: string[] = [];
    server.use(http.get(`${API}/PAY-1100/cases`, ({ request }) => { asked = new URL(request.url).searchParams.getAll('status'); return HttpResponse.json(cases); }));
    renderApp('/testing/detail?anken=PAY-1100');
    const list = await screen.findByRole('region', { name: 'Test cases' });
    await waitFor(() => expect(asked).toEqual(['NG', 'NG-OK', 'Pending', 'Cancel']));
    const chips = screen.getByRole('group', { name: 'Statuses' });
    expect(within(chips).getByRole('button', { name: 'NG' }).getAttribute('aria-pressed')).toBe('true');
    expect(within(chips).getByRole('button', { name: 'OK' }).getAttribute('aria-pressed')).toBe('false');
    await within(list).findByText('Button does nothing');
    expect(within(list).queryByText('9')).toBeNull(); // the JP case: its group is not counted
    fireEvent.click(within(chips).getByRole('button', { name: 'All' }));
    await waitFor(() => expect(asked).toEqual([]));
  });

  it('sorts Detail by a column: the third click goes back to the normal order', async () => {
    server.use(http.get(`${API}/PAY-1100/cases`, () => HttpResponse.json(cases)));
    renderApp('/testing/detail?anken=PAY-1100&status=[]');
    const table = await screen.findByRole('table', { name: 'Cases' });
    await within(table).findByText('Button does nothing');
    const body = () => within(table).getAllByRole('row').slice(1).map((r) => r.textContent ?? '');
    const no = () => within(table).getByRole('columnheader', { name: 'No.' });
    expect(within(table).getAllByRole('columnheader').every((h) => !h.hasAttribute('aria-sort'))).toBe(true); // nothing sorted at first
    const normal = body();
    fireEvent.click(within(table).getByRole('button', { name: 'No.' }));
    expect(no().getAttribute('aria-sort')).toBe('ascending');
    fireEvent.click(within(table).getByRole('button', { name: 'No.' }));
    expect(no().getAttribute('aria-sort')).toBe('descending');
    expect(body()).not.toEqual(normal);
    fireEvent.click(within(table).getByRole('button', { name: 'No.' }));
    expect(no().hasAttribute('aria-sort')).toBe(false);
    expect(body()).toEqual(normal);
  });

  it('opens a Jira ticket id', async () => {
    server.use(http.get(`${API}/PAY-1100/cases`, () => HttpResponse.json(cases)));
    const { router } = renderApp('/testing/detail?anken=PAY-1100');
    const list = await screen.findByRole('region', { name: 'Test cases' });
    fireEvent.click(await within(list).findByRole('button', { name: 'PAY-1213' }));
    await waitFor(() => expect(router.state.location.search).toMatchObject({ ticket: 'PAY-1213' }));
    expect(within(list).getByText('see #12')).toBeTruthy();
    expect(within(list).queryByRole('button', { name: 'see #12' })).toBeNull();
    expect(within(list).getByText('BUG-77')).toBeTruthy(); // a bug tracker's id, not a synced Jira project
    expect(within(list).queryByRole('button', { name: 'BUG-77' })).toBeNull();
  });
});

describe('Testing › Daily', () => {
  it('keeps the filter panel open for portalled options and dates and restores focus', async () => {
    server.use(http.get(API + '/PAY-1100/daily', () => HttpResponse.json(dailyView)));
    const { router } = renderApp('/testing/daily?anken=PAY-1100&from=2026-10-05');
    const filters = await openFilters();
    const pic = filters.getByLabelText('PIC');
    fireEvent.mouseDown(pic);
    const option = within(screen.getByRole('listbox', { name: 'PIC' })).getByText('Huy');
    fireEvent.mouseDown(option);
    fireEvent.click(option);
    await waitFor(() => expect(router.state.location.search.pic).toBe('Huy'));
    expect(screen.getByRole('row', { name: /iPad Air Huy/ })).toBeTruthy();
    fireEvent.keyDown(pic, { key: 'ArrowDown' });
    fireEvent.keyDown(pic, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.click(filters.getByLabelText('Open calendar, Dates'));
    const calendar = screen.getByRole('dialog', { name: 'Choose date' });
    fireEvent.mouseDown(calendar);
    fireEvent.keyDown(calendar, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'Filters' })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.activeElement).toBe(button('Filter 2'));
    await openFilters();
    fireEvent.click(screen.getByLabelText('Open calendar, Dates'));
    const picker = within(screen.getByRole('dialog', { name: 'Choose date' }));
    for (const name of [/October 5th, 2026/, /October 6th, 2026/]) {
      const date = picker.getByRole('button', { name });
      fireEvent.mouseDown(date);
      fireEvent.click(date);
    }
    await waitFor(() => expect(router.state.location.search).toMatchObject({ from: '2026-10-05', to: '2026-10-06', pic: 'Huy' }));
    expect(screen.getByRole('dialog', { name: 'Filters' })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(button('Clear PIC: Huy')).toBeTruthy();
    expect(button('Clear 10/05 – 10/06')).toBeTruthy();
    fireEvent.click(button('Clear filters'));
    await waitFor(() => expect(router.state.location.search).toEqual({ anken: 'PAY-1100' }));
    expect(document.activeElement).toBe(button('Filter'));
    await openFilters();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows the NYS column of Daily only when a day has such a case', async () => {
    const rows = (nys: number) => ({ plan: [], rows: [{ ...day(8, 'Web', '2026-10-05', 'Lan', 2), counts: { OK: 2, NYS: nys } }] });
    let nys = 0;
    server.use(http.get(API + '/PAY-1100/daily', () => HttpResponse.json(rows(nys))));
    const first = renderApp('/testing/daily?anken=PAY-1100');
    const heads = async () => within(await screen.findByRole('region', { name: 'Daily results' })).getAllByRole('columnheader').map((h) => h.textContent);
    expect(await heads()).not.toContain('NYS');
    expect(await heads()).toContain('Pending'); // the other counted statuses stay, zero or not
    first.unmount();
    nys = 1;
    renderApp('/testing/daily?anken=PAY-1100');
    expect(await heads()).toContain('NYS');
  });

  it('keeps excluded-only cases and drops planned files from the table alone', async () => {
    server.use(http.get(API + '/PAY-1100/daily', () => HttpResponse.json({ plan: dailyView.plan,
      rows: [{ ...day(8, 'Web', '2026-10-05', 'Lan', 0), counts: { OOS: 2 } }] })));
    const { router } = renderApp('/testing/daily?anken=PAY-1100');
    const table = within(await screen.findByRole('region', { name: 'Daily results' }));
    expect(table.getByText('TC_Sample_04.xlsx')).toBeTruthy();
    expect(table.queryByText('TC_Sample_02.xlsx')).toBeNull();
    expect(table.getByRole('row', { name: /^Total/ }).textContent).toMatch(/0.*2/);
    await router.navigate({ to: '/testing/daily', search: { anken: 'PAY-1100', file: 7 } });
    await screen.findByText('No case was executed on these days.');
    expect(screen.getByText('0 executed · 15 planned')).toBeTruthy();
  });

  it('copies the filtered days for Excel, with and without the clipboard API', async () => {
    server.use(http.get(API + '/PAY-1100/daily', () => HttpResponse.json(dailyView)));
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    let typed = '';
    const execCommand = vi.fn(() => { typed = (document.activeElement as HTMLTextAreaElement).value; return true; });
    Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true });
    try {
      renderApp('/testing/daily?anken=PAY-1100&pic=Huy');
      const copy = await screen.findByRole('button', { name: 'Copy' });
      fireEvent.click(copy);
      expect(await screen.findByText('Copied 2 rows. Paste into Excel.')).toBeTruthy();
      const text = ['Date\tFile\tPIC\tTotal\tOK\tNG\tNG-OK\tPending\tCancel', '2026/10/06\tTC_Sample_02.xlsx\tHuy\t4\t4\t0\t0\t0\t0',
        '2026/10/05\tTC_Sample_02.xlsx\tHuy\t2\t2\t0\t0\t0\t0'].join('\r\n');
      expect(writeText).toHaveBeenCalledWith(text);

      Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }); // as on plain http
      copy.focus();
      fireEvent.click(copy);
      await waitFor(() => expect(execCommand).toHaveBeenCalledWith('copy'));
      expect(typed.replace(/\r?\n/g, '\r\n')).toBe(text);
      expect(document.activeElement).toBe(copy);
      execCommand.mockReturnValue(false);
      fireEvent.click(copy);
      expect(await screen.findByText('The browser did not allow the copy.')).toBeTruthy();
    } finally {
      Reflect.deleteProperty(navigator, 'clipboard');
      Reflect.deleteProperty(document, 'execCommand');
    }
  });

  it('offers only the files with a Phase, as Daily counts no other', async () => {
    server.use(
      http.get(`${API}/PAY-1100/daily`, () => HttpResponse.json(dailyView)),
      http.get(`${API}/PAY-1100/summary`, () => HttpResponse.json({ ...summary,
        files: [...summary.files, { id: 9, name: 'Unassigned.xlsx', phase: null, task: null, function: null }] })),
    );
    renderApp('/testing/daily?anken=PAY-1100');
    await openFilters();
    const file = within(await screen.findByRole('combobox', { name: 'File' }));
    expect(file.getByRole('option', { name: 'TC_Sample_02.xlsx' })).toBeTruthy();
    expect(file.queryByRole('option', { name: 'Unassigned.xlsx' })).toBeNull();
  });

  it('drops obsolete device and PIC and formats fractional plans in both views', async () => {
    server.use(http.get('*/api/v1/testing/PAY-1100/daily', () => HttpResponse.json({ ...dailyView,
      plan: [{ file_id: 7, date: '2026-10-05', cases: 10 / 3 }] })));
    const { router } = renderApp('/testing/daily?anken=PAY-1100&device=Gone&pic=Gone');
    await screen.findByText(/3.33 planned/);
    expect(router.state.location.search.device).toBeUndefined();
    expect(router.state.location.search.pic).toBeUndefined();
    expect(screen.getByRole('list', { name: /Executed per day/ }).querySelector('[title*="plan 3.33"]')).toBeTruthy();
  });

  it('lists each day by file, device and PIC, sorts and hides the plan for one PIC', async () => {
    server.use(
      http.get(`${API}/PAY-1100/daily`, () => HttpResponse.json(dailyView)),
      http.get(`${API}/PAY-1100/summary`, () => HttpResponse.json(summary)),
    );
    const { router } = renderApp('/testing/daily?anken=PAY-1100');
    const table = await screen.findByRole('region', { name: 'Daily results' });
    const dates = () => within(table).getAllByRole('row').filter((r) => r.classList.contains('tc-day')).map((r) => r.textContent ?? '');
    expect(dates().map((t) => t.match(/\d{4}\/\d\d\/\d\d/)?.[0])).toEqual(['2026/10/06', '2026/10/05']); // newest first
    const oct5 = within(table).getByRole('row', { name: /2026\/10\/05/ });
    expect(within(table).queryByRole('columnheader', { name: /Attain|Cumulative/ })).toBeNull();
    expect(within(oct5).queryByText('100%')).toBeNull();
    expect(within(table).queryByRole('columnheader', { name: /^(PICs|Plan|Executed)$/ })).toBeNull();
    expect(within(table).queryByRole('row', { name: /iPhone 15 Lan/ })).toBeNull();
    fireEvent.click(within(table).getByRole('button', { name: 'Expand all' }));
    const lan = within(table).getByRole('row', { name: /iPhone 15 Lan/ });
    expect(within(lan).getAllByText('3')).toHaveLength(2); // Total and OK
    expect(within(table).getByRole('row', { name: /iPad Air Huy/ })).toBeTruthy();
    expect(screen.getByRole('listitem', { name: /2026.10.05.*5 executed.*plan 5/ })).toBeTruthy();
    expect(table.textContent).not.toMatch(/ITA Execute|Not linked/);
    expect(within(table).getByRole('columnheader', { name: 'OK' }).style.color).toBe('');
    expect(screen.getByText(/9 executed · 15 planned/)).toBeTruthy();
    expect(within(within(table).getByRole('row', { name: /^Total/ })).getAllByText('9').length).toBeGreaterThan(0);

    fireEvent.click(within(table).getByRole('button', { name: 'Date' }));
    await waitFor(() => expect(dates()[0]).toContain('2026/10/05'));
    fireEvent.click(within(table).getByRole('button', { name: 'Collapse all' }));
    expect(within(table).queryByRole('row', { name: /iPhone 15 Lan/ })).toBeNull();
    fireEvent.click(within(table).getByRole('button', { name: 'Expand all' }));
    expect(within(table).getByRole('row', { name: /iPhone 15 Lan/ })).toBeTruthy();

    expect(screen.getByRole('list', { name: /Executed per day/ }).querySelectorAll('[data-plan]')).toHaveLength(3);
    await openFilters();
    fireEvent.change(screen.getByRole('combobox', { name: 'PIC' }), { target: { value: 'Huy' } });
    await waitFor(() => expect(router.state.location.search).toMatchObject({ pic: 'Huy' }));
    const again = screen.getByRole('region', { name: 'Daily results' });
    expect(within(again).getByRole('columnheader', { name: 'Date' }).getAttribute('aria-sort')).toBe('ascending');
    expect(again.querySelector('.tc-day')?.textContent).toContain('2026/10/05');
    expect(within(again).queryByRole('row', { name: /Lan/ })).toBeNull();
    expect(within(within(again).getByRole('row', { name: /^Total/ })).getAllByText('6').length).toBeGreaterThan(0); // Huy: 2 + 4
    expect(within(again).queryByText('100%')).toBeNull();
    expect(screen.getByRole('list', { name: /Executed per day/ }).querySelectorAll('[data-plan]')).toHaveLength(0);
    expect(screen.getByText(/Plan hidden for one PIC/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Device'), { target: { value: 'd:iPhone 15' } });
    await waitFor(() => expect(router.state.location.search.device).toBe('iPhone 15'));
    expect(screen.getByRole('columnheader', { name: 'Date' }).getAttribute('aria-sort')).toBe('ascending');
    expect(screen.getByRole('row', { name: /iPhone 15 Huy/ })).toBeTruthy();
  });
});

describe('Testing › Daily by phase', () => {
  it('leaves out the files of the other phases, plan and totals included', async () => {
    server.use(
      http.get(`${API}/PAY-1100/daily`, () => HttpResponse.json({ rows: [...dailyView.rows, day(8, 'iPhone 15', '2026-10-06', 'Lan', 5)],
        plan: [...dailyView.plan, { file_id: 8, date: '2026-10-06', cases: 9 }] })),
      http.get(`${API}/PAY-1100/summary`, () => HttpResponse.json(summary)),
    );
    renderApp('/testing/daily?anken=PAY-1100&phase=ITA');
    const table = await screen.findByRole('region', { name: 'Daily results' });
    expect(within(table).queryByRole('row', { name: /TC_Sample_04\.xlsx/ })).toBeNull();
    const total = within(table).getByRole('row', { name: /^Total/ });
    expect(within(total).getAllByText('9').length).toBeGreaterThan(0); // executed: 3 + 2 + 4
    expect(screen.getByText(/9 executed · 15 planned/)).toBeTruthy(); // 5 a day for file 7
  });
});

describe('Testing › Summary burndown', () => {
  it.each([true, false])('replaces the empty chart and legend with one action, missing plan %s', async (missing) => {
    server.use(http.get(API + '/PAY-1100/burndown', () => HttpResponse.json({
      linked: [], chart: { days: [], total: 0, without_plan: missing ? [8] : [] },
    })));
    renderApp('/testing?anken=PAY-1100');
    const card = within(await screen.findByRole('region', { name: 'Burndown chart' }));
    await card.findByText(missing ? /Plan the Create step/ : /Link a file/);
    if (missing) expect(card.getByText('TC_Sample_04.xlsx')).toBeTruthy();
    expect(card.queryByText('Burndown')).toBeNull();
    expect(card.queryByText('Actual')).toBeNull();
    expect(card.queryByRole('button')).toBeNull();
  });

  it('lists the linked files missing a Create plan link', async () => {
    server.use(http.get(`${API}/PAY-1100/summary`, () => HttpResponse.json(summary)));
    renderApp('/testing?anken=PAY-1100');
    const card = within(await screen.findByRole('region', { name: 'Burndown chart' }));
    const warning = await card.findByText(/No Create plan, not in the chart/);
    expect(warning.textContent).toContain('TC_Sample_04.xlsx');
  });

  it('does not display a previous phase chart while the selected phase loads', async () => {
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    server.use(http.get('*/api/v1/testing/PAY-1100/burndown', async ({ request }) => {
      if (new URL(request.url).searchParams.has('phase')) await gate;
      return HttpResponse.json(burndownView);
    }));
    renderApp('/testing?anken=PAY-1100');
    const chart = within(await screen.findByRole('region', { name: 'Burndown chart' }));
    await chart.findByRole('img');
    fireEvent.change(screen.getByLabelText('Phase'), { target: { value: 'ITA' } });
    await chart.findByText('Loading…');
    expect(chart.queryByRole('img')).toBeNull();
    finish();
    await chart.findByRole('img');
  });

  it('draws the burndown chart on Summary for the phase and file it shows, and has no Burndown tab', async () => {
    const asked: { file: string | null; phase: string | null }[] = [];
    server.use(
      http.get(`${API}/PAY-1100/burndown`, ({ request }) => {
        const q = new URL(request.url).searchParams;
        asked.push({ file: q.get('file'), phase: q.get('phase') });
        return HttpResponse.json(burndownView);
      }),
      http.get(`${API}/PAY-1100/summary`, () => HttpResponse.json(summary)),
    );
    const { router } = renderApp('/testing?anken=PAY-1100');
    const card = await screen.findByRole('region', { name: 'Burndown chart' });
    const chart = await within(card).findByRole('img', { name: /Burndown: .* cases/ });
    expect(chart.querySelector('[data-line="plan"]')).toBeTruthy();
    expect(asked.at(-1)).toEqual({ file: null, phase: null });
    expect(screen.getByRole('tab', { name: 'Summary' })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Burndown' })).toBeNull();
    expect(within(card).getByText('Burndown')).toBeTruthy();
    expect(within(card).getByText('Plan')).toBeTruthy();
    expect(within(card).getByText('Actual')).toBeTruthy();
    expect(within(card).queryByText(/Cases left to test/)).toBeNull();
    fireEvent.click(within(card).getByRole('button', { name: 'How the lines are counted' }));
    expect(within(card).getByText(/Cases left to test/)).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox', { name: 'Phase' }), { target: { value: 'ITA' } });
    await waitFor(() => expect(asked.at(-1)).toEqual({ file: null, phase: 'ITA' }));
    await router.navigate({ to: '/testing', search: { anken: 'PAY-1100', phase: 'ITA', file: 7 } });
    await waitFor(() => expect(asked.at(-1)).toEqual({ file: '7', phase: 'ITA' }));
  });
});

describe('Testing › Function matrix', () => {
  it('uses the Jira key to disambiguate matching Task names and functions', async () => {
    const option = { task: 'Payment flow revision', function: 'Payment method selection', phase: 'Implement_Coding',
      create_plan_estimate_h: 10, counts: { total: 20, worked: 8, issues: {} } };
    server.use(http.get('*/api/v1/testing/PAY-1100/functions', () => HttpResponse.json([
      { ...option, task_key: 'PAY-9999', file_id: 8 }, { ...option, task_key: 'PAY-1102', file_id: 7 },
    ])));
    renderApp('/anken/PAY-1100/matrix');
    expect((await screen.findByRole('link', { name: 'Test 8/20' })).getAttribute('href')).toContain('file=7');
  });

  it('shows the test chip of a linked function on the matrix', async () => {
    server.use(http.get(`${API}/PAY-1100/functions`, () => HttpResponse.json([
      { task: '[Implement_Coding] Payment flow revision', function: 'Payment method selection', phase: 'Implement_Coding', create_plan_estimate_h: 10, file_id: 7, counts: { total: 20, worked: 8, issues: { NG: 5, Pending: 3 } } },
      { task: '[Implement_Coding] Payment flow revision', function: 'Card details form', phase: 'Implement_Coding', create_plan_estimate_h: 10, file_id: null, counts: null },
    ])));
    const { router } = renderApp('/anken/PAY-1100/matrix');
    const chip = await screen.findByRole('link', { name: 'Test 8/20 · 5 NG · 3 Pending' });
    expect(chip.getAttribute('title')).toContain('a Cancel is not an issue');
    expect(screen.getAllByRole('link', { name: /^Test \d/ })).toHaveLength(1);
    fireEvent.click(chip);
    await waitFor(() => expect(router.state.location.pathname).toBe('/testing'));
    expect(router.state.location.search).toMatchObject({ file: 7, anken: 'PAY-1100' });
  });
});

describe('Testing › another anken', () => {
  // A test case file, its phase and its tester belong to the anken it was uploaded to: picking another anken drops them,
  // or that anken's Summary, Daily and Detail would be narrowed to a file of the first one.
  it.each([
    ['/testing', 'file=7&phase=ITA'],
    ['/testing/daily', 'file=7&phase=ITA&pic=Lan'],
    ['/testing/detail', 'file=7&phase=ITA&phased=true'],
  ])('%s drops the file, phase and tester of the anken left', async (path, query) => {
    const asked: string[] = [];
    server.use(
      http.get(`${API}/:epic/summary`, ({ params }) => { asked.push(`${params.epic}`); return HttpResponse.json(params.epic === 'PAY-1100' ? summary : { ...summary, files: [], rows: [], phases: [] }); }),
      http.get(`${API}/:epic/daily`, ({ params }) => HttpResponse.json(params.epic === 'PAY-1100' ? dailyView : { ...dailyView, rows: [], plan: [] })),
      http.get(`${API}/:epic/cases`, ({ params }) => HttpResponse.json(params.epic === 'PAY-1100' ? cases : [])),
      http.get(`${API}/:epic/burndown`, () => HttpResponse.json(burndownView)),
    );
    const { router } = renderApp(`${path}?anken=PAY-1100&${query}`);
    await waitFor(() => expect(asked).toContain('PAY-1100'));
    await pickAnken('PAY-1300');
    await waitFor(() => expect(asked).toContain('PAY-1300'));
    expect(router.state.location.search).toMatchObject({ anken: 'PAY-1300' });
    const search = router.state.location.search as Record<string, unknown>;
    expect([search.file, search.phase, search.phased, search.pic]).toEqual([undefined, undefined, undefined, undefined]);
  });
});

describe('Testing report groups', () => {
  const base = '*/api/v1/testing-groups';
  const longTitle = 'Payment flow revision for the new customer portal';
  function checkAnkenCell(cell: HTMLElement, title: string) {
    expect(cell.title).toBe(title);
    expect(cell.style.whiteSpace).toBe('nowrap');
  }
  const queries: string[] = [];
  beforeEach(() => {
    queries.length = 0;
    server.use(
      http.get(base, () => HttpResponse.json([{ ...release,
        members: release.members.map((m) => {
          if (m.key === 'PAY-1100') return { ...m, title: longTitle };
          return m.key === 'PAY-1300' ? { ...m, prefix: 'ShopUI' } : m;
        }),
      }])),
      http.get(base + '/settings-preview', ({ request }) => {
        const epics = new URL(request.url).searchParams.getAll('epics');
        return HttpResponse.json({ source: epics[0], changed: epics.slice(1), off: 0 });
      }),
      http.get(base + '/12/summary', () => HttpResponse.json(releaseSummary)),
      http.get(base + '/12/burndown', ({ request }) => {
        queries.push(request.url);
        return HttpResponse.json(burndownView);
      }),
      http.get(base + '/12/daily', () => HttpResponse.json({
        rows: [...dailyView.rows, day(8, 'Mobile', '2026-10-06', 'Lan', 3)], plan: dailyView.plan,
      })),
      http.get(base + '/12/cases', ({ request }) => {
        queries.push(request.url);
        return HttpResponse.json([{ ...cases[0], file_id: 8 }]);
      }),
    );
  });

  it.each(['/testing', '/testing/daily', '/testing/detail'])('keeps both group pickers for readers on %s', async (path) => {
    asReader();
    renderApp(path + '?group=12');
    await screen.findByLabelText('Filter by anken');
    expect(screen.getByLabelText('Report group')).toBeTruthy();
    const tabs = within(screen.getByRole('tablist', { name: 'Testing' }));
    expect(tabs.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Summary', 'Daily', 'Detail']);
  });

  it('opens from All my anken and compares all counted statuses while filtering one member', async () => {
    asReader();
    const { router } = renderApp('/testing');
    fireEvent.change(await screen.findByLabelText('Report group'), { target: { value: '12' } });
    const table = await screen.findByRole('table', { name: 'By anken' });
    const scope = within(screen.getByRole('region', { name: 'In scope' }));
    checkAnkenCell(scope.getByRole('cell', { name: 'ShopUI' }), 'PAY-1300 · ShopUI');
    checkAnkenCell(scope.getByRole('cell', { name: 'PAY-1100' }), `PAY-1100 · ${longTitle}`);
    expect(within(screen.getByLabelText('Filter by anken')).getByText(`PAY-1100 · ${longTitle}`)).toBeTruthy();
    expect(scope.getByRole('separator').parentElement).toBe(scope.getByRole('columnheader', { name: /File/ }));
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Anken', 'Total', ...summary.statuses.filter((s) => !s.excluded).map((s) => s.label), '% Executed',
    ]);
    expect(within(table).getByRole('row', { name: /Total 42 .*71%/ })).toBeTruthy();
    expect(within(table).getByRole('row', { name: /PAY-1420 0/ })).toBeTruthy();
    expect(await screen.findByText(/PAY-1300 · TC_Sample_02.xlsx/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Filter by anken'), { target: { value: 'PAY-1300' } });
    const total = await screen.findByRole('link', { name: 'Total: 12 cases in scope' });
    expect(screen.getByRole('row', { name: /PAY-1300 · ShopUI Selected 12/ })).toBeTruthy();
    expect(within(screen.getByRole('table', { name: 'By anken' })).getByText(`PAY-1100 · ${longTitle}`)).toBeTruthy();
    await waitFor(() => expect(queries.some((q) => q.includes('burndown?epic=PAY-1300'))).toBe(true));
    fireEvent.click(total);
    const detail = await screen.findByRole('table', { name: 'Cases' });
    checkAnkenCell(within(detail).getByRole('cell', { name: 'ShopUI' }), 'PAY-1300 · ShopUI');
    expect(screen.queryByText('Files with a Phase')).toBeNull();
    expect(router.state.location.search).toMatchObject({ group: 12, epic: 'PAY-1300' });
    expect(queries.some((q) => q.includes('/cases?') && q.includes('epic=PAY-1300'))).toBe(true);
  });

  it('keeps only report context across Testing tabs and uses the switcher for Tool', async () => {
    const context = { anken: 'PAY-1100', group: 12, epic: 'PAY-1300', phase: 'ITB' };
    const { router } = renderApp('/testing?anken=PAY-1100&group=12&epic=PAY-1300&phase=ITB&file=8');
    await screen.findByRole('table', { name: 'By anken' });
    for (const name of ['Daily', 'Detail', 'Tool', 'Config', 'Summary']) {
      fireEvent.click(screen.getByRole('tab', { name }));
      await screen.findByRole('tab', { name, selected: true });
      expect(router.state.location.search).toEqual(context);
      if (name === 'Tool') await ready();
    }
    expect(sourceReads).toBe(1);
    expect((await screen.findByLabelText('Phase') as HTMLSelectElement).value).toBe('ITB');
  });

  it.each(['tool', 'config'])('clears the report on %s even on switcher reselection', async (page) => {
    const { router } = renderApp('/testing/' + page + '?anken=PAY-1100&group=12&epic=PAY-1300&phase=ITB');
    await screen.findByRole('tab', { name: page === 'tool' ? 'Tool' : 'Config', selected: true });
    await pickAnken('PAY-1100');
    await waitFor(() => expect(router.state.location.search).toEqual({ anken: 'PAY-1100' }));
  });

  it('distinguishes pending and failed group lookups from an unavailable group', async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    server.use(http.get(base, async () => { await pending; return HttpResponse.error(); }));
    renderApp('/testing?group=12');
    const picker = await screen.findByLabelText('Report group') as HTMLSelectElement;
    try {
      expect(picker.selectedOptions[0].text).toBe('Loading…');
    } finally {
      finish();
    }
    await screen.findByRole('alert');
    expect(picker.selectedOptions[0].text).toBe('Report group');
    expect(screen.queryByText('Group unavailable')).toBeNull();
  });

  it('keeps a member workbook in its group without carrying a different member or phase', async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    server.use(http.get(base, async () => { await pending; return HttpResponse.json([release]); }),
      http.get(API + '/PAY-1100/files/7', () => HttpResponse.json(fileView)),
      http.get(base + '/12/cases', () => HttpResponse.json(cases)));
    const { router } = renderApp('/testing/tool?anken=PAY-1100&group=12&epic=PAY-1300&phase=ITB');
    fireEvent.click(await screen.findByRole('link', { name: fileView.file.name }));
    const sheets = within(await screen.findByRole('region', { name: 'By sheet' }));
    expect(router.state.location.search).toEqual({ anken: 'PAY-1100', file: 7, group: 12, epic: 'PAY-1300', phase: 'ITB' });
    expect(screen.getByRole('tab', { name: 'Daily' }).getAttribute('href')).toContain('phase=ITB');
    const login = sheets.getByRole('link', { name: '2 cases in Login' });
    try {
      expect(login.getAttribute('href')).toContain('file=7');
      expect(login.getAttribute('href')).not.toContain('group=');
    } finally {
      finish();
    }
    await waitFor(() => expect(login.getAttribute('href')).toContain('group=12'));
    fireEvent.click(login);
    await screen.findByRole('table', { name: 'Cases' });
    expect(router.state.location.search).toMatchObject({ anken: 'PAY-1100', file: 7, sheet: 'Login', group: 12 });
    expect(router.state.location.search.epic).toBeUndefined();
    expect(router.state.location.search.phase).toBeUndefined();
  });

  it.each([
    { member: true, phase: 'ITA', carries: true },
    { member: false, phase: 'ITA', carries: false },
    { member: true, phase: null, carries: false },
  ])('checks the owner and phase for File drills (member $member, phase $phase)', async ({ member, phase, carries }) => {
    const groups = [{ ...release, members: release.members.filter((m) => member || m.key !== 'PAY-1100') }];
    server.use(http.get(base, () => HttpResponse.json(groups)),
      http.get(API + '/PAY-1100/files/7', () => HttpResponse.json({ ...fileView, file: { ...fileView.file, phase } })),
      http.get(API + '/PAY-1100/cases', () => HttpResponse.json(cases)));
    const { router, queryClient } = renderApp('/testing/file?anken=PAY-1100&file=7&group=12&epic=PAY-1100&phase=ITA');
    queryClient.setQueryData(groupsQuery.queryKey, groups);
    const counts = within(await screen.findByRole('region', { name: 'Case count' }));
    fireEvent.click(counts.getByRole('link', { name: '4' }));
    await screen.findByRole('table', { name: 'Cases' });
    const search = router.state.location.search;
    expect(search).toMatchObject({ anken: 'PAY-1100', file: 7 });
    expect(search.group).toBe(carries ? 12 : undefined);
    expect(search.epic).toBe(carries ? 'PAY-1100' : undefined);
    expect(search.phase).toBe(phase ?? undefined);
  });

  it('keeps the workbook filters only when the same owner is picked again', async () => {
    server.use(http.get(API + '/PAY-1100/files/7', () => HttpResponse.json(fileView)));
    const { router } = renderApp('/testing/file?anken=PAY-1100&file=7&phase=ITA&group=12&epic=PAY-1300&status=NG&sheet=Login&by=device&missing=data&reach=in');
    await screen.findByRole('region', { name: 'By sheet' });
    await pickAnken('PAY-1100');
    await waitFor(() => expect(router.state.location.search).toEqual({
      anken: 'PAY-1100', file: 7, status: 'NG', sheet: 'Login', by: 'device', missing: 'data', reach: 'in',
    }));
    await pickAnken('PAY-1300');
    await waitFor(() => expect(router.state.location.search).toEqual({ anken: 'PAY-1300' }));
  });

  it('keeps the owner file on navigation and restores the exact group on Back and exits on reselection', async () => {
    server.use(http.get(API + '/PAY-1300/files/8', () => HttpResponse.json({ ...fileView, file: releaseSummary.files[1] })));
    const { router } = renderApp('/testing?anken=PAY-1100&group=12&epic=PAY-1300&file=8&phase=ITB');
    fireEvent.click(await screen.findByRole('link', { name: 'TC_Sample_02.xlsx' }));
    const back = await screen.findByRole('button', { name: 'Back' });
    expect(router.state.location.search).toEqual({ anken: 'PAY-1300', file: 8, phase: 'ITB', group: 12, epic: 'PAY-1300' });
    fireEvent.click(back);
    await screen.findByRole('table', { name: 'By anken' });
    expect(router.state.location.search).toMatchObject({ group: 12, epic: 'PAY-1300', file: 8, phase: 'ITB' });
    await pickAnken('PAY-1100');
    await waitFor(() => expect(router.state.location.search).toEqual({ anken: 'PAY-1100' }));
  });

  it('distinguishes Daily files and clears dependent filters when changing anken', async () => {
    const { router } = renderApp('/testing/daily?group=12&file=7&pic=Lan');
    await openFilters();
    const file = await screen.findByLabelText('File');
    expect(within(file).getByText('PAY-1100 · TC_Sample_02.xlsx')).toBeTruthy();
    expect(within(file).getByText('PAY-1300 · TC_Sample_02.xlsx')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Filter by anken'), { target: { value: 'PAY-1300' } });
    await waitFor(() => expect(router.state.location.search).toEqual({ group: 12, epic: 'PAY-1300' }));
    checkAnkenCell(await screen.findByRole('cell', { name: 'ShopUI' }), 'PAY-1300 · ShopUI');
    expect(screen.queryByRole('cell', { name: 'PAY-1100' })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Detail' }));
    await screen.findByRole('table', { name: 'Cases' });
    expect(router.state.location.search).toEqual({ group: 12, epic: 'PAY-1300' });
    fireEvent.click(screen.getByRole('tab', { name: 'Config' }));
    await waitFor(() => expect(router.state.location.search).toEqual({ group: 12, epic: 'PAY-1300' }));
  });

  it('invalidates cached group reports on upload while retaining the new Tool view', async () => {
    const { queryClient } = renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    const key = ['testing', 'groups', 12, 'summary'];
    queryClient.setQueryData(key, releaseSummary);
    fireEvent.click(button('Upload all'));
    await waitFor(() => expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true));
    expect(queryClient.getQueryState(['testing', 'PAY-1100', 'source'])?.isInvalidated).toBe(false);
  });

  it('keeps empty groups available only for administration', async () => {
    server.use(http.get(base, () => HttpResponse.json([{ ...release, members: [] }])));
    const { router } = renderApp('/testing?group=12');
    await screen.findByText(/report group or anken is unavailable/);
    expect(screen.getByRole('option', { name: 'Group unavailable' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: 'Release A' })).toBeNull();
    await router.navigate({ to: '/settings/$tab', params: { tab: 'jira' } });
    await screen.findByText('No tracked anken');
    expect(button('Edit Release A').disabled).toBe(false);
    expect(button('Delete Release A').disabled).toBe(false);
  });

  it('drops an unfinished group edit on Cancel', async () => {
    renderApp('/settings/jira');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Release A' }));
    expect(document.activeElement).toBe(screen.getByLabelText('Group name'));
    fireEvent.change(screen.getByLabelText('Group name'), { target: { value: 'Draft name' } });
    fireEvent.click(button('Remove PAY-1420 from group'));
    fireEvent.click(button('Cancel'));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Release A' }));
    expect(screen.getByLabelText('Group name')).toHaveProperty('value', 'Release A');
    expect(button('Remove PAY-1420 from group')).toBeTruthy();
    expect(sent).toHaveLength(0);
  });

  it('focuses Cancel and dismisses the delete dialog with Escape without deleting', async () => {
    renderApp('/settings/jira');
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Release A' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete report group' });
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sent).toHaveLength(0);
  });

  it('invalidates the Daily group picker and combined reports when saving a report group', async () => {
    server.use(http.put(base + '/12', () => HttpResponse.json({ id: 12 })));
    const { queryClient } = renderApp('/settings/jira');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Release A' }));
    const keys = [['daily', 'groups'], ['daily', 'group', 12]];
    for (const key of keys) queryClient.setQueryData(key, {});
    fireEvent.change(screen.getByLabelText('Group name'), { target: { value: 'Release B' } });
    await waitFor(() => expect(button('Save group').disabled).toBe(false));
    fireEvent.click(button('Save group'));
    await waitFor(() => {
      for (const key of keys) expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);
    });
  });

  it('includes the group id and shows changes affecting only turned-off anken', async () => {
    server.use(http.get(base + '/settings-preview', ({ request }) => {
      const query = new URL(request.url).searchParams;
      return HttpResponse.json({ source: query.get('epics'), changed: [], off: query.get('id') === '12' ? 2 : 0 });
    }));
    renderApp('/settings/jira');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Release A' }));
    await screen.findByText('Saving applies the Testing settings of PAY-1100 to 2 turned-off anken.');
  });

  it('omits anken in other groups and blocks saving a pending or failed preview', async () => {
    let fail!: () => void;
    const preview = new Promise<Response>((resolve) => {
      fail = () => resolve(HttpResponse.json({ detail: 'Preview unavailable' }, { status: 409 }));
    });
    server.use(http.get(base + '/settings-preview', () => preview));
    renderApp('/settings/jira');
    fireEvent.click(await screen.findByRole('button', { name: 'New group' }));
    expect(screen.queryByRole('option', { name: /PAY-1100/ })).toBeNull();
    fireEvent.click(button('Cancel'));
    fireEvent.click(button('Edit Release A'));
    expect(button('Save group').disabled).toBe(true);
    fail();
    await screen.findByText('Preview unavailable');
    expect(button('Save group').disabled).toBe(true);
  });

  it('saves ordered members and confirms deletion', async () => {
    server.use(
      http.get(base, () => HttpResponse.json(sent.length ? [release] : [])),
      http.post(base, async ({ request }) => { await log(request); return HttpResponse.json({ id: 13 }, { status: 201 }); }),
      http.put(base + '/12', async ({ request }) => { await log(request); return HttpResponse.json({ id: 12 }); }),
      http.delete(base + '/12', async ({ request }) => { await log(request); return new HttpResponse(null, { status: 204 }); }),
    );
    renderApp('/settings/jira');
    fireEvent.click(await screen.findByRole('button', { name: 'New group' }));
    fireEvent.change(screen.getByLabelText('Group name'), { target: { value: ' B ' } });
    for (const key of ['PAY-1100', 'PAY-1300']) {
      await screen.findByRole('option', { name: new RegExp(key) });
      fireEvent.change(screen.getByLabelText('Add anken'), { target: { value: key } });
    }
    await screen.findByText('Saving applies the Testing settings of PAY-1100 to PAY-1300.');
    fireEvent.click(button('Move PAY-1300 up'));
    await screen.findByText('Saving applies the Testing settings of PAY-1300 to PAY-1100.');
    await waitFor(() => expect(button('Save group').disabled).toBe(false));
    fireEvent.click(button('Save group'));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Release A' }));
    expect(sent[0].body).toEqual({ name: 'B', epics: ['PAY-1300', 'PAY-1100'] });
    fireEvent.change(screen.getByLabelText('Group name'), { target: { value: 'Release C' } });
    fireEvent.click(button('Remove PAY-1420 from group'));
    await waitFor(() => expect(button('Save group').disabled).toBe(false));
    fireEvent.click(button('Save group'));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Release A' }));
    expect(sent[1].body).toEqual({ name: 'Release C', epics: ['PAY-1100', 'PAY-1300'] });
    expect(sent).toHaveLength(2);
    fireEvent.click(button('Confirm delete'));
    await waitFor(() => expect(sent[2]?.call).toBe('DELETE -groups/12'));
  });
});

describe('Testing review', () => {
  const primary = { ...source.files[1], name: 'first/ガ.xlsx', same_name: ['second/ガ.xlsx'], counted_file: 'first/ガ.xlsx', changed: 0 };
  const duplicate = { ...source.files[0], name: 'second/ガ.xlsx', same_name: [primary.name], counted_file: primary.name, state: 'duplicate' };
  const copies = (files: unknown[] = [primary, duplicate]) =>
    server.use(http.get(API + '/PAY-1100/source', () => HttpResponse.json({ ...source, files })));

  it.each([{ state: 'error', error: 'Cannot read file' }, { state: 'new', has_tool_data: false }])(
    'protects a selected unusable primary ($state) without blocking a deliberate sibling upload', async (problem) => {
      copies([{ ...primary, ...problem }, duplicate, source.files[0]]);
      renderApp('/testing/tool?anken=PAY-1100');
      await ready();
      fireEvent.click(screen.getByLabelText('Select ' + primary.name));
      fireEvent.click(screen.getByLabelText('Select ' + duplicate.name));
      expect(button('Upload · 0').disabled).toBe(true);
      fireEvent.click(screen.getByLabelText('Select TC_Sample_01.xlsx'));
      fireEvent.click(button('Upload · 1'));
      await waitFor(() => expect(sent.at(-1)?.body).toEqual({ files: ['TC_Sample_01.xlsx'] }));
      expect(await screen.findByText('No results uploaded')).toBeTruthy();
    });

  it('uploads a sibling selected alone even when its primary is unreadable', async () => {
    copies([{ ...primary, state: 'error', error: 'Cannot read file' }, duplicate]);
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    fireEvent.click(screen.getByLabelText('Select ' + duplicate.name));
    fireEvent.click(button('Upload · 1'));
    await waitFor(() => expect(sent.at(-1)?.body).toEqual({ files: [duplicate.name] }));
    const toast = await screen.findByText('No results uploaded');
    expect(toast.closest('[role="status"]')?.querySelector('.lucide-circle-alert')).toBeTruthy();
    expect(toast.style.overflowWrap).toBe('anywhere');
  });

  it('places siblings directly below the counted file and keeps its phase when search hides it', async () => {
    copies([duplicate, primary, source.files[3]]);
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    const primaryRow = screen.getByLabelText('Select ' + primary.name).closest('tr');
    expect(primaryRow?.nextElementSibling).toBe(screen.getByLabelText('Select ' + duplicate.name).closest('tr'));
    expect(screen.getByText('Not counted').dataset.tone).toBe('muted');
    const input = screen.getByLabelText('Search files');
    fireEvent.change(input, { target: { value: 'second' } });
    await waitFor(() => expect(screen.queryByLabelText('Select ' + primary.name)).toBeNull());
    expect(screen.getByText('ITA')).toBeTruthy();
    expect(screen.queryByText('No phase')).toBeNull();
    const clear = button('Clear file search');
    clear.focus();
    fireEvent.click(clear);
    await waitFor(() => expect(document.activeElement).toBe(input));
  });

  it('exposes every other path on the same-name warning', async () => {
    const paths = ['A', 'B', 'C', 'D', 'E'].map((folder) => folder + '/ガ.xlsx');
    copies([{ ...primary, same_name: paths }]);
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    const warning = screen.getByText('Same file name');
    const description = document.getElementById(warning.getAttribute('aria-describedby') ?? '');
    expect(description?.className).toBe('sr-only');
    expect(description?.textContent).toBe(warning.title);
    for (const path of paths) expect(warning.title).toContain(path);
    expect(screen.queryByText(/^Also in /)).toBeNull();
  });

  it('disables removal in the missing tab during a run', async () => {
    current = { run_id: 'busy', kind: 'load', running: true, completed: 0, failed: 0, total: 1, error: null,
      files: [progress('A.xlsx', 'working')] };
    renderApp('/testing/tool?anken=PAY-1100&view=missing');
    await screen.findByRole('progressbar');
    expect(button('Actions for Old.xlsx').disabled).toBe(true);
  });

  it('warns on both copies, counts one selected upload and offers manual promotion', async () => {
    copies();
    server.use(http.post(API + '/PAY-1100/upload', async ({ request }) => {
      await log(request);
      return HttpResponse.json({ ...source, files: [primary, duplicate] });
    }));
    renderApp('/testing/tool?anken=PAY-1100&attention=true');
    await ready();
    expect(screen.getAllByText('Same file name')).toHaveLength(2);
    expect(within(screen.getByRole('link', { name: primary.name }).closest('tr') as HTMLElement).getByText('Same file name').title).toContain('Counted: ' + primary.name);
    const using = screen.getByText('Using first/ガ.xlsx');
    expect(using.parentElement).toBe(screen.getByText(duplicate.name).parentElement);
    expect(within(using.parentElement as HTMLElement).getByText('Same file name')).toBeTruthy();
    expect(screen.getByText('TOOL_DATA changed')).toBeTruthy();
    expect(screen.queryByText('Changed 0')).toBeFalsy();
    fireEvent.click(screen.getByLabelText('Select every file shown'));
    fireEvent.click(button('Upload · 1'));
    expect(await screen.findByText('Uploaded 1 file')).toBeTruthy();
    expect(sent.at(-1)?.body).toEqual({ files: [primary.name, duplicate.name] });
    fireEvent.click(button('Upload this copy'));
    await waitFor(() => expect(sent.at(-1)?.body).toEqual({ files: [duplicate.name] }));
  });

  it('keeps a broken primary checkable without replacing it in Upload all', async () => {
    copies([{ ...primary, state: 'error', error: 'TOOL_DATA has no blocks. Run Check TOOL_DATA, then Update.' }, duplicate]);
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    expect(screen.getByText(/has no blocks/)).toBeTruthy();
    expect(button('Check TOOL_DATA (all 2)').disabled).toBe(false);
    expect(button('Upload all').disabled).toBe(true);
    expect(button('Upload this copy').disabled).toBe(false);
  });

  it('searches the open tab by path and link, replaces history, and selects only visible rows', async () => {
    copies([primary, duplicate, source.files[0], source.files[4]]);
    const { router } = renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    const field = screen.getByLabelText('Search files');
    field.focus();
    const length = router.history.length;
    for (const q of ['ita', 'baro-14', 'execute', 'LOGIN', 'first/カ\u3099']) {
      fireEvent.change(field, { target: { value: q } });
      await waitFor(() => expect(router.state.location.search.q).toBe(q));
      expect(screen.getByLabelText('Select ' + primary.name)).toBeTruthy();
      expect(screen.queryByLabelText('Select ' + duplicate.name)).toBeNull();
    }
    expect(document.activeElement).toBe(field);
    expect(router.history.length).toBe(length);
    fireEvent.click(screen.getByLabelText('Select every file shown'));
    expect(screen.getByText('1 selected')).toBeTruthy();
    fireEvent.click(button('Clear file search'));
    const header = screen.getByLabelText('Select every file shown') as HTMLInputElement;
    await waitFor(() => expect(header.indeterminate).toBe(true));
    fireEvent.change(field, { target: { value: 'second' } });
    await screen.findByText(/1 hidden/);
    fireEvent.click(header);
    expect(screen.getByText('2 selected · 1 hidden')).toBeTruthy();
    fireEvent.click(header);
    expect(screen.getByText('1 selected · 1 hidden')).toBeTruthy();
    fireEvent.change(field, { target: { value: 'sample' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Needs attention · 2' }));
    expect(await screen.findByText(/No files match/)).toBeTruthy();
    const next = router.buildLocation({ to: '/testing/tool', search: { anken: 'PAY-1213', q: 'sample' } });
    expect(next.searchStr).not.toContain('q=');
    fireEvent.click(button('Not in folder 1'));
    fireEvent.change(field, { target: { value: 'old' } });
    expect(await screen.findByText('Old.xlsx')).toBeTruthy();
  });

  it('refreshes Tool when a missing file is present again', async () => {
    server.use(http.delete(API + '/PAY-1100/files/9', () => HttpResponse.json({ code: 'invalid', detail: 'Still present' }, { status: 422 })));
    renderApp('/testing/tool?anken=PAY-1100&view=missing');
    await ready();
    fireEvent.click(button('Actions for Old.xlsx'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));
    fireEvent.click(button('Remove'));
    await waitFor(() => expect(sourceReads).toBeGreaterThan(1));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('limits auto-detect and clear error examples', async () => {
    const results = Array.from({ length: 6 }, (_, i) => ({ file: i + '.xlsx', outcome: 'none', error: 'failure ' + i }));
    server.use(http.post(API + '/PAY-1100/auto-link', () => HttpResponse.json({ source, results })),
      http.post(API + '/PAY-1100/clear', async ({ request }) => HttpResponse.json((await request.json() as { apply: boolean }).apply
        ? results : results.map((r) => ({ file: r.file, token: r.file, blocks: [], rows: 1 })))));
    renderApp('/testing/tool?anken=PAY-1100');
    await ready();
    fireEvent.click(button('Auto-detect functions'));
    expect(await screen.findByText(/2.xlsx: no function matches · and 3 more/)).toBeTruthy();
    openClear();
    fireEvent.click(button('Preview'));
    fireEvent.click(await screen.findByRole('button', { name: 'Apply' }));
    expect(await screen.findByText(/failure 2 · and 3 more/)).toBeTruthy();
  });

  const files = [
    { ...summary.files[0], name: 'ITA/First.xlsx', uploaded_at: '2026-10-07T10:00:00+07:00', uploaded_by: 'Lan' },
    { ...summary.files[1], name: 'ITB/Next.xlsx', uploaded_at: '2026-10-07T04:00:00Z', uploaded_by: 'Huy' },
  ];
  const report = { ...summary, files, needs_reason: ['NG', 'Pending'] };
  const reportRows = [...fileView.cases, { ...cases[0], row: 88, case_no: 'R1', ticket_id: '', note: '', missing_data: true }];
  function reports() {
    server.use(http.get(API + '/PAY-1100/summary', () => HttpResponse.json(report)),
      http.get(API + '/PAY-1100/daily', () => HttpResponse.json(dailyView)),
      http.get(API + '/PAY-1100/cases', ({ request }) => {
        const picked = new URL(request.url).searchParams.getAll('status');
        return HttpResponse.json(reportRows.filter((r) => !picked.length || picked.includes(r.status)));
      }),
      http.get(API + '/PAY-1100/files/7', () => HttpResponse.json({ ...fileView, file: files[0] })));
  }

  it('defaults Out scope to every status and group and respects explicit empty scope', async () => {
    reports();
    const { router } = renderApp('/testing/detail?anken=PAY-1100&reach=out');
    await screen.findByText('L2');
    expect(screen.getByText('L3')).toBeTruthy();
    await openFilters();
    expect(button('JP (not counted)').getAttribute('aria-pressed')).toBe('true');
    await router.navigate({ to: '/testing/detail', search: { anken: 'PAY-1100', scope: [], reach: 'out', status: [] } });
    await screen.findByText('0 cases');
    expect(button('JP (not counted)').getAttribute('aria-pressed')).toBe('false');
  });

  it.each(['detail', 'file'])('marks the missing fields in %s, including future dates and derived Cancel', async (page) => {
    const rows = [
      { ...cases[0], case_no: 'Future', test_date: '2026-10-08', pic: ' ', missing_data: true },
      { ...cases[0], row: 4, case_no: 'Blank', test_date: null, missing_data: true },
      { ...cases[0], row: 5, case_no: 'Cancel', status: 'OOS', test_date: null, pic: '', in_scope: false,
        ticket_id: '', note: '', missing_data: true },
    ];
    server.use(http.get(API + '/PAY-1100/cases', () => HttpResponse.json(rows)),
      http.get(API + '/PAY-1100/files/7', () => HttpResponse.json({ ...fileView, cases: rows })));
    renderApp('/testing/' + page + '?anken=PAY-1100&file=7&missing=data');
    const table = within(await screen.findByRole('table', { name: 'Cases' }));
    const future = within(await table.findByRole('row', { name: /Future/ }));
    expect(future.getByRole('img', { name: 'Test date is in the future' })).toBeTruthy();
    expect(future.getByRole('img', { name: 'Missing PIC' })).toBeTruthy();
    expect(table.getAllByRole('img', { name: 'Missing test date' })).toHaveLength(1);
    const cancel = within(table.getByRole('row', { name: /Cancel/ }));
    expect(cancel.getByRole('img', { name: 'Missing Ticket ID or Note' })).toBeTruthy();
    expect(cancel.queryByRole('img', { name: 'Missing PIC' })).toBeNull();
  });

  it('shows open work marks and filters missing data across groups and statuses', async () => {
    reports();
    const { router } = renderApp('/testing/detail?anken=PAY-1100');
    await screen.findByText('R1');
    expect(screen.getByText('Missing reason')).toBeTruthy();
    fireEvent.click(button('Missing reason · 1'));
    await screen.findByText('1 case');
    expect(router.state.location.search.missing).toBe('reason');
    fireEvent.click(button(/^Missing data/));
    await screen.findByText('E3');
    expect(screen.getByText('L3')).toBeTruthy();
    expect(screen.getByText('L2')).toBeTruthy();
    expect(button('Missing data · 4').getAttribute('aria-pressed')).toBe('true');
    await openFilters();
    expect(screen.getByRole('option', { name: 'First.xlsx' }).title).toBe('');
    expect(within(screen.getByRole('table', { name: 'Cases' })).getAllByText('First.xlsx')[0].title).toBe(files[0].name);
    expect(button(/^Latest upload/)).toBeTruthy();
    fireEvent.focus(button(/^Latest upload/));
    expect(screen.getByRole('tooltip').textContent).not.toContain('Oldest');
    fireEvent.click(button('OK'));
    await screen.findByText('1 case');
    expect(screen.getByText('E3')).toBeTruthy();
  });

  it('honours explicit scope and status on group missing links', async () => {
    server.use(http.get('*/api/v1/testing-groups', () => HttpResponse.json([release])),
      http.get('*/api/v1/testing-groups/12/summary', () => HttpResponse.json(report)),
      http.get('*/api/v1/testing-groups/12/cases', () => HttpResponse.json(reportRows.filter((r) => r.status === 'NG'))));
    const { router } = renderApp('/testing/detail?group=12&missing=data');
    await router.navigate({ to: '/testing/detail', search: { group: 12, missing: 'data', status: ['NG'], scope: ['FPT'] } });
    await screen.findByText('R1');
    expect(screen.getByText('1 case')).toBeTruthy();
    expect(screen.queryByText('L3')).toBeNull();
  });

  it.each(['daily', 'detail'])('recovers a retired file on %s', async (tab) => {
    reports();
    const { router } = renderApp('/testing/' + tab + '?anken=PAY-1100&file=999');
    const recovery = await screen.findByRole('region', { name: 'File unavailable' });
    fireEvent.click(within(recovery).getByRole('button', { name: 'Show every file' }));
    await waitFor(() => expect(router.state.location.search.file).toBeUndefined());
    await openFilters();
    const picker = await screen.findByLabelText('File');
    fireEvent.change(picker, { target: { value: '7' } });
    await waitFor(() => expect(picker.title).toBe(files[0].name));
  });

  it('shows upload instants, base names and the oldest contributing file', async () => {
    reports();
    const { router } = renderApp('/testing?anken=PAY-1100');
    const latest = await screen.findByRole('button', { name: /^Latest upload/ });
    fireEvent.focus(latest);
    expect(latest.querySelector('time')?.dateTime).toBe(files[1].uploaded_at);
    const tip = screen.getByRole('tooltip');
    expect(tip.textContent).toMatch(/Latest.*PAY-1100.*Next.xlsx.*Oldest.*PAY-1100.*First.xlsx/);
    expect(Array.from(tip.querySelectorAll('time'), (t) => t.dateTime)).toEqual([files[1].uploaded_at, files[0].uploaded_at]);
    expect(screen.getAllByRole('link', { name: 'First.xlsx' })[0].title).toBe(files[0].name);
    const card = await screen.findByRole('region', { name: 'Burndown chart' });
    expect((await within(card).findByText('Next.xlsx')).title).toBe(files[1].name);
    await router.navigate({ to: '/testing', search: { anken: 'PAY-1100', phase: 'ITA' } });
    fireEvent.focus(button(/^Latest upload/));
    expect(screen.getByRole('tooltip').textContent).not.toContain('Oldest');
    await router.navigate({ to: '/testing/file', search: { anken: 'PAY-1100', file: 7 } });
    expect((await screen.findByRole('heading', { name: 'First.xlsx' })).title).toBe(files[0].name);
    expect(screen.getByText(/by Lan/).textContent).toMatch(/Uploaded .* by Lan/);
  });

  it('keeps Daily plan-only days in the chart alone and only dates the contributing upload', async () => {
    reports();
    renderApp('/testing/daily?anken=PAY-1100');
    await openFilters();
    expect((await screen.findByRole('option', { name: 'First.xlsx' })).title).toBe('');
    expect(button(/^Latest upload/).querySelector('time')?.dateTime).toBe(files[0].uploaded_at);
    fireEvent.focus(button(/^Latest upload/));
    expect(screen.getByRole('tooltip').textContent).not.toContain('Oldest');
    expect(screen.getByRole('listitem', { name: /2026.10.07.*0 executed.*plan 5/ })).toBeTruthy();
    expect(screen.queryByRole('row', { name: /2026.10.07/ })).toBeNull();
  });

  it.each([[12, '2 cases behind plan'], [8, '2 cases ahead of plan'], [10, 'on plan']] as const)('shows today at %i remaining', async (actual, label) => {
    const days = burndownView.chart.days.map((d) => d.date === '2026-10-07' ? { ...d, plan_remaining: 10.2, actual_remaining: actual } : d);
    server.use(http.get(API + '/PAY-1100/burndown', () => HttpResponse.json({ ...burndownView, chart: { ...burndownView.chart, days } })));
    renderApp('/testing?anken=PAY-1100');
    await screen.findByText(label === 'on plan' ? 'On plan' : label);
    fireEvent.click(button('How the lines are counted'));
    expect(screen.getByText('Plan 10 left · Actual ' + actual + ' left')).toBeTruthy();
  });
  it.each(['first', 'last', 'absent', 'empty'])('keeps today inside the chart or hides the line for %s', async (position) => {
    const days = burndownView.chart.days.filter((d) => position === 'first' ? d.date >= '2026-10-07'
      : position === 'last' ? d.date <= '2026-10-07' : position === 'absent' && d.date > '2026-10-07');
    server.use(http.get(API + '/PAY-1100/burndown', () => HttpResponse.json({ ...burndownView, chart: { ...burndownView.chart, days } })));
    renderApp('/testing?anken=PAY-1100');
    if (!days.length) await screen.findByText(/Plan the Create step/);
    else {
      const chart = await screen.findByRole('img', { name: /Burndown:/ });
      if (position !== 'absent') {
        expect(within(chart).getByText('Today').style[position === 'first' ? 'left' : 'right']).toBe('4px');
        return;
      }
    }
    expect(screen.queryByText(/behind plan|ahead of plan|On plan/)).toBeNull();
    expect(screen.queryByText(/Plan .* left/)).toBeNull();
  });
});
