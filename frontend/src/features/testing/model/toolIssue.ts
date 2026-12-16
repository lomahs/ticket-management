import type { Schemas } from '../../../shared/api/types';

const fields: Record<string, string> = {
  test_no_col: 'Test No.', scope_col: 'Scope', result_col: 'Result', test_date_col: 'Test date',
  pic_col: 'PIC', ticket_id_col: 'Ticket ID', note_col: 'Note', start_row: 'Start row', end_row: 'End row',
};

const words = (values: string[] = []) => values.map((v) => `“${v}”`).join(' or ');

export function toolIssue(issue: Schemas['ToolIssue']): string {
  const { code, sheet, device, labels, message, field } = issue;
  const row = issue.header_row ?? 1;
  const limit = issue.scan_limit ?? 0;
  const block = `Sheet ${sheet} · ${device}`;
  switch (code) {
    case 'NO_TEST_SHEET':
    case 'HEADER_NOT_FOUND': {
      const what = sheet ? `Sheet ${sheet} · Test case header not found.` : 'No test case sheet found.';
      const expected = `${what} Expected ${words(labels?.test_no_col)}`;
      return labels?.scope_col
        ? `${expected} with ${words(labels.scope_col)} to its right on the same row within the first ${limit} rows.`
        : `${expected} within the first ${limit} rows and at least one result column label on that row or the next.`;
    }
    case 'DEVICE_MISSING': {
      const first = Math.max(1, row - limit);
      const where = row === 1 ? 'above the header' : first === row - 1 ? `in row ${first}` : `in rows ${first}–${row - 1}`;
      return `Sheet ${sheet} · Header row ${row} · No device found ${where}. Expected a name containing ${words(issue.keywords ?? [])}.`;
    }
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
