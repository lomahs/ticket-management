import type { Schemas } from '../../../shared/api/types';
import { Icon } from '../../../shared/ds';
import { dm, f2 } from '../../../shared/format/dates';
import { signedH } from '../../../shared/format/labels';
import { InfoButton } from '../../../shared/ui/InfoButton';
import { C } from './metro';

type Group = Schemas['DailyGroup'];
type Burndown = Schemas['DailyBurndown'];

/**
 * The Process line: "All phases", then one stop per phase in the anken's order. Picking one sets the phase the header, the
 * burndown and the Function overview follow. Each stop: progress in the centre; its ring, the effort spent as a share of the
 * estimate, with a tick where the plan says the phase should be today (red gap: behind, green: ahead); its dates and hours.
 */
export function Process({ groups, burndowns, pct, phase, pick }: {
  groups: Group[]; burndowns: Burndown[]; pct: number; phase: string | undefined; pick: (phase: string | undefined) => void;
}) {
  const all = burndowns.find((b) => b.phase == null);
  const n = groups.length;
  return (
    <section className="card" aria-label="Process" style={{ padding: '12px 16px', minWidth: 0 }}>
      <div className="do-bar" style={{ marginBottom: 8 }}>
        <h2 className="do-title">Process</h2>
        <InfoButton label="About Process" className="do-help" tipClassName="do-tip">
          Pick a phase to filter the burndown and functions. The centre shows progress.
          The ring shows effort spent against the estimate. The tick marks the plan for the day shown.
        </InfoButton>
        <span className="spacer" />
        <span className="legend">
          <Swatch bg={C.wip} label="Effort spent" />
          <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}><span style={{ width: 3, height: 11, borderRadius: 1, background: 'var(--text-heading)' }} />Plan today</span>
          <Swatch bg={C.late} label="Behind" />
          <Swatch bg={C.done} label="Ahead" />
        </span>
      </div>
      <div style={{ display: 'flex', alignItems: 'stretch', gap: 12, overflowX: 'auto', overflowY: 'hidden', padding: 4, margin: -4 }}>
        <div style={{ flex: '1 1 0', minWidth: 156, display: 'flex' }}>
          <Hub name="All phases" state="run" pct={pct} b={all} on={phase == null} pick={() => pick(undefined)} />
        </div>
        {n > 0 && <span aria-hidden="true" style={{ flex: 'none', width: 1, background: 'var(--border-subtle)', margin: '8px 0' }} />}
        {n > 0 && (
          <div style={{ flex: `${n} 1 0`, minWidth: n * 156, position: 'relative', display: 'grid', gridTemplateColumns: `repeat(${n},minmax(0,1fr))`, gap: 8 }}>
            {groups.slice(0, -1).map((g, i) => {
              const next = groups[i + 1];
              const bg = g.state === 'done' ? C.done : next.state !== 'not_started' ? C.wip : C.line;
              return <span key={g.name} aria-hidden="true" style={{
                position: 'absolute', top: 40, height: 2, borderRadius: 2, background: bg,
                left: `calc(${((i + 0.5) / n) * 100}% + 32px)`, width: `calc(${100 / n}% - 64px)`,
              }} />;
            })}
            {groups.map((g) => (
              <Hub key={g.name} name={g.name} state={g.state === 'done' ? 'done' : g.state === 'current' ? 'run' : 'nys'} pct={g.pct}
                b={burndowns.find((b) => b.phase === g.name)} on={phase === g.name} pick={() => pick(g.name)} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function Swatch({ bg, label }: { bg: string; label: string }) {
  return <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}><span style={{ width: 14, height: 6, borderRadius: 3, background: bg }} />{label}</span>;
}

/** One stop of the Process line. A phase that has not started is a plain grey circle with its name. */
function Hub({ name, state, pct, b, on, pick }: {
  name: string; state: 'done' | 'run' | 'nys'; pct: number; b: Burndown | undefined; on: boolean; pick: () => void;
}) {
  const p = b?.progress ?? null;
  if (state === 'nys' && !p) {
    return (
      <button type="button" className="do-hub" aria-pressed={on} onClick={pick} title={`${name} · not started`}>
        <span style={{ display: 'grid', placeItems: 'center', width: 64, height: 64 }}>
          <span style={{ width: 40, height: 40, borderRadius: '50%', background: 'var(--surface-card)', border: `2px solid ${C.lineStrong}` }} />
        </span>
        <span style={{ font: '700 13px/1.2 var(--font-text)', color: 'var(--text-muted)' }}>{name}</span>
        <span style={{ font: '500 12px/1 var(--font-text)', color: 'var(--text-muted)' }}>Not started</span>
      </button>
    );
  }
  const est = b?.chart.estimate_h ?? 0;
  let ring: string;
  let tick: number | null = null;
  if (state === 'done') ring = `conic-gradient(${C.done} 100%, var(--do-nys-bg) 0)`;
  else if (p && est > 0) {
    // what is burnt: the estimate less what is left, actual and by plan
    const a = Math.min(100, Math.max(0, ((est - p.actual_remain_h) / est) * 100));
    tick = Math.min(100, Math.max(0, ((est - p.plan_remain_h) / est) * 100));
    ring = a < tick
      ? `conic-gradient(${C.wip} 0 ${a}%, ${C.late} ${a}% ${tick}%, var(--do-nys-bg) ${tick}%)`
      : `conic-gradient(${C.wip} 0 ${tick}%, ${C.done} ${tick}% ${a}%, var(--do-nys-bg) ${a}%)`;
  } else ring = `conic-gradient(${C.wip} ${pct}%, var(--do-nys-bg) 0)`;
  const ahead = (p?.diff_h ?? 0) <= 0;
  // a phase not started with nothing to be ahead or behind on says NYS, not "+0.00h ahead"
  const nys = state === 'nys' && p != null && f2(p.diff_h) === '0.00';
  const span = b ? `${dm(b.chart.start) || '?'} – ${dm(b.chart.end) || '?'}` : '';
  const tip = [name, span, p && est > 0 ? `${f2(p.actual_remain_h)}h left of ${f2(est)}h estimated · plan leaves ${f2(p.plan_remain_h)}h` : '',
    nys ? 'NYS' : p ? `${signedH(p.diff_h)} ${ahead ? 'ahead' : 'delay'}` : ''].filter(Boolean).join(' · ');
  return (
    <button type="button" className="do-hub" aria-pressed={on} onClick={pick} title={tip}>
      <span style={{ position: 'relative', display: 'grid', placeItems: 'center', width: 64, height: 64, borderRadius: '50%', background: ring }}>
        <span style={{ display: 'grid', placeItems: 'center', width: 48, height: 48, borderRadius: '50%', background: 'var(--surface-card)', font: '800 15px/1 var(--font-text)', color: 'var(--text-heading)' }}>
          {pct}%
        </span>
        {tick != null && (
          <span aria-hidden="true" style={{ position: 'absolute', inset: 0, transform: `rotate(${tick * 3.6}deg)`, pointerEvents: 'none' }}>
            <span style={{ position: 'absolute', left: '50%', top: 0, width: 4, height: 8, marginLeft: -2, background: 'var(--text-heading)', outline: '1px solid var(--surface-card)' }} />
          </span>
        )}
      </span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 4, font: '800 14px/1.2 var(--font-text)', color: 'var(--text-heading)', textAlign: 'center' }}>
        {name}
      </span>
      {nys && <span className="do-pill" style={{ background: 'var(--do-nys-bg)', color: 'var(--do-nys)', fontWeight: 800 }}>NYS</span>}
      {p && !nys && (
        <span className="do-pill" style={{ background: ahead ? 'var(--do-clo-bg)' : 'var(--do-red-bg)', color: ahead ? 'var(--do-clo)' : 'var(--do-red)', fontWeight: 800 }}>
          <Icon name={ahead ? 'arrow-up' : 'arrow-down'} size={12} strokeWidth={2.5} />{signedH(p.diff_h)} {ahead ? 'ahead' : 'delay'}
        </span>
      )}
      <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, font: '500 11px/1.25 var(--font-mono)', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
        {span && <span>{span}</span>}
        {p && est > 0 && <span>{f2(p.actual_remain_h)}h left / {f2(est)}h</span>}
      </span>
    </button>
  );
}
