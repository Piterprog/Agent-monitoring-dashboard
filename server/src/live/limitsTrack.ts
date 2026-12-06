import type { Limits, LimitWindow } from '@av/shared';
import type { Repo } from '../db/repo.js';
import { bestReading, earlyReset, forecast, sinceReset } from './forecast.js';
import { dueWarnings } from './limitWarnings.js';

const WINDOW_MS: Record<LimitWindow, number> = { fiveHour: 5 * 3_600_000, sevenDay: 7 * 24 * 3_600_000 };

/**
 * Stores what changed in a fresh limits reading and attaches the forecast for each window.
 * warn: the plan has limits (a subscription). An API key pays per token — no warning is created or delivered.
 */
export function trackLimits(repo: Repo, l: Limits | null, now: number, o: { warn: boolean } = { warn: true }): Limits | null {
  if (!l) return null;
  const out: Limits = { ...l };
  const fc: NonNullable<Limits['forecast']> = {};
  for (const w of ['fiveHour', 'sevenDay'] as LimitWindow[]) {
    const raw = l[w];
    if (!raw) continue;
    if (!l.stale) repo.addLimitSample({ ts: l.ts, window: w, usedPct: raw.usedPct, resetsAt: raw.resetsAt });
    // limits.json is written by whichever session spoke last: an idle one reports an old, lower % (or the previous window)
    const all = repo.limitSamples(w, now - WINDOW_MS[w]);
    // reset early: only what came after it counts — also when the newest reading itself is an idle session's old value
    const r = earlyReset(all, raw), pool = sinceReset(all, raw, r);
    const after = r ? pool.filter(x => x.resetsAt === raw.resetsAt || Math.abs(x.resetsAt - raw.resetsAt) < 5 * 60_000).sort((a, b) => b.ts - a.ts)[0] : undefined;
    const start = r && raw.usedPct >= r.fromPct - 5 && after ? { usedPct: after.usedPct, resetsAt: after.resetsAt } : raw;
    const cur = bestReading(pool, start, now);
    out[w] = cur;
    if (r && cur.resetsAt === raw.resetsAt) (out.earlyReset ??= {})[w] = r;
    fc[w] = forecast(sinceReset(repo.limitSamples(w, now - 30 * 60_000), raw, r), cur, now, w);
  }
  if (Object.keys(fc).length) out.forecast = fc;
  if (!o.warn) return out;
  for (const w of dueWarnings(out, now)) repo.addWarning(w, now);
  // after an early reset, the 80 % / 95 % warnings of that window were about the old count
  const passed = (w: { window: LimitWindow; kind: string; resetsAt: number }) => {
    const cur = out[w.window];
    if (!out.earlyReset?.[w.window] || !cur || Math.abs(cur.resetsAt - w.resetsAt) >= 5 * 60_000) return false;
    return (w.kind === 'p80' && cur.usedPct < 80) || (w.kind === 'p95' && cur.usedPct < 95);
  };
  const active = repo.activeWarnings(now).filter(w => !passed(w));
  if (active.length) out.warnings = active;
  return out;
}
