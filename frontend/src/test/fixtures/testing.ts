/** Testing API responses for PAY-1100, shaped as the backend returns them. */
import resultStatus from '../../../../backend/src/main/resources/testing/result_status.json';
import scopeGroups from '../../../../backend/src/main/resources/testing/scope_groups.json';
import deviceGroups from '../../../../backend/src/main/resources/testing/device_groups.json';
import sheetLabels from '../../../../backend/src/main/resources/testing/sheet_labels.json';

const TASK = '[BookUI][LocalTask] ITA Create test case';

export const testingConfig = {
  result_status: JSON.stringify(resultStatus),
  scope_groups: JSON.stringify(scopeGroups),
  device_groups: JSON.stringify(deviceGroups),
  sheet_labels: JSON.stringify(sheetLabels),
};

const file = (over: Record<string, unknown>) => ({
  id: null, name: '', state: 'new', has_tool_data: true, blocks: 1, cases: 0, changed: 0, error: null,
  task: null, function: null, uploaded_at: null, uploaded_by: null, ...over,
});

export const source = {
  path: '/data/PAY-1100',
  loaded_at: '2026-10-07T09:00:00Z',
  files: [
    file({ name: 'TC_Sample_01.xlsx', blocks: 2, cases: 40 }),
    file({ id: 7, name: 'TC_Sample_02.xlsx', state: 'changed', cases: 20, changed: 3, task: TASK, function: 'Login', uploaded_at: '2026-10-06T10:00:00Z', uploaded_by: 'Minh' }),
    file({ name: 'TC_Sample_03.xlsx', has_tool_data: false, blocks: 0 }),
    file({ id: 8, name: 'TC_Sample_04.xlsx', state: 'same', cases: 12, uploaded_at: '2026-10-06T10:00:00Z', uploaded_by: 'Minh' }),
    file({ id: 9, name: 'Old.xlsx', state: 'missing', cases: 5, uploaded_at: '2026-10-01T10:00:00Z', uploaded_by: 'Minh' }),
  ],
};

export const functions = [
  { task: TASK, function: 'Login', phase: 'ITA', create_plan_estimate_h: 24, file_id: 7, counts: { total: 20, worked: 8, issues: 1 } },
  { task: TASK, function: 'Checkout', phase: 'ITA', create_plan_estimate_h: 16, file_id: null, counts: null },
];

export const detected = [
  { sheet: 'Login', device: 'iPhone', start_row: 3, end_row: 42, test_no_col: 'A', scope_col: 'C', result_col: 'D', test_date_col: 'E', pic_col: 'F', ticket_id_col: 'G', note_col: '' },
];
