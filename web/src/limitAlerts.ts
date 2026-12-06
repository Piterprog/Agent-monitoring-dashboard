import type { LimitWarning } from '@av/shared';
import { pctShown, when } from './components/LimitsBar';

const NAME = { fiveHour: '5-hour session limit', sevenDay: 'Weekly limit (all models)' } as const;

/** The words of a limit warning (notification title + body, and the in-app line). */
export function warningText(w: LimitWarning, now: number): { title: string; body: string } {
  const name = NAME[w.window], pct = pctShown(w.usedPct);
  // times on another day carry the weekday: a weekly reset is days away
  const at = (t: number) => when(t, now);
  if (w.kind === 'reset') return { title: `${name} was reset early — now ${pct}% used`, body: `next reset ${at(w.resetsAt)} · Agent Monitor` };
  const title = w.kind === 'early' && w.runsOutAt ? `${name} runs out ≈${at(w.runsOutAt)}, before the ${at(w.resetsAt)} reset`
    : w.usedPct >= 100 ? `${name} used up` : w.kind === 'p95' ? `${name} at ${pct}% — almost out` : `${name} at ${pct}%`;
  return { title, body: `resets ${at(w.resetsAt)} · Agent Monitor` };
}

const SEVERITY: Record<LimitWarning['kind'], number> = { reset: 0, p80: 1, early: 2, p95: 3 };

/** Show each pending warning once (this tab) and tell the server it was shown, so other tabs skip it.
 *  A jump (e.g. a first reading at 96%) brings several new warnings for one window at once: only the most
 *  severe is shown (p95 > early > p80); the lesser ones are acknowledged silently, but only if it really was shown. */
export function deliverWarnings(ws: LimitWarning[], o: { notify: (t: { title: string; body: string }, w: LimitWarning) => boolean | void; ack: (key: string) => void; enabled: boolean; seen: Set<string>; now: number }): void {
  if (!o.enabled) return;
  const byWindow = new Map<LimitWarning['window'], LimitWarning[]>();
  for (const w of ws) {
    if (o.seen.has(w.key) || w.shownAt) continue; // another tab (or an earlier visit) showed it
    if (w.resetsAt <= o.now) continue; // that window already reset
    o.seen.add(w.key);
    // good news is its own message: never folded into (or hidden by) a warning of the same window
    if (w.kind === 'reset') { if (o.notify(warningText(w, o.now), w) !== false) o.ack(w.key); continue; }
    const list = byWindow.get(w.window);
    if (list) list.push(w); else byWindow.set(w.window, [w]);
  }
  for (const list of byWindow.values()) {
    const top = list.reduce((a, b) => (SEVERITY[b.kind] > SEVERITY[a.kind] ? b : a));
    // acknowledge only what was really shown: otherwise another tab or a later visit can still show it
    if (o.notify(warningText(top, o.now), top) === false) continue;
    o.ack(top.key);
    for (const w of list) if (w !== top) o.ack(w.key);
  }
}

const DISMISS = (key: string) => `av-limit-dismissed:${key}`;
export function isDismissed(key: string): boolean { try { return localStorage.getItem(DISMISS(key)) === '1'; } catch { return false; } }
export function dismiss(key: string): void { try { localStorage.setItem(DISMISS(key), '1'); } catch { /* private mode: hides for this view only */ } }
