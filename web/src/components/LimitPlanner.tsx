import type { Forecast, Limits } from '@av/shared';
import { when } from './LimitsBar';
import { fmtDay, fmtWhen, usd } from '../format';

export interface WindowUser { id: string; name: string; startedAt?: number; costUsd: number }
type Win = { usedPct: number; resetsAt: number };

const H = 3_600_000, DAY = 24 * H;
const pctText = (v: number) => (v < 10 ? String(Math.round(v * 10) / 10) : String(Math.round(v)));

/**
 * The weekly planner, in words: where the current pace (the forecast the bars use) ends up by the reset,
 * and how much of the limit is left per day to stay under 100%.
 */
export function planLines(w: Win, f: Forecast | undefined, now: number): { pace: string; perDay: string | null } {
  if (w.usedPct >= 100) return { pace: 'Limit reached — until the reset', perDay: null };
  const reset = when(w.resetsAt, now);
  let pace: string;
  if (!f || 'insufficient' in f) pace = 'Not enough data yet for a pace';
  else if (f.beforeReset && f.runsOutAt) pace = `At this pace it runs out ≈${when(f.runsOutAt, now)} — before the ${reset} reset`;
  // the same projection as the bar; never 100% here (that is the "runs out" case)
  else pace = `At this pace you'll be at ≈${Math.min(99, Math.round(w.usedPct + (f.ratePctPerHour * (w.resetsAt - now)) / H))}% by the ${reset} reset`;
  const left = 100 - w.usedPct, daysLeft = (w.resetsAt - now) / DAY;
  const perDay = daysLeft >= 1 ? `≈${pctText(left / daysLeft)}% a day left to stay under 100%`
    : `${pctText(left)}% left for the last ${Math.max(1, Math.round((w.resetsAt - now) / H))}h`;
  return { pace, perDay };
}

const share = (c: number, total: number) => `${Math.round((c / total) * 100)}%`;

/** A short tag for names that repeat in the list: the start day ("Nov 30"); the day and time when that repeats too; else a short id. */
export function userTags(users: WindowUser[], now: number): Map<string, string | undefined> {
  const byName = new Map<string, WindowUser[]>();
  for (const u of users) byName.set(u.name, [...(byName.get(u.name) ?? []), u]);
  const out = new Map<string, string | undefined>();
  for (const group of byName.values()) {
    const days = group.map(u => (u.startedAt ? fmtDay(u.startedAt, now) : null));
    group.forEach((u, i) => out.set(u.id, group.length < 2 ? undefined
      : !u.startedAt ? '#' + u.id.slice(0, 6)
      : days.filter(d => d === days[i]).length === 1 ? days[i]! : fmtWhen(u.startedAt, now, true)));
  }
  return out;
}

function Name({ u, onOpen }: { u: WindowUser; onOpen?: (id: string) => void }) {
  return onOpen ? <button className="linkbtn lp-n" title={`Open this session — ${u.name}`} aria-label={u.name} onClick={() => onOpen(u.id)}>{u.name}</button> : <span className="lp-n" title={u.name}>{u.name}</span>;
}

/**
 * The right column of Plan & limits (plans with limits only): what is left per day this week (the pace sentence itself
 * is under the weekly bar), and the sessions that used the current windows most — their share of the API-equivalent $
 * this dashboard saw since each window started. showCost false (a plan, $ hidden): the share only, never the $.
 */
export function LimitPlanner({ limits, windowTop, windowCost, now = Date.now(), onOpenSession, showCost = true }: {
  limits: Limits; windowTop?: { fiveHour?: WindowUser[]; sevenDay?: WindowUser[] }; windowCost?: { fiveHour?: number; sevenDay?: number }; now?: number; onOpenSession?: (id: string) => void; showCost?: boolean;
}) {
  const w = limits.sevenDay;
  if (!w || w.resetsAt <= now) return null;
  const p = planLines(w, limits.forecast?.sevenDay, now);
  const week = windowTop?.sevenDay ?? [], weekCost = windowCost?.sevenDay ?? 0;
  const tags = userTags(week, now);
  const five = windowTop?.fiveHour?.[0], fiveCost = windowCost?.fiveHour ?? 0;
  const fiveOk = limits.fiveHour && limits.fiveHour.resetsAt > now && five && fiveCost > 0;
  return (
    <section className="lplan" aria-label="Weekly limit planner">
      <h5>This week</h5>
      {p.perDay && <div className="lp-head">{p.perDay}</div>}
      {week.length > 0 && weekCost > 0 && <div className="lp-sec">
        <div className="lp-h" title={showCost ? 'API-equivalent $ of the Claude Code work this dashboard sees since the weekly window started (claude.ai and Desktop use the limit too, but are not here)' : 'Share of usage since the weekly window started: each session’s part of the Claude Code work this dashboard sees, weighted by API prices (claude.ai and Desktop use the limit too, but are not here)'}>Biggest users this week</div>
        <ol className="lp-users">{week.map(u => { const t = tags.get(u.id); return <li key={u.id}><span className="lp-nm"><Name u={u} onOpen={onOpenSession} />{t && <span className="lp-tag mono" title={u.startedAt ? `started ${fmtWhen(u.startedAt, now, true)}` : `session ${u.id}`}>{t}</span>}</span><span className="lp-v mono">{share(u.costUsd, weekCost)}{showCost ? ` · ${usd(u.costUsd)}` : ''}</span></li>; })}</ol>
      </div>}
      {fiveOk && <div className="lp-5h">This 5-hour window: top <Name u={five} onOpen={onOpenSession} /> {share(five.costUsd, fiveCost)}</div>}
    </section>
  );
}
