import type { Forecast, LimitSample, LimitWindow } from '@av/shared';

const RECENT_MS = 30 * 60_000, MIN_SPAN_MS = 5 * 60_000, SAME_RESET_MS = 5 * 60_000, H = 3_600_000;
const WINDOW_LEN: Record<LimitWindow, number> = { fiveHour: 5 * H, sevenDay: 7 * 24 * H };
/** How long a window must have run before its average pace means anything. */
const MIN_ELAPSED: Record<LimitWindow, number> = { fiveHour: 10 * 60_000, sevenDay: H };

const result = (perMs: number, cur: { usedPct: number; resetsAt: number }, now: number): Forecast => {
  if (perMs <= 0) return { ratePctPerHour: 0, runsOutAt: null, beforeReset: false };
  const runsOutAt = now + Math.max(0, 100 - cur.usedPct) / perMs;
  // within 10 minutes of the reset it makes no practical difference: not "before the reset"
  return { ratePctPerHour: perMs * H, runsOutAt, beforeReset: runsOutAt < cur.resetsAt - 10 * 60_000 };
};

/** Average pace since the window started (resetsAt − window length). */
function average(cur: { usedPct: number; resetsAt: number }, now: number, w: LimitWindow): Forecast {
  const elapsed = now - (cur.resetsAt - WINDOW_LEN[w]);
  if (elapsed < MIN_ELAPSED[w]) return { insufficient: true };
  return result(cur.usedPct / elapsed, cur, now);
}

export const sameWindow = (a: { resetsAt: number }, b: { resetsAt: number }) => Math.abs(a.resetsAt - b.resetsAt) < SAME_RESET_MS;

/**
 * Within one window the used % only grows. Every Claude Code session writes limits.json from its own last API reply,
 * so an idle session reports an old, lower % of the same window: drop a reading lower than an earlier one of its window.
 */
export function rising(samples: LimitSample[]): LimitSample[] {
  const sorted = [...samples].sort((a, b) => a.ts - b.ts);
  return sorted.filter((p, i) => !sorted.slice(0, i).some(q => sameWindow(q, p) && q.usedPct > p.usedPct));
}

/**
 * A window reset before its time (it happens: Anthropic resets limits early now and then). Inside one window the %
 * only grows, so a drop from ≥ 20 % to ≤ 5 % is a reset — once a second reading confirms it (one low reading alone can
 * be an idle session of the previous window). Old values reported after it by idle sessions are no new peak.
 */
export function earlyReset(samples: LimitSample[], cur: { resetsAt: number }): { at: number; fromPct: number } | null {
  const pts = samples.filter(x => sameWindow(x, cur)).sort((a, b) => a.ts - b.ts);
  let peak = 0, found: { at: number; fromPct: number } | null = null;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    if (found && p.usedPct >= found.fromPct - 5) continue; // an idle session's value from before the reset
    if (p.usedPct <= 5 && peak >= 20 && pts.slice(i + 1).some(q => q.usedPct <= Math.min(40, peak - 15))) { found = { at: p.ts, fromPct: peak }; peak = p.usedPct; continue; }
    peak = Math.max(peak, p.usedPct);
  }
  return found;
}

/** The readings that still count after an early reset: the other windows, and this one's since the reset (without old values). */
export function sinceReset(samples: LimitSample[], cur: { resetsAt: number }, r: { at: number; fromPct: number } | null): LimitSample[] {
  return r ? samples.filter(x => !sameWindow(x, cur) || (x.ts >= r.at && x.usedPct < r.fromPct - 5)) : samples;
}

/** The reading to show: the latest window that has not reset yet, at the highest % known for it (stale readings of other sessions lose). */
export function bestReading(samples: LimitSample[], cur: { usedPct: number; resetsAt: number }, now: number): { usedPct: number; resetsAt: number } {
  const live = samples.filter(x => x.resetsAt > now);
  if (cur.resetsAt > now) live.push({ ts: now, window: 'fiveHour', ...cur });
  if (!live.length) return cur;
  const latest = Math.max(...live.map(x => x.resetsAt));
  const top = live.filter(x => latest - x.resetsAt < SAME_RESET_MS).reduce((a, b) => (b.usedPct > a.usedPct ? b : a));
  return sameWindow(top, cur) && top.usedPct <= cur.usedPct ? cur : { usedPct: top.usedPct, resetsAt: top.resetsAt };
}

/** Least-squares slope of used % over the last 30 min of this window, or null when there is too little data. */
function recentSlope(samples: LimitSample[], cur: { usedPct: number; resetsAt: number }, now: number, w: LimitWindow, span_ = RECENT_MS): number | null {
  const pts = rising(samples.filter(x => sameWindow(x, cur) && now - x.ts <= span_ && x.ts <= now && x.usedPct <= cur.usedPct));
  if (!pts.some(p => p.ts === now)) pts.push({ ts: now, window: w, usedPct: cur.usedPct, resetsAt: cur.resetsAt });
  const xs = pts.map(p => p.ts), span = Math.max(...xs) - Math.min(...xs);
  if (pts.length < 2 || span < MIN_SPAN_MS) return null;
  const n = pts.length, mx = xs.reduce((a, b) => a + b, 0) / n, my = pts.reduce((a, p) => a + p.usedPct, 0) / n;
  const num = pts.reduce((a, p) => a + (p.ts - mx) * (p.usedPct - my), 0), den = pts.reduce((a, p) => a + (p.ts - mx) ** 2, 0);
  return den ? num / den : 0;
}

/**
 * When a limit runs out at the current pace.
 * Weekly: the average since the window started — people don't work around the clock, so a recent burst
 * projected 24/7 would be far too pessimistic. 5-hour: the recent 30-min slope (reacts to bursts),
 * falling back to the average since the window started when there are too few samples.
 */
export function forecast(samples: LimitSample[], cur: { usedPct: number; resetsAt: number }, now: number, w: LimitWindow): Forecast {
  const f = w === 'sevenDay' ? average(cur, now, w) : (() => { const slope = recentSlope(samples, cur, now, w); return slope === null ? average(cur, now, w) : result(slope, cur, now); })();
  if ('insufficient' in f || f.runsOutAt === null) return f;
  // an honest spread: the earliest and latest run-out of the other reasonable paces (5-hour: 15 / 30 / 60 min; weekly: the last day vs the whole window)
  const paces = w === 'sevenDay'
    ? [lastDayPace(samples, cur, now)]
    : [recentSlope(samples, cur, now, w, 15 * 60_000), recentSlope(samples, cur, now, w, 60 * 60_000)];
  const outs = [f.runsOutAt, ...paces.filter((p): p is number => p !== null && p > 0).map(p => now + Math.max(0, 100 - cur.usedPct) / p)];
  const early = Math.min(...outs), late = Math.max(...outs);
  return late - early >= 10 * 60_000 ? { ...f, range: { early, late } } : f;
}

/** The weekly pace over the last day: from the reading closest to 24 h ago in this window, or null. */
function lastDayPace(samples: LimitSample[], cur: { usedPct: number; resetsAt: number }, now: number): number | null {
  const old = rising(samples.filter(x => sameWindow(x, cur) && x.ts <= now - 20 * H)).at(-1);
  if (!old || now - old.ts < 6 * H) return null;
  return Math.max(0, cur.usedPct - old.usedPct) / (now - old.ts);
}
