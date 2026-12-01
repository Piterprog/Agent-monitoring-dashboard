import type { Limits, LimitWindow } from '@av/shared';
import type { Repo } from '../db/repo.js';
import { bestReading, forecast } from './forecast.js';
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
    const cur = bestReading(repo.limitSamples(w, now - WINDOW_MS[w]), raw, now);
    out[w] = cur;
    fc[w] = forecast(repo.limitSamples(w, now - 30 * 60_000), cur, now, w);
  }
  if (Object.keys(fc).length) out.forecast = fc;
  if (!o.warn) return out;
  for (const w of dueWarnings(out, now)) repo.addWarning(w, now);
  const active = repo.activeWarnings(now);
  if (active.length) out.warnings = active;
  return out;
}
