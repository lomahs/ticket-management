import { ConfigCard } from './ConfigCard';
import { WordsField } from './fields';

interface SheetLabelsJson {
  max_header_scan_rows: number; device_row_window: number; device_keywords: string[];
  header: Record<string, string[]>; result_columns: Record<string, string[]>; [other: string]: unknown;
}

const FIELDS: Record<string, string> = {
  test_no_col: 'Test No.', scope_col: 'Scope (担当者)', result_col: 'Result', test_date_col: 'Test date', pic_col: 'PIC',
  ticket_id_col: 'Ticket ID', note_col: 'Note',
};

export function LabelsCard({ json, editable }: { json: string; editable: boolean }) {
  return (
    <ConfigCard<SheetLabelsJson> name="sheet_labels" title="Sheet labels" json={json} editable={editable}
      sub="How Create TOOL_DATA finds the blocks of a sheet: the header words of each column and where device names sit.">
      {(d, edit) => {
        const words = (part: 'header' | 'result_columns') => Object.keys(d[part]).map((field) => (
          <label key={field} className="tc-field">
            <span>{FIELDS[field] ?? field}</span>
            <WordsField label={`Header words of ${FIELDS[field] ?? field}`} wide words={d[part][field] ?? []} onChange={(w) => edit((x) => { x[part][field] = w; })} />
          </label>
        ));
        const num = (k: 'max_header_scan_rows' | 'device_row_window', label: string, tip: string) => (
          <label className="tc-field" title={tip}>
            <span>{label}</span>
            <input className="tc-input mono" type="number" min={1} aria-label={label} value={d[k]} style={{ width: 96 }}
              onChange={(e) => edit((x) => { x[k] = Number(e.target.value); })} />
          </label>
        );
        return (
          <div className="tc-form-grid">
            <div className="tc-form-col">
              <span className="title" style={{ fontSize: 13 }}>Header row</span>
              {words('header')}
              <span className="title" style={{ fontSize: 13, marginTop: 8 }}>Result columns (under each device)</span>
              {words('result_columns')}
            </div>
            <div className="tc-form-col">
              <span className="title" style={{ fontSize: 13 }}>Finding the header and the devices</span>
              {num('max_header_scan_rows', 'Rows searched for the header', 'How many rows from the top are searched for the header row')}
              {num('device_row_window', 'Rows above the header with device names', 'How many rows above the header row may name a device')}
              <label className="tc-field">
                <span>Words of a device name</span>
                <WordsField label="Words of a device name" wide words={d.device_keywords} onChange={(w) => edit((x) => { x.device_keywords = w; })} />
              </label>
            </div>
          </div>
        );
      }}
    </ConfigCard>
  );
}
