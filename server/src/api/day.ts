import type { DaySession, DaySummary, DayUnfinished, LiveSession } from '@av/shared';
import type { Repo } from '../db/repo.js';
import { localDays, projectKey, TEMP_PROJECT } from './usage.js';

/** activity less than this far apart is one span of work */
const GAP = 90_000;
const H = 3_600_000;
const QUARTER = 15 * 60_000;

/** A request for a day that cannot be answered (bad date, in the future, older than the kept history): HTTP 400. */
export class DayError extends Error {}

export interface DayOpts {
  /** local calendar day YYYY-MM-DD (default: today) */
  date?: string;
  now: number;
  /** getTimezoneOffset minutes (used without a zone name) */
  tzOffsetMin: number;
  /** IANA zone name, e.g. Asia/Jerusalem */
  tz?: string;
  retentionDays: number;
  /** the live sessions (what is unfinished today) */
  live?: LiveSession[];
  /** on a subscription plan: limits are shown */
  onPlan: boolean;
  /** $ is real spend (API key) */
  perToken: boolean;
  /** $ is shown (default true): false on a plan unless Settings → Show API-equivalent cost */
  showCost?: boolean;
}

type Row = Record<string, any>;

/** The local hour (0–23) of a moment: every zone offset is a multiple of 15 minutes, so one lookup per quarter hour. */
function localHours(tz: string | undefined, tzOffsetMin: number) {
  let fmt: Intl.DateTimeFormat | null = null;
  if (tz) try { fmt = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }); } catch { fmt = null; }
  const memo = new Map<number, number>();
  return (ts: number): number => {
    if (!fmt) return new Date(ts - tzOffsetMin * 60_000).getUTCHours();
    const q = Math.floor(ts / QUARTER);
    let v = memo.get(q);
    if (v === undefined) { v = Number(fmt.formatToParts(q * QUARTER).find(p => p.type === 'hour')?.value ?? 0) % 24; memo.set(q, v); }
    return v;
  };
}

/** "alpha" for /w/alpha; temporary folders are one name */
function shortProject(cwd: string): string {
  const k = projectKey(cwd);
  return k === TEMP_PROJECT || k === '(unknown)' ? k : k.split('/').pop() || k;
}

const round = (x: number) => Math.round(x * 1e6) / 1e6;

/** "$4.20"; from $100 whole dollars */
export function dollars(x: number): string { return x >= 100 ? `$${Math.round(x).toLocaleString('en-US')}` : `$${x.toFixed(2)}`; }

/** "Today", or "Sun, Nov 29" for an earlier day (month first, like the app) */
export function dayLabel(date: string, today: boolean): string {
  if (today) return 'Today';
  return new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
}

/** The table the file-change tracking keeps (when present): its name, the column naming the file, whether calls carry a status
 *  (a failed or denied edit changed nothing). */
function fileChangeTable(repo: Repo): { table: string; file?: string; status: boolean } | null {
  const t = repo.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('file_changes', 'file_change', 'file_edits') ORDER BY name LIMIT 1").get() as Row | undefined;
  if (!t) return null;
  const cols = (repo.raw.prepare(`PRAGMA table_info(${t.name})`).all() as Row[]).map(c => String(c.name));
  if (!cols.includes('session_id') || !cols.includes('ts')) return null;
  return { table: String(t.name), file: ['path', 'file_path', 'file'].find(c => cols.includes(c)), status: cols.includes('status') };
}

/**
 * The review of one local calendar day: who worked (time = the sum of active spans, cut at local midnight), what it cost,
 * sub-agents run, edits (when file changes are recorded), what was left unfinished, the busiest hour, and plan limits.
 * Read-only.
 */
export function dayReport(repo: Repo, o: DayOpts): DaySummary {
  const { dayOf, midnight } = localDays(o.tz, o.tzOffsetMin);
  const todayDate = dayOf(o.now);
  const oldest = dayOf(midnight(o.now, Math.max(1, o.retentionDays) - 1));
  const date = o.date ?? todayDate;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date + 'T00:00:00Z')) || new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) !== date) throw new DayError('date must be YYYY-MM-DD');
  if (date > todayDate) throw new DayError('that day has not happened yet');
  if (date < oldest) throw new DayError(`only the last ${o.retentionDays} days are kept (from ${oldest})`);
  // a moment inside that local day (zones are UTC−12 … UTC+14), then its midnight and the next one
  let t = Date.parse(date + 'T12:00:00Z');
  for (let i = 0; i < 3 && dayOf(t) !== date; i++) t += dayOf(t) < date ? 12 * H : -12 * H;
  const from = midnight(t), to = midnight(from + 36 * H);
  const today = date === todayDate;
  const end = Math.min(to, o.now);

  const roots = repo.branchRoots();
  const rootOf = (id: string) => roots.get(id) ?? id;
  const hidden = new Set((repo.raw.prepare('SELECT s.id FROM sessions s JOIN hidden_sessions h ON h.id = s.id WHERE s.last_event_at <= h.hidden_at').all() as Row[]).map(r => String(r.id)));
  const isHidden = (root: string) => hidden.has(root);

  // activity: events and requests, a gap's width beyond the day so a span crossing midnight is cut at it, not lost
  const marks = repo.raw.prepare('SELECT session_id, ts FROM events WHERE ts >= ? AND ts < ? UNION ALL SELECT session_id, ts FROM usage WHERE ts >= ? AND ts < ?')
    .all(from - GAP, to + GAP, from - GAP, to + GAP) as Row[];
  const times = new Map<string, number[]>();
  for (const m of marks) { const r = rootOf(String(m.session_id)); if (isHidden(r)) continue; const l = times.get(r); if (l) l.push(Number(m.ts)); else times.set(r, [Number(m.ts)]); }

  const hourOf = localHours(o.tz, o.tzOffsetMin);
  const hours = new Map<number, { activeMs: number; costUsd: number }>();
  const hour = (h: number) => { let x = hours.get(h); if (!x) hours.set(h, (x = { activeMs: 0, costUsd: 0 })); return x; };

  const sess = new Map<string, DaySession>();
  for (const [root, ts] of times) {
    ts.sort((a, b) => a - b);
    const inside = ts.filter(x => x >= from && x < to);
    if (!inside.length) continue;
    let active = 0;
    const spans: [number, number][] = [];
    for (const x of ts) { const last = spans[spans.length - 1]; if (last && x - last[1] <= GAP) last[1] = x; else spans.push([x, x]); }
    for (const [a0, b0] of spans) {
      const a = Math.max(a0, from), b = Math.min(b0, to);
      if (b <= a) continue;
      active += b - a;
      // split at quarter hours: every local hour starts on one
      for (let x = a; x < b;) { const y = Math.min(b, (Math.floor(x / QUARTER) + 1) * QUARTER); hour(hourOf(x)).activeMs += y - x; x = y; }
    }
    sess.set(root, { id: root, name: root.slice(0, 8), project: '(unknown)', cwd: '', firstAt: inside[0], lastAt: inside[inside.length - 1], activeMs: active, costUsd: 0, tokens: 0, cacheReadTokens: 0, subAgents: 0 });
  }

  for (const u of repo.raw.prepare('SELECT session_id, ts, input, output, cache_write, cache_write_1h, cache_read, cost_usd FROM usage WHERE ts >= ? AND ts < ?').all(from, to) as Row[]) {
    const s = sess.get(rootOf(String(u.session_id)));
    if (!s) continue;
    const c = Number(u.cost_usd) || 0;
    s.costUsd += c;
    s.tokens += Number(u.input) + Number(u.output) + Number(u.cache_write) + Number(u.cache_write_1h);
    s.cacheReadTokens += Number(u.cache_read);
    hour(hourOf(Number(u.ts))).costUsd += c;
  }
  for (const a of repo.raw.prepare("SELECT session_id, COUNT(*) AS n FROM agents WHERE started_at >= ? AND started_at < ? AND agent_id <> 'main' GROUP BY session_id").all(from, to) as Row[]) {
    const s = sess.get(rootOf(String(a.session_id)));
    if (s) s.subAgents += Number(a.n);
  }
  const fc = fileChangeTable(repo);
  if (fc) {
    for (const s of sess.values()) { s.edits = 0; if (fc.file) s.files = 0; }
    const rows = repo.raw.prepare(`SELECT session_id, COUNT(*) AS n${fc.file ? `, COUNT(DISTINCT ${fc.file}) AS f` : ''} FROM ${fc.table} WHERE ts >= ? AND ts < ?${fc.status ? " AND status NOT IN ('failed', 'denied')" : ''} GROUP BY session_id`).all(from, to) as Row[];
    // distinct files are per stored session id: a conversation's branches touching the same file count it once each
    for (const r of rows) { const s = sess.get(rootOf(String(r.session_id))); if (!s) continue; s.edits! += Number(r.n); if (fc.file) s.files! += Number(r.f); }
  }
  const info = (id: string) => repo.raw.prepare('SELECT name, cwd FROM sessions WHERE id = ?').get(id) as Row | undefined;
  for (const s of sess.values()) {
    const i = info(s.id);
    if (i) { s.name = i.name || s.name; s.cwd = i.cwd ?? ''; s.project = shortProject(s.cwd); }
    s.costUsd = round(s.costUsd);
  }
  const sessions = [...sess.values()].sort((a, b) => b.activeMs - a.activeMs || b.costUsd - a.costUsd || a.firstAt - b.firstAt);

  // unfinished: today from the live state (right now); an earlier day from the sub-agents not finished by its end
  const liveById = new Map((o.live ?? []).map(l => [l.id, l]));
  const isOpen = (id: string) => { const l = liveById.get(id); return !!l && l.status !== 'ended'; };
  const unfinished: DayUnfinished[] = [];
  if (today) {
    for (const l of o.live ?? []) {
      if (l.status === 'ended' || isHidden(l.id)) continue;
      const agents = l.agents.filter(a => a.id !== 'main' && (a.status === 'running' || a.status === 'waiting')).length;
      const reason = l.status === 'waiting' || l.job?.needs ? 'input' : agents > 0 ? 'agents' : l.status === 'running' ? 'working' : null;
      if (reason) unfinished.push({ id: l.id, name: l.name, project: shortProject(l.cwd), reason, agents, open: true });
    }
  } else {
    const open = new Map<string, number>();
    for (const a of repo.raw.prepare("SELECT session_id FROM agents WHERE started_at >= ? AND started_at < ? AND agent_id <> 'main' AND (ended_at IS NULL OR ended_at >= ?)").all(from, to, to) as Row[]) {
      const r = rootOf(String(a.session_id));
      if (sess.has(r)) open.set(r, (open.get(r) ?? 0) + 1);
    }
    for (const [id, agents] of open) { const s = sess.get(id)!; unfinished.push({ id, name: s.name, project: s.project, reason: 'agents', agents, open: isOpen(id) }); }
  }

  let busiestHour: DaySummary['busiestHour'] = null;
  for (const [h, x] of hours) {
    if (x.activeMs <= 0 && x.costUsd <= 0) continue;
    if (!busiestHour || x.activeMs > busiestHour.activeMs || (x.activeMs === busiestHour.activeMs && x.costUsd > busiestHour.costUsd)) busiestHour = { hour: h, activeMs: x.activeMs, costUsd: round(x.costUsd) };
  }

  let limits: DaySummary['limits'];
  if (o.onPlan) {
    const five = repo.raw.prepare("SELECT MAX(used_pct) AS m FROM limit_samples WHERE window = 'fiveHour' AND ts >= ? AND ts < ?").get(from, end) as Row;
    // the weekly reading in force when the day ended (taken at most a week before), unless its window reset since
    const week = repo.raw.prepare("SELECT used_pct, resets_at FROM limit_samples WHERE window = 'sevenDay' AND ts < ? AND ts >= ? ORDER BY ts DESC LIMIT 1").get(end, from - 7 * 86_400_000) as Row | undefined;
    const l: NonNullable<DaySummary['limits']> = {};
    if (five?.m !== null && five?.m !== undefined) l.fiveHourMaxPct = Number(five.m);
    if (week && Number(week.resets_at) > end) l.sevenDayEndPct = Number(week.used_pct);
    if (Object.keys(l).length) limits = l;
  }

  const sum = (f: (s: DaySession) => number) => sessions.reduce((a, s) => a + f(s), 0);
  const totals: DaySummary['totals'] = {
    sessions: sessions.length, activeMs: sum(s => s.activeMs), costUsd: round(sum(s => s.costUsd)), tokens: sum(s => s.tokens),
    cacheReadTokens: sum(s => s.cacheReadTokens), subAgents: sum(s => s.subAgents),
    ...(fc ? { edits: sum(s => s.edits ?? 0) } : {}), ...(fc?.file ? { files: sum(s => s.files ?? 0) } : {}),
  };
  const showCost = o.showCost ?? true;
  const headline = `${dayLabel(date, today)}: ${totals.sessions} session${totals.sessions === 1 ? '' : 's'}${showCost ? ` · ${dollars(totals.costUsd)}` : ''} · ${unfinished.length} unfinished`;
  return { date, from, to, today, oldest, sessions, totals, unfinished, busiestHour, ...(limits ? { limits } : {}), hasEdits: !!fc, perToken: o.perToken, showCost, headline };
}
