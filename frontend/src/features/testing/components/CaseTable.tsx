import { fileName } from '../model/file';
import type { Schemas } from '../../../shared/api/types';
import { Icon } from '../../../shared/ds';
import { ymd } from '../../../shared/format/dates';
import { useMeta } from '../../../shared/api/queries';
import { useOpenTicket } from '../../../shared/state/ticket';
import type { CaseKey } from '../model/detail';
import type { SortBy } from '../model/sort';
import { StatusChip } from './StatusCells';
import { SortTh } from './TableBits';
import { AnkenCell, type FileOwners } from './TestingTabs';

/** A ticket id that is a Jira key of a synced project opens the ticket (a bug tracker's own ids look the same). */
const JIRA_KEY = /^([A-Z][A-Z0-9]+)-\d+$/;

const COLUMNS: [CaseKey, string][] = [
  ['file_id', 'File'], ['sheet', 'Sheet · row'], ['device', 'Device'], ['case_no', 'No.'], ['scope', 'Scope'], ['status', 'Status'],
  ['test_date', 'Date'], ['pic', 'PIC'], ['ticket_id', 'Ticket'], ['note', 'Note'],
];

export function CaseTable({ rows, files, owners, statuses, manageScope, sort, onSort, empty, missing }: {
  rows: Schemas['CaseRow'][]; files?: Map<number, string>; owners?: FileOwners; statuses: Schemas['Status'][]; manageScope: boolean;
  sort: SortBy<CaseKey> | null; onSort: (sort: SortBy<CaseKey> | null) => void; empty: string;
  missing?: (row: Schemas['CaseRow']) => boolean;
}) {
  const byKey = new Map(statuses.map((s) => [s.key, s]));
  const columns = COLUMNS.filter(([k]) => (manageScope || k !== 'scope') && (files || k !== 'file_id'));
  return (
    <div className="tc-tool-scroll">
      <table className="tc-table" aria-label="Cases">
        <thead>
          <tr>
            {owners && <th>Anken</th>}
            {columns.map(([k, l]) => <SortTh key={k} k={k} label={l} sort={sort} onSort={onSort} />)}
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={`${c.file_id}|${c.sheet}|${c.device}|${c.row}`}>
              {owners && <AnkenCell owner={owners.get(c.file_id)} />}
              {files && <td className="ellipsis" style={{ maxWidth: 200 }} title={files.get(c.file_id)}>{fileName(files.get(c.file_id) ?? String(c.file_id))}</td>}
              <td style={{ whiteSpace: 'nowrap' }}>{c.sheet} <span className="muted mono">· {c.row}</span></td>
              <td>{c.device}</td>
              <td className="mono">{c.case_no}</td>
              {manageScope && <td>{c.scope}</td>}
              <td><StatusChip status={byKey.get(c.status)} fallback={c.status} /></td>
              <td className="mono">{c.test_date ? ymd(c.test_date) : <span className="muted">—</span>}</td>
              <td>{c.pic || <span className="muted">—</span>}</td>
              {missing?.(c) ? (
                <td colSpan={2}><span className="tc-reason"><Icon name="triangle-alert" size={14} /> Missing reason</span></td>
              ) : <>
                <td style={{ whiteSpace: 'nowrap' }}><TicketIds text={c.ticket_id} /></td>
                <td style={{ minWidth: 200, overflowWrap: 'anywhere' }}>{c.note}</td>
              </>}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <div className="empty-row">{empty}</div>}
    </div>
  );
}

/** The ticket cell: each Jira key of a synced project in it opens the ticket; anything else stays text. */
function TicketIds({ text }: { text: string }) {
  const open = useOpenTicket();
  const projects = useMeta().data?.projects ?? [];
  const isKey = (p: string) => {
    const m = JIRA_KEY.exec(p);
    return !!m && projects.includes(m[1]);
  };
  const parts = text.split(/([\s,、;]+)/);
  if (!parts.some(isKey)) return <>{text}</>;
  return (
    <>
      {parts.map((p, i) => (isKey(p)
        ? <button key={i} type="button" className="key hv-underline row-btn" onClick={() => open(p)}>{p}</button>
        : <span key={i}>{p}</span>))}
    </>
  );
}
