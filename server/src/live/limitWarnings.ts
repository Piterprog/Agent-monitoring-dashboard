import type { Limits, LimitWarning, LimitWindow } from '@av/shared';

/** Warnings a fresh reading calls for: 80% / 95% used, and "runs out before the reset" from 50% on. Never on stale data. */
export function dueWarnings(l: Limits, _now: number): LimitWarning[] {
  if (l.stale) return [];
  const out: LimitWarning[] = [];
  for (const w of ['fiveHour', 'sevenDay'] as LimitWindow[]) {
    const cur = l[w];
    if (!cur) continue;
    const base = { window: w, usedPct: cur.usedPct, resetsAt: cur.resetsAt };
    const key = (kind: LimitWarning['kind']) => `${w}:${cur.resetsAt}:${kind}`;
    if (cur.usedPct >= 80) out.push({ key: key('p80'), kind: 'p80', ...base });
    if (cur.usedPct >= 95) out.push({ key: key('p95'), kind: 'p95', ...base });
    const f = l.forecast?.[w];
    if (f && !('insufficient' in f) && f.beforeReset && f.runsOutAt !== null && cur.usedPct >= 50)
      out.push({ key: key('early'), kind: 'early', ...base, runsOutAt: f.runsOutAt });
  }
  return out;
}
