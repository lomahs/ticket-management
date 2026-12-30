import type { CSSProperties } from 'react';
import type { Schemas } from '../../../shared/api/types';
import { dm, f2 } from '../../../shared/format/dates';
import { useOpenTicket } from '../../../shared/state/ticket';

const TEXT: CSSProperties = { padding: '6px 10px', borderBottom: '1px solid var(--border-subtle)', textAlign: 'left', whiteSpace: 'nowrap', fontSize: 12 };
const CELL: CSSProperties = { ...TEXT, textAlign: 'right' };

/** The cancelled functions of the burndown's scope, by the day they were cancelled, with the hours each took out of it. */
export function CancelledTable({ c }: { c: Schemas['Cancelled'] }) {
  const open = useOpenTicket();
  const head = { color: 'var(--text-muted)', fontWeight: 500 };
  return (
    <section className="card card-clip">
      <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--border-subtle)', display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
        <span className="title">Cancelled functions</span>
        <span className="eyebrow">Every step closed with no hours logged</span>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table aria-label="Cancelled functions" style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, color: 'var(--text-body)' }}>
          <thead>
            <tr>
              {['Sub-Phase', 'Function', 'Cancelled on'].map((h) => <th key={h} scope="col" style={{ ...TEXT, ...head }}>{h}</th>)}
              <th scope="col" style={{ ...CELL, ...head }}>Estimate left out</th>
            </tr>
          </thead>
          <tbody>
            {c.functions.map((f) => (
              <tr key={f.key}>
                <td style={TEXT}>{f.task}</td>
                <td style={TEXT}>
                  <button type="button" className="link" onClick={() => open(f.key)} title={`Open ${f.key}`}
                    style={{ border: 0, padding: 0, background: 'none', font: 'inherit', fontWeight: 600, color: 'var(--text-link)', cursor: 'pointer' }}>{f.function}</button>
                </td>
                <td style={TEXT}>{f.date ? dm(f.date) : '–'}</td>
                <td style={CELL}>{f2(f.estimate_h)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
