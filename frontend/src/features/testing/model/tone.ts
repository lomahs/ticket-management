/**
 * Colours of a result status, from its `tone` in the result-status setting. The status label is always shown with the colour,
 * so the colour never carries the meaning alone.
 */
function resultTone(name: string) {
  return { fg: `var(--tr-${name})`, bg: `var(--tr-${name}-bg)`, fill: `var(--tr-${name}-fill)` };
}

const TONES: Record<string, ReturnType<typeof resultTone>> = {
  success: resultTone('success'),
  danger: resultTone('danger'),
  warn: resultTone('warn'),
  info: resultTone('info'),
  neutral: resultTone('neutral'),
  muted: resultTone('neutral'),
};

export const toneOf = (tone: string | null | undefined) => TONES[tone ?? ''] ?? TONES.neutral;

/** "[BookUI][LocalTask] ITA Create test case" → "ITA Create test case": the bracketed prefixes name the anken, not the Task. */
export const taskLabel = (task: string) => task.replace(/^(\s*\[[^\]]*\])+\s*/, '') || task;

/** How a linked function is named: "ITA Create test case › Login". */
export const functionLabel = (task: string, fn: string) => `${taskLabel(task)} › ${fn}`;

/** The statuses of the result-status setting (the stored JSON text), in its order. */
export interface StatusDef {
  key: string; label: string; tone: string; empty?: boolean; remaining?: boolean; executed?: boolean; issue?: boolean; derive?: { from: string } | null;
}

/**
 * The Cancel statuses, which Clear results always keeps (2026-12-20): an issue neither executed nor remaining (Cancel), and a
 * status derived from one (OOS: a Cancel without a PIC). Same rule as the server's.
 */
export function cancelKeys(statuses: StatusDef[]): Set<string> {
  const cancel = (s?: StatusDef) => !!s && !!s.issue && !s.executed && !s.remaining;
  const byKey = new Map(statuses.map((s) => [s.key, s]));
  return new Set(statuses.filter((s) => cancel(s.derive ? byKey.get(s.derive.from) : s)).map((s) => s.key));
}
export function statusesOf(resultStatusJson: string | undefined): StatusDef[] {
  try {
    const parsed = JSON.parse(resultStatusJson ?? '{}') as { statuses?: StatusDef[] };
    return parsed.statuses ?? [];
  } catch {
    return [];
  }
}
