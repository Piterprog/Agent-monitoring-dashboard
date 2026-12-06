import type { Forecast, Limits } from '@av/shared';

export const clock = (t: number) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();
/** Clock time, with the weekday in front when it is not today: "16:40", "Wed 07:13". */
export const when = (t: number, now = Date.now()) => sameDay(t, now) ? clock(t) : `${new Date(t).toLocaleDateString('en-GB', { weekday: 'short' })} ${clock(t)}`;
const inFor = (ms: number) => { const m = Math.max(0, Math.round(ms / 60_000)), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60; return d ? `${d}d ${h}h` : h ? `${h}h ${mm}m` : `${mm}m`; };

/** The % as shown: rounded down, so it never reads 80% / 95% / 100% before the warnings (which use the exact value) do. */
export const pctShown = (usedPct: number) => Math.floor(usedPct + 1e-9);
/** Hour and minutes the way Claude Code's /usage writes them: "13:30", "3:00". */
const hm = (t: number) => { const d = new Date(t); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };
/**
 * The reset as Claude Code's /usage says it: the session row only the time ("Resets 13:30", the weekday in front when it is
 * not today); week rows always with the date ("Resets Dec 4, 3:00").
 */
export function resetLabel(t: number, week: boolean, now = Date.now()): string {
  if (week) return `Resets ${new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${hm(t)}`;
  return `Resets ${sameDay(t, now) ? hm(t) : `${new Date(t).toLocaleDateString('en-GB', { weekday: 'short' })} ${hm(t)}`}`;
}

/** One row of the limits block, as Claude Code's /usage lists them. */
export interface LimitRow {
  key: string;
  title: string;
  window: { usedPct: number; resetsAt: number };
  /** a weekly window: the reset always shows the date */
  week: boolean;
  lengthMs: number;
  /** only the 5-hour and the all-models week have a forecast */
  forecast?: Forecast;
}
const H5 = 5 * 3_600_000, WEEK = 7 * 86_400_000;
/**
 * The rows Claude Code's /usage shows, in its order and with its names: "Current session", "Current week (all models)",
 * "Current week (Sonnet only)", then one "Current week (<model>)" per model-scoped limit. Only rows with data.
 */
export function limitRows(l: Limits): LimitRow[] {
  const rows: LimitRow[] = [];
  if (l.fiveHour) rows.push({ key: 'fiveHour', title: 'Current session', window: l.fiveHour, week: false, lengthMs: l.earlyReset?.fiveHour && l.fiveHour.resetsAt - l.earlyReset.fiveHour.at < H5 ? l.fiveHour.resetsAt - l.earlyReset.fiveHour.at : H5, ...(l.forecast?.fiveHour ? { forecast: l.forecast.fiveHour } : {}) });
  const er = l.earlyReset;
  const len = (w: 'fiveHour' | 'sevenDay', resetsAt: number, full: number) => { const r = er?.[w]; return r && resetsAt - r.at < full ? resetsAt - r.at : full; };
  if (l.sevenDay) rows.push({ key: 'sevenDay', title: 'Current week (all models)', window: l.sevenDay, week: true, lengthMs: len('sevenDay', l.sevenDay.resetsAt, WEEK), ...(l.forecast?.sevenDay ? { forecast: l.forecast.sevenDay } : {}) });
  if (l.sevenDaySonnet) rows.push({ key: 'sevenDaySonnet', title: 'Current week (Sonnet only)', window: l.sevenDaySonnet, week: true, lengthMs: WEEK });
  // the older Opus-only field, unless a model-scoped limit already names Opus
  if (l.sevenDayOpus && !l.modelScoped?.some(m => /opus/i.test(m.name))) rows.push({ key: 'sevenDayOpus', title: 'Current week (Opus only)', window: l.sevenDayOpus, week: true, lengthMs: WEEK });
  for (const m of l.modelScoped ?? []) rows.push({ key: `model:${m.name}`, title: `Current week (${m.name})`, window: { usedPct: m.usedPct, resetsAt: m.resetsAt }, week: true, lengthMs: WEEK });
  return rows;
}

const usd = (n: number) => '$' + (n >= 999.995 ? Math.round(n).toLocaleString('en-US') : n.toFixed(2));

/** The tooltip of a limit's %: what 1% of it cost at API prices this window (costUsd = the window's API-equivalent $); none under 1% or without $. */
export function pctCostTip(costUsd: number | undefined, usedPct: number): string | undefined {
  const perPct = costUsd && costUsd > 0 && usedPct >= 1 ? costUsd / usedPct : null;
  return perPct !== null ? `${usd(costUsd!)} at API prices in Claude Code this window ≈ ${usd(perPct)} per 1%.\nAPI-equivalent dollars of the Claude Code work this dashboard sees since the window started. The % also counts claude.ai and Desktop, so this is an upper bound per 1%.` : undefined;
}

/**
 * One limit window as Claude Code reports it: used %, reset time, and when it runs out at the current pace — one meta line.
 * lengthMs: the window's length (5 h / 7 days) — adds a marker for how much of it has passed; the detail (and what is
 *   left per day) is the bar's tooltip.
 * costUsd: API-equivalent $ of this machine's Claude Code work since the window started — what 1% of the limit cost,
 *   as the tooltip of the % figure.
 * info: what the label means, as a focusable ⓘ tooltip next to it.
 * week: the reset always shows the date (Claude Code's week rows); default: a window longer than a day.
 */
export function LimitsBar({ label, info, window: w, forecast, now = Date.now(), lengthMs, costUsd, week }: { label: string; info?: string; window: { usedPct: number; resetsAt: number }; forecast?: Forecast; now?: number; lengthMs?: number; costUsd?: number; week?: boolean }) {
  const head = <span className="lb-lw"><span className="lb-l">{label}</span>{info && <span className="lb-info" tabIndex={0} role="img" aria-label={info} title={info}>ⓘ</span>}</span>;
  if (w.resetsAt <= now) return (
    <div className="limbar"><div className="lb-top">{head}<b className="lb-pct">—</b></div>
      <div className="lb-sub">reset — waiting for a new reading from Claude Code</div></div>);
  const pct = pctShown(w.usedPct), tone = w.usedPct >= 95 ? 'hot' : w.usedPct >= 80 ? 'warn' : '';
  const full = w.usedPct >= 100;
  // where the window ends up at this pace (never shown as 100%: that is the "runs out" case)
  const atReset = forecast && !('insufficient' in forecast) && forecast.ratePctPerHour > 0
    ? Math.min(99, Math.round(w.usedPct + (forecast.ratePctPerHour * (w.resetsAt - now)) / 3_600_000)) : null;
  const fc = full ? 'limit reached — until the reset' : !forecast ? null : 'insufficient' in forecast ? 'not enough data yet'
    : forecast.beforeReset && forecast.runsOutAt ? `runs out ≈${when(forecast.runsOutAt, now)} — before the reset`
    : `lasts until the reset${atReset !== null && atReset > pct ? ` (≈${atReset}%)` : ''}`;
  // red only when it matters: from 50% used (where the "runs out before the reset" warning starts) or ≤ 24 h before
  // running out; earlier it is an amber heads-up — the pace can still change
  const outSoon = !full && forecast && !('insufficient' in forecast) && forecast.beforeReset && forecast.runsOutAt
    ? (w.usedPct >= 50 || forecast.runsOutAt - now <= 86_400_000 ? 'bad' : 'note') : '';
  const fcTone = full ? 'bad' : outSoon;
  const gone = lengthMs ? Math.min(100, Math.max(0, Math.round((1 - (w.resetsAt - now) / lengthMs) * 100))) : null;
  const daysLeft = (w.resetsAt - now) / 86_400_000;
  const left = Math.max(0, 100 - w.usedPct);
  const perDay = lengthMs && lengthMs > 86_400_000 && daysLeft >= 1 && !full ? ` · ${Math.round(left)}% left ≈ ${Math.round(left / daysLeft)}% a day` : '';
  const barTip = gone !== null ? `${gone}% of the window gone, ${pct}% used${perDay}.\nThe marker is how much of the window has passed: a fill past it uses the limit faster than an even pace.` : undefined;
  const pctTip = pctCostTip(costUsd, w.usedPct);
  return (
    <div className={`limbar ${tone}`}>
      <div className="lb-top">{head}<b className={`lb-pct${pctTip ? ' lb-tip' : ''}`} {...(pctTip ? { tabIndex: 0, title: pctTip } : {})}>{pct}% used</b></div>
      <div className={`lbar${barTip ? ' lb-tip' : ''}`} style={{ position: 'relative' }} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}
        {...(barTip ? { tabIndex: 0, title: barTip, 'aria-valuetext': `${pct}% used, ${gone}% of the window gone` } : {})}><div style={{ width: `${Math.min(100, w.usedPct)}%` }} />
        {gone !== null && <span className="lb-now" aria-hidden="true" style={{ position: 'absolute', top: 0, bottom: 0, left: `${gone}%`, width: 2, marginLeft: -1, background: 'var(--txt)', opacity: 0.55 }} />}</div>
      <div className="lb-sub">{resetLabel(w.resetsAt, week ?? (!!lengthMs && lengthMs > 86_400_000), now)} (in {inFor(w.resetsAt - now)}){fc ? <> · <span className={`lb-fc ${fcTone}`}>{fc}</span></> : null}</div>
    </div>
  );
}

export const limitsAge = (ts: number, now = Date.now()) => `updated ${inFor(now - ts)} ago — open a Claude Code session to refresh`;
