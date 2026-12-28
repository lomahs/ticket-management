import type { Schemas } from '../../../shared/api/types';
import { Icon } from '../../../shared/ds';
import { toneOf } from '../model/tone';

/** A result status by its label, in its colour (the label carries the meaning; the colour only helps scan). */
export function StatusChip({ status, fallback }: { status: Schemas['Status'] | undefined; fallback: string }) {
  const t = toneOf(status?.tone);
  return <span className="tc-chip" style={{ background: t.bg, color: t.fg }}>{status?.label ?? fallback}</span>;
}

/** A pressable chip of a filter (statuses, scope groups): pressed shows the colour, unpressed an outline. */
export function FilterChip({ label, pressed, disabled, tone, onClick }: { label: string; pressed: boolean; disabled?: boolean; tone?: string; onClick: () => void }) {
  const t = toneOf(tone);
  return (
    <button type="button" aria-pressed={pressed} disabled={disabled} onClick={onClick} className="tc-filter"
      style={pressed ? { background: t.bg, color: disabled ? undefined : t.fg, borderColor: 'transparent' } : undefined}>
      {pressed && <Icon name="check" size={14} />}{label}
    </button>
  );
}
