/**
 * Colours of a result status, from its `tone` in the result-status setting. The status label is always shown with the colour,
 * so the colour never carries the meaning alone.
 */
const TONES: Record<string, { bg: string; fg: string }> = {
  success: { bg: 'var(--hl-ok)', fg: 'var(--hl-ok-fg)' },
  danger: { bg: 'var(--hl-red)', fg: 'var(--hl-red-fg)' },
  warn: { bg: 'var(--hl-amber)', fg: 'var(--hl-amber-fg)' },
  neutral: { bg: 'var(--surface-hover)', fg: 'var(--text-heading)' },
  muted: { bg: 'var(--surface-hover)', fg: 'var(--text-muted)' },
};

export const toneOf = (tone: string | null | undefined) => TONES[tone ?? ''] ?? TONES.neutral;

/** "[BookUI][LocalTask] ITA Create test case" → "ITA Create test case": the bracketed prefixes name the anken, not the Task. */
export const taskLabel = (task: string) => task.replace(/^(\s*\[[^\]]*\])+\s*/, '') || task;

/** How a linked function is named: "ITA Create test case › Login". */
export const functionLabel = (task: string, fn: string) => `${taskLabel(task)} › ${fn}`;

/** The statuses of the result-status setting (the stored JSON text), in its order. */
export interface StatusDef { key: string; label: string; tone: string; empty?: boolean; remaining?: boolean; executed?: boolean; issue?: boolean }
export function statusesOf(resultStatusJson: string | undefined): StatusDef[] {
  try {
    const parsed = JSON.parse(resultStatusJson ?? '{}') as { statuses?: StatusDef[] };
    return parsed.statuses ?? [];
  } catch {
    return [];
  }
}
