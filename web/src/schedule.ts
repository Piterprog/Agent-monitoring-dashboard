import type { ScheduleInfo } from '@av/shared';
import { duration, fmtWhen } from './format';

const MIN = 60_000;
/** how far ahead (and back) a cron is searched, in minutes: a weekly job is found, a yearly one is not */
const SPAN = 8 * 24 * 60;

/** One cron field as a set of allowed values (`*`, `5`, `1-5`, `*\/15`, `1,3,5`, `9-17/2`), or null when it is not a cron field. */
function field(f: string, lo: number, hi: number): Set<number> | null {
  const out = new Set<number>();
  for (const part of f.split(',')) {
    const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part);
    if (!m) return null;
    const step = m[2] ? Number(m[2]) : 1;
    let [a, b] = m[1] === '*' ? [lo, hi] : m[1].split('-').map(Number) as [number, number?];
    if (b === undefined) b = m[2] ? hi : a;
    if (step < 1 || a < lo || b > hi || a > b) return null;
    for (let v = a; v <= b; v += step) out.add(v);
  }
  return out;
}

type Cron = { min: Set<number>; hour: Set<number>; dom: Set<number>; mon: Set<number>; dow: Set<number>; anyDom: boolean; anyDow: boolean };
const cache = new Map<string, Cron | null>();
function parse(cron: string): Cron | null {
  if (cache.has(cron)) return cache.get(cron)!;
  const f = cron.trim().split(/\s+/);
  let c: Cron | null = null;
  if (f.length === 5) {
    const [min, hour, dom, mon, dow] = [field(f[0], 0, 59), field(f[1], 0, 23), field(f[2], 1, 31), field(f[3], 1, 12), field(f[4], 0, 7)];
    if (min && hour && dom && mon && dow) { if (dow.has(7)) dow.add(0); c = { min, hour, dom, mon, dow, anyDom: f[2] === '*', anyDow: f[4] === '*' }; }
  }
  cache.set(cron, c);
  return c;
}

/** Does a cron (5 fields, local time, as Claude Code's CronCreate takes it) fire in this minute? */
export function cronMatches(cron: string, d: Date): boolean {
  const c = parse(cron); if (!c) return false;
  if (!c.min.has(d.getMinutes()) || !c.hour.has(d.getHours()) || !c.mon.has(d.getMonth() + 1)) return false;
  const dom = c.dom.has(d.getDate()), dow = c.dow.has(d.getDay());
  // standard cron: when both day fields are restricted, either one is enough
  return c.anyDom || c.anyDow ? dom && dow : dom || dow;
}

/** When a job runs next. A recurring job: its next cron time after now, shifted by the fixed offset Claude Code gave its first run
 *  (it spreads jobs: a `*\/30` job may run at :10:47 and :40:47). A /loop wake-up or a one-shot job: the time Claude Code said. */
export function nextRun(j: ScheduleInfo, now: number): number | undefined {
  if (j.via === 'loop' || !j.recurring) return j.nextAt;
  // the first run not done yet: the time Claude Code announced
  if (!j.fires && j.firstAt && j.firstAt > now) return j.firstAt;
  // after two runs: the rhythm Claude Code really keeps (it runs a little early each time, so the cron drifts); a late run is due for one gap, then a missed run moves on a step
  if (j.lastFireAt && j.gapMs && j.gapMs >= 30_000) {
    let t = j.lastFireAt + j.gapMs;
    // late, not missed: Claude Code runs it once the session is free — "due" until a whole gap has passed
    if (t <= now && now - t < j.gapMs) return t;
    if (t <= now) t += Math.ceil((now - t) / j.gapMs) * j.gapMs;
    if (t <= now) t += j.gapMs;
    return t;
  }
  if (!j.cron || !parse(j.cron)) return undefined;
  let offset = 0;
  if (j.firstAt) {
    const first = Math.floor(j.firstAt / MIN) * MIN;
    for (let t = first, i = 0; i < SPAN; t -= MIN, i++) if (cronMatches(j.cron, new Date(t))) { offset = j.firstAt - t; break; }
  }
  for (let t = Math.floor((now - offset) / MIN) * MIN, i = 0; i < SPAN; t += MIN, i++) if (t + offset > now && cronMatches(j.cron, new Date(t))) return t + offset;
  return undefined;
}

/** What a job is, in Claude Code's own words when it gave them ("Every 5 minutes"), else its cron. */
export function scheduleWhat(j: ScheduleInfo): string {
  if (j.via === 'loop') return '/loop';
  return j.human ?? (j.cron ? `cron ${j.cron}` : 'Scheduled');
}

/** "09:20 · in 3m", "Dec 4, 09:00 · in 23h 43m"; "due now" once its time has passed (the run is starting). */
export function nextText(t: number, now: number): string {
  if (t <= now) return 'due now';
  return `${fmtWhen(t, now)} · in ${duration(t - now)}`;
}

/** The card's line: one job in words with its next run, or how many there are and the soonest run. */
export function schedulesLine(list: ScheduleInfo[] | undefined, now: number): { text: string; chip: string; soonest?: number } | null {
  if (!list?.length) return null;
  const runs = list.map(j => nextRun(j, now)).filter((t): t is number => t !== undefined);
  const soonest = runs.length ? Math.min(...runs) : undefined;
  const head = list.length === 1 ? scheduleWhat(list[0]) : `${list.length} scheduled tasks`;
  // the card's chip: the next run's clock time (and how many jobs, when more than one)
  const when = soonest === undefined ? 'scheduled' : soonest <= now ? 'due now' : fmtWhen(soonest, now);
  const chip = `⏱ ${list.length > 1 ? `${list.length} · ` : ''}${when}`;
  return { text: soonest !== undefined ? `${head} · next ${nextText(soonest, now)}` : head, chip, ...(soonest !== undefined ? { soonest } : {}) };
}

/** Every job in full, for a tooltip: what, the next run, how often it ran, why (a /loop) and the prompt each run sends. */
export function schedulesTip(list: ScheduleInfo[], now: number): string {
  return list.map(j => {
    const next = nextRun(j, now);
    const head = [scheduleWhat(j), next !== undefined ? `next ${nextText(next, now)}` : null,
      j.fires ? `ran ${j.fires} time${j.fires === 1 ? '' : 's'}${j.lastFireAt ? ` (last ${fmtWhen(j.lastFireAt, now)})` : ''}` : 'not run yet'].filter(Boolean).join(' · ');
    return [head, j.reason ? `Why: ${j.reason}` : null, j.prompt ? `“${j.prompt.length > 300 ? j.prompt.slice(0, 300) + '…' : j.prompt}”` : null].filter(Boolean).join('\n');
  }).join('\n\n') + '\n\nRuns on its own while this session stays open.';
}
