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
        ? `${expected} with ${words(labels.scope_col)} to its right, at most 2 rows above or below it, within the first ${limit} rows.`
        : `${expected} within the first ${limit} rows and at least one result column label at most 2 rows above or below it.`;
    }
    case 'DEVICE_MISSING': {
      const at = `Sheet ${sheet} · Header row ${row}`;
      const cells = (issue.cells ?? []).map((c) => `${c.ref} “${c.text}”`).join(', ');
      const many = (issue.cells ?? []).length > 1;
      if (!cells) {
        const example = issue.keywords?.[0] ? `, e.g. “${issue.keywords[0]}”,` : '';
        return `${at} · No device name above the result columns. Write the device name${example} in a row above the result columns, over its own result columns.`;
      }
      const match = `${cells} ${many ? 'match' : 'matches'} no word of Device families`;
      return issue.other_family
        ? `${at} · No device found: ${match} and ${many ? 'are' : 'is'} not over a full set of result columns. `
          + 'Put each device name right above its own Result, Test date, PIC, Ticket ID and Note columns, or add a word of it to a family in Config › Device families.'
        : `${at} · No device found: ${match} (${words(issue.keywords ?? [])}). `
          + 'Add a word of it to a family in Config › Device families, or add a family with no words to count every other device.';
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
