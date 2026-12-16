import { Link } from '@tanstack/react-router';
import type { CSSProperties, ReactNode } from 'react';
import type { Member } from '../api/types';
import { InSubNav } from './SubNav';

export interface Av { ini: string; color: string; name?: string }

/** Avatar data for a member id (falls back to the id when the member is unknown). */
export const av = (m: Member | undefined, id = ''): Av & { name: string } => ({
  ini: (m?.name ?? id ?? '?')[0] ?? '?', color: m?.color ?? 'var(--text-muted)', name: m?.name ?? id,
});

/** Member initial in a coloured circle. */
export function Avatar({ a, size = 20, fs, title, style }: { a: Av; size?: number; fs?: number; title?: string; style?: CSSProperties }) {
  return (
    <span
      title={title}
      style={{
        width: size, height: size, borderRadius: '50%', background: a.color, color: '#fff', flex: 'none',
        font: `600 ${fs ?? (size >= 28 ? 12 : size >= 20 ? 10 : 9)}px/${size}px var(--font-text)`, textAlign: 'center', ...style,
      }}
    >
      {a.ini}
    </span>
  );
}

export function Dot({ c, size = 8, style }: { c: string; size?: number; style?: CSSProperties }) {
  return <span className="dot" style={{ width: size, height: size, background: c, ...style }} />;
}

export function StatusPill({ bg, dot, children }: { bg: string; dot: string; children: ReactNode }) {
  return (
    <span className="status-pill" style={{ background: bg }}>
      <Dot c={dot} size={7} />
      {children}
    </span>
  );
}

/** Pill segmented control. */
export function Seg<T extends string>({ items, value, onPick, outline, label }: {
  items: [T, string, number?][]; value: T; onPick: (v: T) => void; outline?: boolean; label?: string;
}) {
  return (
    <div className={outline ? 'seg-outline' : 'seg'} role={label ? 'group' : undefined} aria-label={label}>
      {items.map(([k, l, count]) => (
        <button
          key={k} type="button" aria-pressed={value === k}
          onClick={() => onPick(k)}
          style={{ background: value === k ? 'var(--button-primary-bg)' : 'transparent', color: value === k ? 'var(--button-primary-fg)' : 'var(--text-heading)' }}
        >
          {l}{count != null && <> <span>{count}</span></>}
        </button>
      ))}
    </div>
  );
}

/** Est / Spent / Remain mini grid used across My Work lists. */
export function EffortTrio({ est, spent, rem, spentFg }: { est: string; spent: string; rem: string; spentFg: string }) {
  const v = { font: '500 12px/1.2 var(--font-mono)', color: 'var(--text-heading)' };
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: '2px 8px' }}>
      <span className="mini-label">Est</span><span className="mini-label">Spent</span><span className="mini-label">Remain</span>
      <span style={v}>{est}</span>
      <span style={{ ...v, fontWeight: 600, color: spentFg }}>{spent}</span>
      <span style={v}>{rem}</span>
    </div>
  );
}

/**
 * Every screen's header: a context line, the title, the screen's actions on the right and, under them, its sub-tabs. A screen the
 * tab row or the top bar already names (`named`) shows only its actions and sub-tabs; its title stays an h1 for screen readers.
 */
export function PageHead({ eyebrow, title, children, tabs, named = false }: {
  eyebrow?: ReactNode; title: string; children?: ReactNode; tabs?: ReactNode; named?: boolean;
}) {
  if (named) {
    return (
      <>
        <h1 className="sr-only">{title}</h1>
        {tabs}
        {children && <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 12, flexWrap: 'wrap' }}>{children}</div>}
      </>
    );
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 240 }}>
          <div className="eyebrow">{eyebrow}</div>
          <h1 className="page-title" style={{ marginTop: 2 }}>{title}</h1>
        </div>
        {children}
      </div>
      {tabs}
    </div>
  );
}

export interface SubTab { to: string; label: string; on: boolean; search?: (p: Record<string, unknown>) => Record<string, unknown> }

/** The tabs inside one screen (Planning's Gantt / Master schedule / Detail plan, Effort's Timesheet / Analysis / Burndown), shown in the header. */
export function SubTabs({ label, items }: { label: string; items: SubTab[] }) {
  return (
    <InSubNav>
      <div role="tablist" aria-label={label} className="sub-tabs">
        {items.map((t) => (
          <Link key={t.to} to={t.to} search={t.search} role="tab" aria-selected={t.on} className="sub-tab">{t.label}</Link>
        ))}
      </div>
    </InSubNav>
  );
}

export function Legend({ items }: { items: { label: string; bg: string; ab?: string }[] }) {
  return (
    <div className="legend">
      {items.map((lg) => (
        <span key={lg.label}>
          <span className="swatch" style={{ border: '1px solid var(--border-subtle)', background: lg.bg }} />
          {lg.label}
        </span>
      ))}
    </div>
  );
}

/** A card with a title and a line under it. */
export function Section({ title, sub, children, pad = true }: { title: string; sub: ReactNode; children: ReactNode; pad?: boolean }) {
  return (
    <section className={'card' + (pad ? '' : ' card-clip')} aria-label={title}
      style={pad ? { padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 16 } : undefined}>
      <div style={pad ? undefined : { padding: '16px 20px' }}>
        <div className="title">{title}</div>
        <div className="eyebrow">{sub}</div>
      </div>
      {children}
    </section>
  );
}
