import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useEscape } from '../../../shared/ui/useEscape';
import type { Schemas } from '../../../shared/api/types';
import { Button, Icon, IconButton } from '../../../shared/ds';
import { resultColumns, wrongOrder } from '../model/toolIssue';

type Report = Schemas['SheetReport'];
type Check = Schemas['Check'];
type Block = Schemas['BlockReport'];

const words = (values: string[] = []) => values.map((v) => `“${v}”`).join(' or ');
const cells = (c: Check) => (c.cells ?? []).map((x) => `${x.ref} “${x.text}”`).join(', ');
const range = (ref: string | null) => ref?.replace(':', '–') ?? '';

const failed = (c: Check | null | undefined) => c?.state === 'NG';

/** How many items of a sheet are NG. */
export function sheetErrors(r: Report): number {
  const blocks = r.blocks.reduce((n, b) => n + [b.device, b.rows, b.order, ...Object.values(b.columns)].filter(failed).length, 0);
  const standalone = (!r.in_workbook && !r.blocks.length) || (r.expected_header && !r.test_no);
  return (standalone ? 1 : 0) + [r.test_no, r.scope, r.result, r.device].filter(failed).length + blocks;
}

/** Why an item is NG, in words. */
function why(c: Check): string {
  switch (c.reason) {
    case 'WRONG_ORDER': return wrongOrder(c.cells);
    case 'MISSING': {
      const seen = cells(c);
      return `Expected ${words(c.expected ?? [])}${seen ? ` · seen ${seen}` : ''}`;
    }
    case 'INVALID': return 'No matching device family';
    case 'MANY': return 'More than one device name';
    case 'DUPLICATE': return 'Duplicate device on this sheet';
    case 'DUPLICATE_IN_TOOL_DATA': return 'Duplicate device in TOOL_DATA';
    case 'RANGE': return 'End before start or more than 100,000 rows';
    case 'CHANGED': return c.differences.map((d) => {
      const field = d.field === 'start_row' ? ' start row' : d.field === 'end_row' ? ' end row' : '';
      return `${d.device}${field} · TOOL_DATA ${d.tool_value || '(empty)'} · Sheet ${d.sheet_value || '(empty)'}`;
    }).join('\n');
    case 'NOT_IN_TOOL_DATA': return 'Not in TOOL_DATA';
    case 'NOT_ON_SHEET': return 'In TOOL_DATA, not on the sheet';
    default: return '';
  }
}

function Mark({ c }: { c: Check }) {
  if (c.state === 'OK') return <span className="sr-mark sr-ok"><Icon name="check" size={14} label="OK" /></span>;
  if (c.state === 'NG') return <span className="sr-mark sr-ng"><Icon name="x" size={14} label="Error" /></span>;
  return <span className="sr-skip">Skipped</span>;
}

/** One item: ✓, ✗ or Skipped, the cell and its text, and for ✗ what is wrong. */
function Item({ c, cell }: { c: Check | null | undefined; cell?: 'td' | 'div' }) {
  const Tag = cell ?? 'td';
  if (!c) return <Tag className="sr-na" aria-label="Not read">–</Tag>;
  return (
    <Tag className={`sr-item${c.state === 'NG' ? ' sr-bad' : c.state === 'SKIPPED' ? ' sr-skipped' : ''}`}>
      <Mark c={c} />
      {c.ref && <span className="sr-ref">{range(c.ref)}</span>}
      {c.text !== null && <span className="sr-text">{c.text ? `“${c.text}”` : '(empty)'}</span>}
      {(c.reason === 'MANY' || c.reason === 'INVALID') && c.cells?.slice(1).map((x) => (
        <span key={x.ref} className="sr-text">{x.ref} “{x.text}”</span>
      ))}
      {c.state === 'NG' && <span className="sr-why">{why(c)}</span>}
    </Tag>
  );
}

function headerRows(r: Report): string {
  const rows = [r.test_no?.row, r.scope?.row].filter((n): n is number => n != null);
  if (!rows.length) return '';
  const from = Math.min(...rows);
  const to = Math.max(...rows);
  return from === to ? `${from}` : `${from}–${to}`;
}

function Blocks({ blocks }: { blocks: Block[] }) {
  return (
    <table className="pp-table sr-blocks">
      <thead>
        <tr>
          <th scope="col">Block</th><th scope="col">Device</th><th scope="col">Test case rows</th>
          {resultColumns.map(([k, label]) => <th key={k} scope="col">{label}</th>)}
          <th scope="col">Order</th>
        </tr>
      </thead>
      <tbody>
        {blocks.map((b, i) => (
          <tr key={i} aria-label={b.no != null ? `Block ${b.no}` : 'TOOL_DATA entry'}>
            <th scope="row">
              {b.no != null ? <>Block {b.no}<span className="sr-ref">{b.from}–{b.to}</span></> : <span className="sr-muted">TOOL_DATA</span>}
            </th>
            <Item c={b.device} />
            <Item c={b.rows} />
            {resultColumns.map(([k]) => <Item key={k} c={b.columns[k]} />)}
            <Item c={b.order} />
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function expectedLabels(labels: Record<string, string[]>) {
  return `Test No. ${words(labels.test_no_col)}${labels.scope_col ? ' · Scope ' + words(labels.scope_col) : ''}`;
}

function Sheet({ r }: { r: Report }) {
  const errors = sheetErrors(r);
  const header = headerRows(r);
  return (
    <section className="sr-sheet" aria-label={`Sheet ${r.sheet}`}>
      <h3 className="sr-title">
        <Icon name="file-x" size={16} />Sheet {r.sheet}
        <span className="sr-count">{errors} {errors === 1 ? 'error' : 'errors'}</span>
      </h3>
      {!r.in_workbook && (
        <p className="sr-gone">{!r.blocks.length && <Icon name="x" size={14} label="Error" />}Sheet missing from workbook</p>
      )}
      {r.expected_header && (
        <p className="sr-gone">{!r.test_no && <Icon name="x" size={14} label="Error" />}
          <b>Header not found</b> {expectedLabels(r.expected_header)}
        </p>
      )}
      {r.test_no && (
        <table className="sr-found">
          <tbody>
            <tr>
              <th scope="row">Header row{header.includes('–') ? 's' : ''} {header}</th>
              <td><div className="sr-pair"><span className="sr-label">Test No.</span><Item c={r.test_no} cell="div" /></div></td>
              {r.scope !== null && <td><div className="sr-pair"><span className="sr-label">Scope</span><Item c={r.scope} cell="div" /></div></td>}
            </tr>
            {r.result && (
              <tr>
                <th scope="row">Result columns{r.result.row != null && ` · row ${r.result.row}`}</th>
                <td colSpan={2}><Item c={r.result} cell="div" /></td>
              </tr>
            )}
            {r.device && (
              <tr>
                <th scope="row">Device{r.device.row != null && ` · row ${r.device.row}`}</th>
                <td colSpan={2}><Item c={r.device} cell="div" /></td>
              </tr>
            )}
          </tbody>
        </table>
      )}
      {r.blocks.length > 0 && <div className="pp-scroll" tabIndex={0}><Blocks blocks={r.blocks} /></div>}
    </section>
  );
}

export function SheetReports({ file, sheets, noSheet, trigger, close, force }: {
  file: string; sheets: Report[]; noSheet?: Schemas['ToolIssue']; trigger: HTMLButtonElement; close: () => void;
  force?: { operation: 'create' | 'update'; busy: boolean; submit: () => void };
}) {
  const dialog = useRef<HTMLDivElement>(null);
  useEscape(close);
  useLayoutEffect(() => {
    const root = dialog.current;
    const button = root?.querySelector('button');
    if (!root || !button) return;
    button.focus();
    const contain = (event: FocusEvent) => {
      if (event.target instanceof Node && !root.contains(event.target)) button.focus();
    };
    document.addEventListener('focusin', contain);
    return () => {
      document.removeEventListener('focusin', contain);
      trigger.focus();
    };
  }, [trigger]);

  return createPortal(
    <div className="scrim" onClick={close}>
      <div className="dialog pp sr" ref={dialog} role="dialog" aria-modal="true" aria-label={`Errors in ${file}`}
        onClick={(e) => e.stopPropagation()} onKeyDown={(e) => {
          if (e.key !== 'Tab') return;
          const items = e.currentTarget.querySelectorAll<HTMLElement>('button:enabled, [tabindex="0"]');
          const first = items[0];
          const last = items[items.length - 1];
          if (document.activeElement === (e.shiftKey ? first : last)) {
            e.preventDefault();
            (e.shiftKey ? last : first).focus();
          }
        }}>
        <div className="pp-head">
          <span className="dialog-title">{file}{!noSheet && ` · ${sheets.length} ${sheets.length === 1 ? 'sheet' : 'sheets'} with errors`}</span>
          <IconButton icon="x" label="Close" size="sm" onClick={close} />
        </div>
        <div className="sr-body" tabIndex={0}>
          {noSheet && (
            <div className="pp-general">
              <Icon name="x" size={14} label="Error" />
              <b>No test case sheet found</b>
              <span>Expected {expectedLabels(noSheet.labels ?? {})} within the first {noSheet.scan_limit} rows</span>
            </div>
          )}
          {sheets.map((r) => <Sheet key={r.sheet} r={r} />)}
        </div>
        {force && (
          <div className="pp-foot">
            <span className="eyebrow">Force {force.operation} writes TOOL_DATA with each result column where its label is, even when they are out of order.</span>
            <span className="spacer" />
            <Button disabled={force.busy} onClick={force.submit}>Force {force.operation}</Button>
          </div>
        )}
      </div>
    </div>,
    trigger.closest('.tt-root') ?? document.body,
  );
}
