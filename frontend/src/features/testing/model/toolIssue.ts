import type { Schemas } from '../../../shared/api/types';

export const resultColumns = [
  ['result_col', 'Result'], ['test_date_col', 'Test date'], ['pic_col', 'PIC'], ['ticket_id_col', 'Ticket ID'], ['note_col', 'Note'],
] as const;

export function wrongOrder(cells: Schemas['Check']['cells']) {
  const expected = resultColumns.map(([, label]) => label).join(' → ');
  const actual = (cells ?? []).map((cell) => `${cell.ref} “${cell.text}”`).join(' → ');
  return `Wrong order\nExpected ${expected}\nFound ${actual}`;
}

const fields: Record<string, string> = {
  test_no_col: 'Test No.', scope_col: 'Scope', ...Object.fromEntries(resultColumns), start_row: 'Start row', end_row: 'End row',
};

const words = (values: string[] = []) => values.map((v) => `“${v}”`).join(' or ');
const cellList = (issue: Schemas['ToolIssue']) => (issue.cells ?? []).map((c) => `${c.ref} “${c.text}”`).join(', ');

export function toolIssue(issue: Schemas['ToolIssue'], canConfigure = false): string {
  const { code, sheet, device, labels, message, field } = issue;
  const row = issue.header_row ?? 1;
  const limit = issue.scan_limit ?? 0;
  const familyFix = canConfigure ? 'add a word of it to a family in Config › Device families.'
    : 'ask an admin to add a word from the device name to a device family.';
  const block = device ? `Sheet ${sheet} · ${device}` : `Sheet ${sheet}`;
  switch (code) {
    case 'NO_TEST_SHEET':
    case 'HEADER_NOT_FOUND': {
      const what = sheet ? `Sheet ${sheet} · Test case header not found.` : 'No test case sheet found.';
      const expected = `${what} Expected ${words(labels?.test_no_col)}`;
      return labels?.scope_col
        ? `${expected} with ${words(labels.scope_col)} to its right, at most 2 rows above or below it, within the first ${limit} rows.`
        : `${expected} within the first ${limit} rows and at least two result column labels on one row at most 2 rows above or below it.`;
    }
    case 'DEVICE_MISSING': {
      const at = `Sheet ${sheet} · Header row ${row}`;
      const cells = cellList(issue);
      const seen = cells ? ` Nearest cells above the result columns: ${cells}.` : '';
      return `${at} · No device name matching Device families (${words(issue.keywords ?? [])}) above the result columns.${seen} `
        + `Write each device name over its own result columns, or ${familyFix}`;
    }
    case 'DEVICE_INVALID':
      return `Sheet ${sheet} · Header row ${row} · Device name is invalid: ${cellList(issue)} matches no word of Device families `
        + `(${words(issue.keywords ?? [])}). Fix the name, or ${familyFix}`;
    case 'DEVICE_MANY':
      return `Sheet ${sheet} · Header row ${row} · Many device names in the same result block: ${cellList(issue)}. `
        + 'Keep one device name over each set of result columns.';
    case 'RESULT_COLUMNS_ORDER': return `${block} · ${wrongOrder(issue.cells)}`;
    case 'RESULT_COLUMNS_MISSING': {
      const missing = Object.entries(labels ?? {}).map(([key, values]) => `${fields[key]} (${words(values)})`);
      return `${block} · Missing ${missing.length === 1 ? 'column' : 'columns'} on rows ${row}–${row + 1} · ${missing.join(', ')}.`;
    }
    case 'DUPLICATE_BLOCK': return `${block} · Duplicate device block. Check the sheet and TOOL_DATA for repeated entries.`;
    case 'INVALID_DETECTED_RANGE': return `${block} · Invalid test case range. Check the row order and the 100,000-row limit.`;
    case 'BLOCK_ADDED': return `${block} · Device block missing from TOOL_DATA.`;
    case 'SHEET_REMOVED': return `Sheet ${sheet} · Sheet referenced by TOOL_DATA was not found in the workbook.`;
    case 'BLOCK_REMOVED': return `${block} · Device listed in TOOL_DATA was not found on the sheet.`;
    case 'FIELD_CHANGED': {
      const name = field ? fields[field] : 'Field';
      return `${block} · ${name}${field?.endsWith('_col') ? ' column' : ''} differs (TOOL_DATA ${issue.tool_value}, sheet ${issue.sheet_value}).`;
    }
    case 'TOOL_DATA_EXISTS': return 'TOOL_DATA already exists. Run Check instead.';
    case 'TOOL_DATA_MISSING': return 'TOOL_DATA sheet not found. Reload the folder and run Create.';
    case 'REREAD_FAILED': return `TOOL_DATA was written, but the workbook could not be reread. ${message ?? 'Reload the folder.'}`;
    case 'TOOL_DATA_INVALID':
    case 'FILE_ERROR': return message ?? 'Could not process this workbook.';
  }
}
