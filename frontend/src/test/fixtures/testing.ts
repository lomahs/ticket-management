/** Testing API responses for PAY-1100, shaped as the backend returns them. */
import resultStatus from '../../../../backend/src/main/resources/testing/result_status.json';
import scopeGroups from '../../../../backend/src/main/resources/testing/scope_groups.json';
import deviceGroups from '../../../../backend/src/main/resources/testing/device_groups.json';
import sheetLabels from '../../../../backend/src/main/resources/testing/sheet_labels.json';

const TASK = '[BookUI][LocalTask] ITA Execute';

export const testingConfig = {
  result_status: JSON.stringify(resultStatus),
  scope_groups: JSON.stringify(scopeGroups),
  device_groups: JSON.stringify(deviceGroups),
  sheet_labels: JSON.stringify(sheetLabels),
};

const file = (over: Record<string, unknown>) => ({
  same_name: [], counted_file: null, id: null, name: '', state: 'new', has_tool_data: true, blocks: 1, cases: 0, changed: 0, error: null,
  task_key: null, task: null, function: null, uploaded_at: null, uploaded_by: null, phase: null, suggestion: null, ...over,
});

export const source = {
  phases: ['ITA', 'ITB'],
  manage_scope: true,
  path: '/data/PAY-1100',
  loaded_at: '2026-10-07T09:00:00Z',
  files: [
    file({ name: 'TC_Sample_01.xlsx', blocks: 2, cases: 40 }),
    file({ id: 7, name: 'TC_Sample_02.xlsx', state: 'changed', cases: 20, changed: 3, task_key: 'BARO-14', task: 'ITA Execute', function: 'Login', uploaded_at: '2026-10-06T10:00:00Z', uploaded_by: 'Minh', phase: 'ITA' }),
    file({ name: 'TC_Sample_03.xlsx', has_tool_data: false, blocks: 0 }),
    file({ id: 8, name: 'TC_Sample_04.xlsx', state: 'same', cases: 12, uploaded_at: '2026-10-06T10:00:00Z', uploaded_by: 'Minh', task_key: 'BARO-14', task: 'ITA Execute', phase: 'ITA' }),
    file({ id: 9, name: 'Old.xlsx', state: 'missing', cases: 5, uploaded_at: '2026-10-01T10:00:00Z', uploaded_by: 'Minh' }),
  ],
};

/** The tracked Tasks of the anken and their Create functions. */
export const tasks = [
  { key: 'BARO-14', name: 'ITA Execute', summary: TASK, phase: 'ITA', functions: [{ function: 'Checkout', file_id: null }, { function: 'Login', file_id: 7 }] },
  { key: 'BARO-19', name: 'ITB Execute', summary: '[BookUI][LocalTask] ITB Execute', phase: 'ITB', functions: [{ function: 'Checkout', file_id: null }] },
];

export const functions = [
  { task: TASK, function: 'Login', phase: 'ITA', create_plan_estimate_h: 24, file_id: 7, counts: { total: 20, worked: 8, issues: { NG: 1 } } },
  { task: TASK, function: 'Checkout', phase: 'ITA', create_plan_estimate_h: 16, file_id: null, counts: null },
];

type Flags = { executed?: boolean; remaining?: boolean; issue?: boolean; review?: boolean; excluded?: boolean; empty?: boolean; fallback?: boolean };
type StatusJson = Flags & { key: string; label: string; match?: string[]; tone: string; derive?: { from: string; when: string } };
type GroupJson = { key: string; label: string; match?: string[]; excluded?: boolean };

/** The Summary's statuses and scope groups, as the backend sends the default config. */
export const statuses = (resultStatus.statuses as StatusJson[]).map((s) => ({
  key: s.key, label: s.label, match: s.match ?? [], tone: s.tone, derive: s.derive ?? null, executed: !!s.executed, remaining: !!s.remaining,
  issue: !!s.issue, review: !!s.review, excluded: !!s.excluded, empty: !!s.empty, fallback: !!s.fallback,
}));
export const scopes = [
  ...(scopeGroups.groups as GroupJson[]).map((g) => ({ key: g.key, label: g.label, match: g.match ?? [], excluded: !!g.excluded, fallback: false })),
  { key: scopeGroups.fallback.key, label: scopeGroups.fallback.label, match: [], excluded: true, fallback: true },
];

const zero = Object.fromEntries(statuses.map((s) => [s.key, 0]));
const counts = (c: Record<string, number>) => ({ ...zero, ...c });
/** Test items `from`..`to - 1` of a file. */
const items = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);
export const summary = {
  manage_scope: true, show_total_item: true,
  statuses, scopes, needs_reason: resultStatus.needs_reason,
  files: [{ id: 7, uploaded_at: '2026-10-06T10:00:00Z', uploaded_by: 'Minh', epic: 'PAY-1100', name: 'TC_Sample_02.xlsx', task: TASK, function: 'Login', phase: 'ITA' }, { id: 8, uploaded_at: '2026-10-06T10:00:00Z', uploaded_by: 'Minh', epic: 'PAY-1100', name: 'TC_Sample_04.xlsx', task: null, function: null, phase: 'ITB' }],
  phases: ['ITA', 'ITB'],
  rows: [
    { scope_group: 'FPT', file_id: 7, device: 'iPhone 15', family: 'iPhone', counts: counts({ OK: 10, NG: 2, 'NG-OK': 1, Pending: 1, NYS: 6 }), total: 20, items: items(0, 20) },
    { scope_group: 'FPT', file_id: 7, device: 'iPad Air', family: 'iPad', counts: counts({ OK: 5, NYS: 5 }), total: 10, items: items(0, 10) },
    { scope_group: 'FPT', file_id: 8, device: 'iPhone 15', family: 'iPhone', counts: counts({ OK: 12 }), total: 12, items: items(0, 12) },
    { scope_group: 'JP', file_id: 7, device: 'iPhone 15', family: 'iPhone', counts: counts({ OK: 3 }), total: 3, items: items(20, 23) },
  ],
};

const kase = (over: Record<string, unknown>) => ({
  file_id: 7, sheet: 'Login', device: 'iPhone 15', family: 'iPhone', row: 3, case_no: '1', scope: 'FPT', scope_group: 'FPT',
  status: 'NG', result: 'NG', test_date: '2026-10-05', pic: 'Lan', ticket_id: '', note: '', in_scope: true, missing_data: false, ...over,
});
export const cases = [
  kase({ case_no: '4', ticket_id: 'PAY-1213', note: 'Button does nothing' }),
  kase({ case_no: '5', row: 7, status: 'Pending', result: '保留', ticket_id: 'see #12' }),
  kase({ case_no: '9', row: 11, scope: 'JP', scope_group: 'JP', in_scope: false, missing_data: true }),
  kase({ case_no: '12', row: 15, ticket_id: 'BUG-77' }),
];

export const day = (file_id: number, device: string, date: string, pic: string, executed: number) => ({ file_id, device, date, pic, executed, counts: { OK: executed } });
export const dailyView = {
  rows: [day(7, 'iPhone 15', '2026-10-05', 'Lan', 3), day(7, 'iPad Air', '2026-10-05', 'Huy', 2), day(7, 'iPhone 15', '2026-10-06', 'Huy', 4)],
  plan: ['2026-10-05', '2026-10-06', '2026-10-07'].map((date) => ({ file_id: 7, date, cases: 5 })),
};

const point = (date: string, plan_remaining: number, actual_remaining: number | null, off = false) => ({ date, off, plan_remaining, actual_remaining });
export const burndownView = {
  chart: {
    total: 20, without_plan: [8],
    days: [point('2026-10-04', 20, 20), point('2026-10-05', 13.33, 15), point('2026-10-06', 6.67, 12), point('2026-10-07', 0, 12), point('2026-10-08', 0, null)],
  },
  linked: [functions[0]],
};

export const fileView = {
  file: summary.files[0], manage_scope: true, statuses, scopes, needs_reason: resultStatus.needs_reason,
  rows: [
    { sheet: 'Login', scope_group: 'FPT', device: 'iPhone 15', family: 'iPhone', counts: counts({ NG: 1, OOS: 1 }), total: 1 },
    { sheet: 'Login', scope_group: 'JP', device: 'iPad Air', family: 'iPad', counts: counts({ NG: 1 }), total: 1 },
    { sheet: 'Login extra', scope_group: 'FPT', device: 'iPhone 15', family: 'iPhone', counts: counts({ Pending: 1, OK: 1 }), total: 2 },
  ],
  cases: [
    kase({ case_no: 'L1', note: 'Known issue' }),
    kase({ case_no: 'L2', row: 4, status: 'OOS', result: '対象外', pic: '', in_scope: false, missing_data: true }),
    kase({ case_no: 'L3', device: 'iPad Air', family: 'iPad', scope: 'JP', scope_group: 'JP', in_scope: false, missing_data: true }),
    kase({ case_no: 'E1', sheet: 'Login extra', status: 'Pending', result: '保留', ticket_id: 'BUG-7' }),
    kase({ case_no: 'E2', sheet: 'Login extra', row: 4, status: 'OK', result: 'OK' }),
    kase({ case_no: 'E3', sheet: 'Login extra', row: 5, status: 'OK', result: 'OK', test_date: null, missing_data: true }),
  ],
};

export const release = {
  id: 12, name: 'Release A',
  members: ['PAY-1100', 'PAY-1300', 'PAY-1420'].map((key) => ({ key, title: '', prefix: null })),
};
export const releaseSummary = {
  ...summary, files: [summary.files[0], { ...summary.files[1], epic: 'PAY-1300', name: summary.files[0].name }],
};
