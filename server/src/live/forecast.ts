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

const sameWindow = (a: { resetsAt: number }, b: { resetsAt: number }) => Math.abs(a.resetsAt - b.resetsAt) < SAME_RESET_MS;

/**
 * Within one window the used % only grows. Every Claude Code session writes limits.json from its own last API reply,
 * so an idle session reports an old, lower % of the same window: drop a reading lower than an earlier one of its window.
 */
export function rising(samples: LimitSample[]): LimitSample[] {
  const sorted = [...samples].sort((a, b) => a.ts - b.ts);
  return sorted.filter((p, i) => !sorted.slice(0, i).some(q => sameWindow(q, p) && q.usedPct > p.usedPct));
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
