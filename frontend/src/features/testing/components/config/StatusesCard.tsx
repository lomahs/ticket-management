import { useRef } from 'react';
import { Button } from '../../../../shared/ds';
import { InfoButton } from '../../../../shared/ui/InfoButton';
import { toneOf } from '../../model/tone';
import { ConfigCard } from './ConfigCard';
import { moveItem, RowMoves } from '../../../../shared/ui/RowMoves';
import { TextCell, WordsField } from './fields';

interface StatusJson {
  key: string; label: string; match?: string[]; tone?: string; derive?: { from: string; when: string };
  executed?: boolean; remaining?: boolean; issue?: boolean; review?: boolean; excluded?: boolean; empty?: boolean; fallback?: boolean;
  [other: string]: unknown;
}
interface ResultStatusJson { statuses: StatusJson[]; needs_reason?: string[]; show_total_item?: boolean; [other: string]: unknown }

const TONES = [['success', 'Green'], ['danger', 'Red'], ['warn', 'Amber'], ['neutral', 'Grey'], ['muted', 'Muted']] as const;
/** The flags, as the old app named them; the tip says what each one counts. */
const FLAGS = [
  ['executed', 'Executed', 'Counts as executed (OK, NG, NG-OK)'],
  ['remaining', 'Remaining', 'Still to test: the burndown counts it as remaining'],
  ['issue', 'Issue', 'Counts in the issues of a function'],
  ['review', 'Review', 'Listed for review'],
  ['excluded', 'Excluded', 'Not counted in totals'],
  ['empty', 'Empty', 'The status of an empty result cell'],
  ['fallback', 'Fallback', 'The status of a result no word matches'],
] as const;

export function StatusesCard({ json, editable }: { json: string; editable: boolean }) {
  // Capture which references belong to this row before its text can overlap another key.
  const rename = useRef<{ row: number; derived: number[]; reasons: number[] } | null>(null);
  return (
    <ConfigCard<ResultStatusJson> name="result_status" title="Result statuses" json={json} editable={editable}
      sub="How a result cell is read: its words, its colour and what it counts as. The first status whose word matches wins.">
      {(d, edit) => (
        <div style={{ overflowX: 'auto' }}>
          <div style={{ padding: 'var(--space-3) var(--space-4)', display: 'flex', alignItems: 'center', gap: 4 }}>
            <label className="tc-check">
              <input type="checkbox" checked={d.show_total_item !== false}
                onChange={(e) => edit((x) => { x.show_total_item = e.target.checked; })} />
              Show Total Item on Summary
            </label>
            <InfoButton className="tc-config-info" tipClassName="tc-fresh-tip" label="About Total Item">
              The In scope and Out scope tables count test items beside test cases. A test item is one row (one No) of a sheet;
              it has a test case on each device it is tested on.
            </InfoButton>
          </div>
          <table className="tc-table tc-form">
            <thead>
              <tr>
                <th>Key</th><th>Label</th><th>Words in the cell</th><th>Colour</th>
                {FLAGS.map(([k, l, tip]) => <th key={k} title={tip} className="tc-flag">{l}</th>)}
                <th title="Needs a reason in the Note column" className="tc-flag">Reason</th>
                <th title="Read as this status when the source status has no PIC">Derived from</th>
                <th><span className="sr-only">Order</span></th>
              </tr>
            </thead>
            <tbody>
              {d.statuses.map((s, i) => {
                const t = toneOf(s.tone);
                return (
                  <tr key={i}>
                    <td><TextCell label={`Key of ${s.key}`} mono value={s.key} onBlur={() => { rename.current = null; }}
                      onChange={(v) => {
                        if (rename.current?.row !== i) {
                          rename.current = {
                            row: i,
                            derived: d.statuses.flatMap((r, index) => r.derive?.from === s.key ? [index] : []),
                            reasons: (d.needs_reason ?? []).flatMap((k, index) => k === s.key ? [index] : []),
                          };
                        }
                        const { derived, reasons } = rename.current;
                        edit((x) => {
                          x.statuses[i].key = v;
                          for (const index of derived) {
                            const ref = x.statuses[index].derive;
                            if (ref) ref.from = v;
                          }
                          if (x.needs_reason) for (const index of reasons) x.needs_reason[index] = v;
                        });
                      }} /></td>
                    <td><TextCell label={`Label of ${s.key}`} value={s.label} onChange={(v) => edit((x) => { x.statuses[i].label = v; })} /></td>
                    <td><WordsField label={`Words of ${s.key}`} words={s.match ?? []} onChange={(w) => edit((x) => { x.statuses[i].match = w; })} /></td>
                    <td>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <select className="tc-select" aria-label={`Colour of ${s.key}`} value={s.tone ?? 'neutral'} style={{ width: 96 }}
                          onChange={(e) => edit((x) => { x.statuses[i].tone = e.target.value; })}>
                          {TONES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                        </select>
                        <span className="tc-chip" style={{ background: t.bg, color: t.fg }}>{s.label || s.key}</span>
                      </span>
                    </td>
                    {FLAGS.map(([k, l]) => (
                      <td key={k} className="tc-flag">
                        <input type="checkbox" aria-label={`${l} for ${s.key}`} checked={!!s[k]}
                          onChange={(e) => edit((x) => { if (e.target.checked) x.statuses[i][k] = true; else delete x.statuses[i][k]; })} />
                      </td>
                    ))}
                    <td className="tc-flag">
                      <input type="checkbox" aria-label={`Needs a reason for ${s.key}`} checked={(d.needs_reason ?? []).includes(s.key)}
                        onChange={(e) => edit((x) => {
                          const rest = (x.needs_reason ?? []).filter((k) => k !== s.key);
                          x.needs_reason = e.target.checked ? [...rest, s.key] : rest;
                        })} />
                    </td>
                    <td>
                      <select className="tc-select" aria-label={`${s.key} derived from`} value={s.derive?.from ?? ''} style={{ width: 150 }}
                        onChange={(e) => edit((x) => {
                          if (e.target.value) x.statuses[i].derive = { from: e.target.value, when: 'no_pic' };
                          else delete x.statuses[i].derive;
                        })}>
                        <option value="">—</option>
                        {d.statuses.filter((o) => o.key && o.key !== s.key).map((o, index) => <option key={index} value={o.key}>{o.key} without PIC</option>)}
                      </select>
                    </td>
                    <td>
                      <RowMoves name={s.key || 'status'} i={i} count={d.statuses.length} move={(a, b) => edit((x) => moveItem(x.statuses, a, b))}
                        remove={() => edit((x) => {
                          x.statuses.splice(i, 1);
                          if (x.needs_reason) x.needs_reason = x.needs_reason.filter((k) => k !== s.key);
                        })} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div style={{ padding: '10px 16px' }}>
            <Button appearance="subtle" size="sm" iconBefore="plus" onClick={() => edit((x) => { x.statuses.push({ key: '', label: '', match: [], tone: 'neutral' }); })}>Add status</Button>
          </div>
        </div>
      )}
    </ConfigCard>
  );
}
