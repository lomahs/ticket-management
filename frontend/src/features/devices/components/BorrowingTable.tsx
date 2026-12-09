import type { ReactNode } from 'react';
import type { Member } from '../../../shared/api/types';
import type { BorrowingRow, Catalog } from '../api';
import { OverdueChip } from './Chips';
import { dateTime, projectLabel } from './labels';

/** Borrowings as a table: the device, who borrows it for which project, when, and what can be done to it now. */
export function BorrowingTable({ label, rows, catalog, members, when, actions, empty }: {
  label: string; rows: BorrowingRow[]; catalog: Catalog | undefined; members: Member[];
  /** the column after the expected return: its heading and its value */
  when?: [string, (r: BorrowingRow) => ReactNode];
  actions?: (r: BorrowingRow) => ReactNode; empty: string;
}) {
  const name = (id?: string | null) => (id ? members.find((m) => m.id === id)?.name ?? id : '');
  const cols = 7 + (when ? 1 : 0) + (actions ? 1 : 0);
  return (
    <div className="dv-scroll">
      <table className="dv-table" aria-label={label}>
        <thead>
          <tr>
            <th>Asset code</th><th>Device</th><th>Borrower</th><th>Project</th><th>From</th><th>Expected return</th>
            {when && <th>{when[0]}</th>}<th>Note</th>{actions && <th><span className="sr-only">Actions</span></th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const b = r.borrowing;
            return (
              <tr key={b.id}>
                <td className="mono">{r.asset_code}</td>
                <td>{r.device_name}</td>
                <td>{name(b.borrower_id)}{b.requested_by !== b.borrower_id && <div className="eyebrow">asked by {name(b.requested_by)}</div>}</td>
                <td>{projectLabel(b.project, catalog)}</td>
                <td className="mono">{dateTime(b.from)}</td>
                <td><span className="mono">{dateTime(b.to)}</span>{r.overdue && <> <OverdueChip /></>}</td>
                {when && <td>{when[1](r)}</td>}
                <td>{b.note}</td>
                {actions && <td><div style={{ display: 'flex', gap: 4, justifyContent: 'flex-end' }}>{actions(r)}</div></td>}
              </tr>
            );
          })}
          {!rows.length && <tr><td colSpan={cols} className="muted">{empty}</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
