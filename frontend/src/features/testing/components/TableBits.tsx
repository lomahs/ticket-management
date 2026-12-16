import { useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import type { Schemas } from '../../../shared/api/types';
import { Icon } from '../../../shared/ds';
import type { SortBy, SortDir } from '../model/sort';
import { toneOf } from '../model/tone';

/**
 * A header that sorts its table: the first click sorts numbers high to low and text A to Z, the next click turns it around,
 * the third goes back to the table's normal order (`onSort(null)`). `color` paints a status column in its status colour.
 */
export function SortTh<K extends string>({ k, label, sort, onSort, num, color, colSpan, width, children }: {
  k: K; label: ReactNode; sort: SortBy<K> | null; onSort: (s: SortBy<K> | null) => void; num?: boolean; color?: string; colSpan?: number;
  /** A width set by the user (px); unset, the table sizes the column. */
  width?: number; children?: ReactNode;
}) {
  const dir = sort && sort.key === k ? sort.dir : null;
  const first: SortDir = num ? 'desc' : 'asc';
  const next: SortBy<K> | null = !dir ? { key: k, dir: first } : dir === first ? { key: k, dir: first === 'asc' ? 'desc' : 'asc' } : null;
  return (
    <th className={num ? 'num' : undefined} colSpan={colSpan}
      style={{ color, ...(width ? { width, minWidth: width, maxWidth: width } : {}) }}
      aria-sort={dir ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}>
      <button type="button" className="tc-sort" onClick={() => onSort(next)}>
        {label}{dir && <Icon name={dir === 'asc' ? 'arrow-up' : 'arrow-down'} size={12} />}
      </button>
      {children}
    </th>
  );
}

/** Neutral and muted statuses (Cancel, NYS, Out Of Scope…) read grey in a table, as in the source tool. */
const grey = (tone: string) => tone === 'neutral' || tone === 'muted';

/** A status count in its status colour; grey for a neutral or muted status, and for 0. */
export const countColor = (s: Schemas['Status'], n: number) => (n && !grey(s.tone) ? toneOf(s.tone).fg : 'var(--text-muted)');

/** A status's share in a bar or the ring: its status colour; a grey status darker (Cancel) or lighter (NYS, not yet run). */
export const segColor = (s: Schemas['Status']) => (!grey(s.tone) ? toneOf(s.tone).fg : s.empty ? 'var(--border-strong)' : 'var(--text-muted)');

/** A thin bar of a row's results, a segment per status in the order of the setting; the label lists them. */
export function StackBar({ counts, statuses }: { counts: Record<string, number>; statuses: Schemas['Status'][] }) {
  const parts = statuses.filter((s) => (counts[s.key] ?? 0) > 0);
  const total = parts.reduce((a, s) => a + (counts[s.key] ?? 0), 0);
  return (
    <span className="tc-stack" role="img" aria-label={parts.map((s) => `${s.label} ${counts[s.key]}`).join(', ') || 'No cases'}>
      {parts.map((s) => (
        <span key={s.key} style={{ width: `${((counts[s.key] ?? 0) / total) * 100}%`, background: segColor(s) }} />
      ))}
    </span>
  );
}

/** "55%": a share as a whole percent. */
export const pct = (part: number, whole: number) => `${whole ? Math.round((part / whole) * 100) : 0}%`;

/** The Phase picker of Summary, Burndown, Daily and Detail: the declared phases that have a file (spec 2026-12-13, rules 9 and 12). */
export function PhasePicker({ phases, value, onChange }: { phases: string[]; value?: string; onChange: (phase: string | undefined) => void }) {
  return (
    <select className="tc-select" aria-label="Phase" value={value ?? ''} style={{ width: 150 }} disabled={!phases.length && !value}
      title={phases.length ? undefined : 'No file is linked to the function of an Execute Task yet'} onChange={(e) => onChange(e.target.value || undefined)}>
      <option value="">Every phase</option>
      {phases.map((p) => <option key={p} value={p}>{p}</option>)}
      {value && !phases.includes(value) && <option value={value}>{value}</option>}
    </select>
  );
}

/**
 * The ring of the Summary card: each status's share of the cases in scope, in the order of the setting, a thin gap between two
 * shares, and the executed share in its middle. The tiles beside it name each status and its share; the label lists them too.
 */
export function ResultRing({ counts, total, statuses, executed, size = 96 }: {
  counts: Record<string, number>; total: number; statuses: Schemas['Status'][]; executed: string; size?: number;
}) {
  const R = 40, W = 12, C = 2 * Math.PI * R;
  const parts = statuses.map((s) => ({ s, n: counts[s.key] ?? 0 })).filter((p) => p.n);
  const gap = parts.length > 1 ? 2 : 0;
  let at = 0;
  return (
    <svg className="tc-ring" viewBox="0 0 96 96" width={size} height={size} role="img"
      aria-label={`Results: ${parts.map((p) => `${p.s.label} ${p.n} (${pct(p.n, total)})`).join(', ') || 'no cases'}`}>
      {total === 0 && <circle cx={48} cy={48} r={R} fill="none" stroke="var(--surface-hover)" strokeWidth={W} />}
      {total > 0 && parts.map(({ s, n }) => {
        const len = (n / total) * C;
        const seg = <circle key={s.key} cx={48} cy={48} r={R} fill="none" stroke={segColor(s)} strokeWidth={W}
          strokeDasharray={`${Math.max(0.5, len - gap)} ${C - Math.max(0.5, len - gap)}`} strokeDashoffset={-at} transform="rotate(-90 48 48)" />;
        at += len;
        return seg;
      })}
      <text x={48} y={49} textAnchor="middle" className="tc-ring-v">{executed}</text>
      <text x={48} y={62} textAnchor="middle" className="tc-ring-l">executed</text>
    </svg>
  );
}

const RESIZE_STEP = 16;
const RESIZE_MIN = 160;
const RESIZE_MAX = 720;

/**
 * The edge of a header that sets its column's width: drag it, or focus it and press the arrow keys (16px a step);
 * a double click gives the column back to the table. The other columns size themselves.
 */
export function ColumnResizer({ label, width, onChange }: { label: string; width?: number; onChange: (px: number | null) => void }) {
  const drag = useRef<{ x: number; from: number } | null>(null);
  const clamp = (px: number) => Math.round(Math.min(RESIZE_MAX, Math.max(RESIZE_MIN, px)));
  const current = (el: HTMLElement) => width ?? (el.parentElement?.getBoundingClientRect().width || 220);
  const down = (e: PointerEvent<HTMLSpanElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, from: current(e.currentTarget) };
  };
  const move = (e: PointerEvent<HTMLSpanElement>) => {
    const d = drag.current;
    if (d) onChange(clamp(d.from + e.clientX - d.x));
  };
  const key = (e: KeyboardEvent<HTMLSpanElement>) => {
    const step = e.key === 'ArrowRight' ? RESIZE_STEP : e.key === 'ArrowLeft' ? -RESIZE_STEP : 0;
    if (!step) return;
    e.preventDefault();
    onChange(clamp(current(e.currentTarget) + step));
  };
  return (
    <span role="separator" aria-orientation="vertical" aria-label={label} tabIndex={0} title="Drag to resize · double-click to reset"
      aria-valuenow={width} aria-valuemin={RESIZE_MIN} aria-valuemax={RESIZE_MAX} className="tc-col-resize"
      onPointerDown={down} onPointerMove={move} onPointerUp={() => { drag.current = null; }} onKeyDown={key}
      onDoubleClick={() => onChange(null)} onClick={(e) => e.stopPropagation()} />
  );
}
