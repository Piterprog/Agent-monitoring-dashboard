import type { FastifyInstance } from 'fastify';
import type {
  AutonomyReport, AutonomyWeek, DelegationReport, DelegationRow, LimitPaceReport, LimitSample, LimitWindow, Limits, ModelDay,
  ModelFamily, ModelMixReport, PacePoint, PaceWindow, PastWeek, RhythmReport, ShareRow, WeekSplitReport, Outcome, OutcomesReport, FrictionReport, OpusWork } from '@av/shared';
import type { Repo } from '../db/repo.js';
import type { LiveState } from '../live/liveState.js';
import { earlyReset, forecast, rising, sinceReset } from '../live/forecast.js';
import { localDays, projectKey, TEMP_PROJECT } from './usage.js';
import { BACKGROUND_KEY } from '@av/shared';
import { cmdHead } from '../ingest/cmdHead.js';

/**
 * The Analysis tab: six read-only reports over the stored events, usage, agents and limit readings.
 * Usage is weighted by API-price cost but only ever returned as a share (0…1) or as points of a limit's % — never $.
 */

const MIN = 60_000, H = 3_600_000, DAY = 86_400_000, WEEK = 7 * DAY;
const WINDOW_LEN: Record<LimitWindow, number> = { fiveHour: 5 * H, sevenDay: WEEK };
/** readings whose reset times are this close belong to the same window (Claude Code's reset time jitters) */
const SAME_RESET = 5 * MIN;
/** a window the helper first saw this long after it began is missing its early part */
const LATE_JOIN = 6 * H;
/** activity further apart than this is idle time */
const IDLE_GAP = 5 * MIN;
const PAST_WEEKS = 8;

type Row = Record<string, any>;
const r6 = (x: number) => Math.round(x * 1e6) / 1e6;

export interface Clock { tz?: string; tzOffsetMin: number }
export interface PeriodOpts extends Clock { now: number; days: number }

/** The repository a folder belongs to: a Claude Code worktree (`<repo>/.claude/worktrees/<name>`) counts as its repository. */
export function repoRoot(cwd: unknown): string {
  const p = String(cwd ?? '').replace(/\/+$/, '');
  return projectKey(p.replace(/\/\.claude\/worktrees\/[^/]+(\/.*)?$/, ''));
}

export function modelFamily(model: unknown): ModelFamily {
  const m = String(model ?? '').toLowerCase();
  for (const f of ['opus', 'sonnet', 'haiku', 'fable'] as const) if (m.includes(f)) return f;
  return 'other';
}

/** local calendar helpers for the viewer's zone */
function clock(c: Clock) {
  const { dayOf, midnight, offset } = localDays(c.tz, c.tzOffsetMin);
  const hourOf = (ts: number) => new Date(ts + offset(ts)).getUTCHours();
  /** 0 = Monday */
  const weekdayOf = (day: string) => (new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7;
  const addDays = (day: string, n: number) => new Date(Date.parse(day + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
  const weekOf = (ts: number) => { const d = dayOf(ts); return addDays(d, -weekdayOf(d)); };
  return { dayOf, midnight, hourOf, weekdayOf, addDays, weekOf };
}

/** The local days of the period, oldest first, and the moment it starts. */
function period(o: PeriodOpts) {
  const c = clock(o);
  const from = c.midnight(o.now, o.days - 1);
  const first = c.dayOf(from);
  const days: string[] = [];
  for (let d = first, today = c.dayOf(o.now); d <= today; d = c.addDays(d, 1)) days.push(d);
  return { ...c, from, days };
}

// ---------- limit readings ----------

function samples(repo: Repo, window?: LimitWindow): LimitSample[] {
  const rows = (window
    ? repo.raw.prepare('SELECT ts, window, used_pct, resets_at FROM limit_samples WHERE window = ? ORDER BY ts').all(window)
    : repo.raw.prepare('SELECT ts, window, used_pct, resets_at FROM limit_samples ORDER BY ts').all()) as Row[];
  return rows.map(r => ({ ts: Number(r.ts), window: r.window, usedPct: Number(r.used_pct), resetsAt: Number(r.resets_at) }));
}

/** Readings grouped by window (reset times within a few minutes), each group's readings rising only; groups oldest first. */
function windows(all: LimitSample[]): { resetsAt: number; points: LimitSample[] }[] {
  const groups: { resetsAt: number; raw: LimitSample[] }[] = [];
  for (const s of [...all].sort((a, b) => a.resetsAt - b.resetsAt)) {
    const g = groups[groups.length - 1];
    if (g && s.resetsAt - g.resetsAt < SAME_RESET) g.raw.push(s); else groups.push({ resetsAt: s.resetsAt, raw: [s] });
  }
  return groups.map(g => ({ resetsAt: Math.max(...g.raw.map(x => x.resetsAt)), points: rising(g.raw) }));
}

const near = (a: number, b: number) => Math.abs(a - b) < SAME_RESET;

/** after an early reset the readings since it are a window of their own: they get a resetsAt apart from the old one */
function splitEarly(all: LimitSample[]): LimitSample[] {
  const groups: LimitSample[][] = [];
  for (const s of [...all].sort((a, b) => a.resetsAt - b.resetsAt)) {
    const g = groups[groups.length - 1];
    if (g && s.resetsAt - g[0]!.resetsAt < SAME_RESET) g.push(s); else groups.push([s]);
  }
  return groups.flatMap(g => {
    const r = earlyReset(g, g[0]!);
    if (!r) return g;
    return g.map(s => (s.ts >= r.at && s.usedPct < r.fromPct - 5 ? { ...s, resetsAt: s.resetsAt + 2 * SAME_RESET } : s));
  });
}
/** when the current window really started: its early reset, if there was one */
const startOf = (resetsAt: number, len: number, r: { at: number } | null | undefined) => (r ? Math.max(resetsAt - len, r.at) : resetsAt - len);
const pts = (xs: LimitSample[]): PacePoint[] => xs.map(x => ({ ts: x.ts, usedPct: x.usedPct }));

/**
 * Points burned per reading: within a window the rise since the previous reading; the first reading of a window the
 * helper saw begin counts whole (its use happened since the window started); a window joined late starts from 0.
 * Readings of a window older than one already seen (an idle session after a reset) are skipped.
 */
function burns(weekly: LimitSample[]): { ts: number; pct: number }[] {
  const out: { ts: number; pct: number }[] = [];
  let prev: LimitSample | null = null;
  for (const p of rising(weekly)) {
    if (prev && p.resetsAt < prev.resetsAt - SAME_RESET) continue;
    let d: number;
    if (prev && near(prev.resetsAt, p.resetsAt)) d = Math.max(0, p.usedPct - prev.usedPct);
    else if (prev) d = p.usedPct; // a new window: everything it used happened after the previous reading
    else d = p.ts - (p.resetsAt - WEEK) <= LATE_JOIN ? p.usedPct : 0;
    out.push({ ts: p.ts, pct: d });
    prev = p;
  }
  return out;
}

// ---------- 1. limit pace ----------

export function limitPace(repo: Repo, o: Clock & { now: number; limits: Limits | null | undefined }): LimitPaceReport {
  const c = clock(o);
  const all = samples(repo);
  const since = all.length ? Math.min(...all.map(s => s.ts)) : null;
  const current: LimitPaceReport['current'] = {};
  for (const w of ['fiveHour', 'sevenDay'] as const) {
    const mine = all.filter(s => s.window === w);
    let cur = o.limits?.[w] && o.limits[w]!.resetsAt > o.now ? o.limits[w]! : undefined;
    if (!cur) {
      const g = windows(mine).filter(x => x.resetsAt > o.now).pop();
      if (g?.points.length) cur = { usedPct: Math.max(...g.points.map(p => p.usedPct)), resetsAt: g.resetsAt };
    }
    if (!cur) continue;
    const reading = cur;
    const er = o.limits?.earlyReset?.[w] ?? earlyReset(mine, reading);
    const line = rising(sinceReset(mine, reading, er).filter(s => near(s.resetsAt, reading.resetsAt) && s.ts <= o.now && s.usedPct <= reading.usedPct));
    const points = [...pts(line).filter(p => p.ts < o.now), { ts: o.now, usedPct: reading.usedPct }];
    const f = forecast(mine.filter(s => s.ts >= o.now - 26 * H), reading, o.now, w); // the spread looks back up to a day
    const fc = 'insufficient' in f ? null : f;
    const atResetPct = fc ? Math.min(100, reading.usedPct + fc.ratePctPerHour * Math.max(0, reading.resetsAt - o.now) / H) : null;
    const win: PaceWindow = { window: w, start: startOf(reading.resetsAt, WINDOW_LEN[w], er), resetsAt: reading.resetsAt, usedPct: reading.usedPct, points, forecast: fc, atResetPct };
    current[w] = win;
  }
  const weekly = splitEarly(all.filter(s => s.window === 'sevenDay'));
  const perReading = new Map(burns(weekly).map(b => [b.ts, b.pct]));
  const past: PastWeek[] = windows(weekly).filter(g => g.resetsAt <= o.now && g.points.length).reverse().slice(0, PAST_WEEKS).map(g => {
    const start = g.resetsAt - WEEK;
    const byDay = new Map<string, number>();
    for (const p of g.points) { const d = perReading.get(p.ts) ?? 0; if (d > 0) byDay.set(c.dayOf(p.ts), (byDay.get(c.dayOf(p.ts)) ?? 0) + d); }
    let peakDay: PastWeek['peakDay'] = null;
    for (const [day, pct] of byDay) if (!peakDay || pct > peakDay.pct) peakDay = { day, pct: r6(pct) };
    return { start, resetsAt: g.resetsAt, finalPct: Math.max(...g.points.map(p => p.usedPct)), peakDay, partial: g.points[0].ts - start > LATE_JOIN, points: pts(g.points) };
  });
  return { since, current, past };
}

// ---------- 2. what ate my weekly limit ----------

export function weekSplit(repo: Repo, o: { now: number; limits: Limits | null | undefined; retentionDays: number; resetsAt?: number }): WeekSplitReport {
  const raw7 = samples(repo, 'sevenDay');
  const groups = windows(raw7);
  const live = o.limits?.sevenDay && o.limits.sevenDay.resetsAt > o.now ? o.limits.sevenDay : undefined;
  const top = (g: { points: LimitSample[] }) => Math.max(...g.points.map(p => p.usedPct));
  let cur: { resetsAt: number; usedPct: number } | undefined = live;
  if (!cur) {
    const g = groups.filter(x => x.resetsAt > o.now && x.points.length).pop();
    if (g) { // no live reading yet: the highest since an early reset, if there was one
      const r0 = earlyReset(raw7, g), since = r0 ? sinceReset(raw7, g, r0).filter(s => near(s.resetsAt, g.resetsAt)) : g.points;
      cur = { resetsAt: g.resetsAt, usedPct: since.length ? Math.max(...since.map(p => p.usedPct)) : top(g) };
    }
  }
  const kept = o.now - o.retentionDays * DAY;
  const list: WeekSplitReport['windows'] = [];
  const er = cur ? o.limits?.earlyReset?.sevenDay ?? earlyReset(raw7, cur) : null;
  const curStart = cur ? startOf(cur.resetsAt, WEEK, er) : 0;
  if (cur) list.push({ start: curStart, resetsAt: cur.resetsAt, usedPct: cur.usedPct, current: true });
  const past = groups.filter(g => g.resetsAt <= o.now && g.points.length).reverse();
  for (const g of past.slice(0, PAST_WEEKS)) if (g.resetsAt > kept) list.push({ start: g.resetsAt - WEEK, resetsAt: g.resetsAt, usedPct: top(g), current: false });

  let window: WeekSplitReport['window'] = null, usedPct: number | null = null;
  const want = o.resetsAt;
  if (want !== undefined && !(cur && near(cur.resetsAt, want))) {
    const g = past.find(x => near(x.resetsAt, want));
    if (g) { window = { start: g.resetsAt - WEEK, resetsAt: g.resetsAt, current: false }; usedPct = top(g); }
  }
  if (!window && cur) { window = { start: curStart, resetsAt: cur.resetsAt, current: true }; usedPct = cur.usedPct; }
  const from = window ? window.start : o.now - WEEK;
  const to = window ? Math.min(window.resetsAt, o.now) : o.now;

  const rows = repo.raw.prepare('SELECT u.session_id, u.model, u.cost_usd, s.cwd, s.name, s.started_at FROM usage u LEFT JOIN sessions s ON s.id = u.session_id WHERE u.ts >= ? AND u.ts <= ?').all(from, to) as Row[];
  const roots = repo.branchRoots();
  const total = rows.reduce((a, r) => a + Number(r.cost_usd || 0), 0);
  const proj = new Map<string, number>(), model = new Map<string, number>(), sess = new Map<string, number>();
  const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);
  for (const r of rows) {
    const v = Number(r.cost_usd || 0);
    const bg = projectKey(r.cwd) === TEMP_PROJECT; // background runs: one row, like Usage
    add(proj, bg ? TEMP_PROJECT : repoRoot(r.cwd), v);
    add(model, String(r.model ?? 'unknown'), v);
    add(sess, bg ? BACKGROUND_KEY : roots.get(String(r.session_id)) ?? String(r.session_id), v);
  }
  const share = (v: number): Pick<ShareRow, 'share' | 'pts'> => { const s = total > 0 ? v / total : 0; return { share: r6(s), pts: usedPct === null ? null : r6(s * usedPct) }; };
  const ranked = (m: Map<string, number>) => [...m.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const info = repo.raw.prepare('SELECT name, started_at FROM sessions WHERE id = ?');
  return {
    windows: list, window, from, to, usedPct, covered: from >= kept,
    byProject: ranked(proj).slice(0, 8).map(([k, v]) => ({ key: k, label: k, ...share(v) })),
    byModel: ranked(model).map(([k, v]) => ({ key: k, label: k, ...share(v) })),
    bySession: ranked(sess).slice(0, 8).map(([k, v]) => {
      const s = k === BACKGROUND_KEY ? undefined : info.get(k) as Row | undefined;
      return { key: k, label: k === BACKGROUND_KEY ? TEMP_PROJECT : String(s?.name || k.slice(0, 8)), ...(s?.started_at ? { startedAt: Number(s.started_at) } : {}), ...share(v) };
    }),
  };
}

// ---------- 3. model mix vs burn ----------

const zero = (): Record<ModelFamily, number> => ({ opus: 0, sonnet: 0, haiku: 0, fable: 0, other: 0 });

/** read-only agent kinds (search, fetch, docs lookup): work a cheaper model usually does as well */
const LIGHT_AGENTS = new Set(['Explore', 'web-fetch', 'claude-code-guide', 'statusline-setup']);

/** Opus usage by who did it — the main conversation ("main") or a sub-agent type — as a share of all the period's usage */
function opusWork(repo: Repo, from: number, to: number, sum: number): OpusWork[] {
  if (sum <= 0) return [];
  const rows = repo.raw.prepare(`SELECT u.session_id, u.agent_id, u.model, u.cost_usd, a.type FROM usage u
    LEFT JOIN agents a ON a.session_id = u.session_id AND a.agent_id = u.agent_id WHERE u.ts >= ? AND u.ts <= ?`).all(from, to) as Row[];
  const by = new Map<string, { cost: number; runs: Set<string> }>();
  for (const r of rows) {
    if (modelFamily(r.model) !== 'opus') continue;
    const type = r.agent_id === 'main' ? 'main' : String(r.type || 'sub-agent (type unknown)');
    const x = by.get(type) ?? by.set(type, { cost: 0, runs: new Set() }).get(type)!;
    x.cost += Number(r.cost_usd || 0);
    x.runs.add(r.agent_id === 'main' ? String(r.session_id) : `${r.session_id}:${r.agent_id}`);
  }
  return [...by].map(([type, x]) => ({ type, share: r6(x.cost / sum), runs: x.runs.size, light: LIGHT_AGENTS.has(type) }))
    .filter(w => w.share > 0).sort((a, b) => b.share - a.share || a.type.localeCompare(b.type));
}

export function modelMix(repo: Repo, o: PeriodOpts): ModelMixReport {
  const p = period(o);
  const rows = repo.raw.prepare('SELECT ts, model, cost_usd FROM usage WHERE ts >= ? AND ts <= ?').all(p.from, o.now) as Row[];
  const sum = rows.reduce((a, r) => a + Number(r.cost_usd || 0), 0);
  const byDay = new Map(p.days.map(d => [d, zero()]));
  const total = zero();
  for (const r of rows) {
    const v = sum > 0 ? Number(r.cost_usd || 0) / sum : 0, f = modelFamily(r.model);
    const d = byDay.get(p.dayOf(Number(r.ts)));
    if (d) d[f] += v;
    total[f] += v;
  }
  const weekly = splitEarly(samples(repo, 'sevenDay').filter(s => s.ts <= o.now));
  const burn = new Map<string, number>();
  for (const b of burns(weekly)) { const d = p.dayOf(b.ts); burn.set(d, (burn.get(d) ?? 0) + b.pct); }
  const firstDay = weekly.length ? p.dayOf(weekly[0].ts) : null;
  const days: ModelDay[] = p.days.map(day => {
    const f = byDay.get(day)!;
    return { day, byFamily: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, r6(v)])) as Record<ModelFamily, number>, burnPct: firstDay !== null && day >= firstDay ? r6(burn.get(day) ?? 0) : null };
  });
  // the helper joined a window late: what it had used before the first reading cannot be placed on a day — say it instead
  const first = rising(weekly)[0];
  const before = first && first.ts - (first.resetsAt - WEEK) > LATE_JOIN && first.usedPct > 0 && first.ts >= p.from ? { pct: r6(first.usedPct), since: first.ts } : null;
  return { days, total: Object.fromEntries(Object.entries(total).map(([k, v]) => [k, r6(v)])) as Record<ModelFamily, number>, burnKnown: days.some(d => d.burnPct !== null), ...(before ? { beforeHistory: before } : {}),
    opusWork: opusWork(repo, p.from, o.now, sum) };
}

// ---------- 4. when I work ----------

export function rhythm(repo: Repo, o: PeriodOpts): RhythmReport {
  const p = period(o);
  const ts = (repo.raw.prepare('SELECT ts FROM events WHERE ts >= ? AND ts <= ? ORDER BY ts').all(p.from, o.now) as Row[]).map(r => Number(r.ts));
  const active = new Map<string, number>();
  // one timeline for all sessions: two sessions working at once is still one stretch of your time
  const spans: [number, number][] = [];
  for (const t of ts) { const l = spans[spans.length - 1]; if (l && t - l[1] <= IDLE_GAP) l[1] = t; else spans.push([t, t]); }
  for (const [a, b] of spans) {
    for (let x = a; x < b;) {
      const next = p.midnight(x, -1), y = Math.min(b, next);
      const d = p.dayOf(x);
      active.set(d, (active.get(d) ?? 0) + (y - x));
      x = y;
    }
  }
  const prompts = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  let totalPrompts = 0;
  for (const r of repo.raw.prepare("SELECT ts FROM events WHERE kind = 'prompt' AND ts >= ? AND ts <= ?").all(p.from, o.now) as Row[]) {
    const t = Number(r.ts);
    prompts[p.weekdayOf(p.dayOf(t))][p.hourOf(t)]++;
    totalPrompts++;
  }
  const hot = new Set<string>();
  for (const r of repo.raw.prepare('SELECT ts FROM limit_samples WHERE used_pct >= 95 AND ts >= ? AND ts <= ?').all(p.from, o.now) as Row[]) {
    const t = Number(r.ts);
    hot.add(`${p.weekdayOf(p.dayOf(t))},${p.hourOf(t)}`);
  }
  return {
    days: p.days.map(day => ({ day, activeMin: Math.round((active.get(day) ?? 0) / MIN) })),
    prompts, totalPrompts,
    hot: [...hot].map(k => k.split(',').map(Number) as [number, number]).sort((a, b) => a[0] - b[0] || a[1] - b[1]),
  };
}

// ---------- turns (a human prompt and everything until the next one, sub-agents included) ----------

interface Turn { sessionId: string; start: number; end: number; tools: number; events: Row[] }

/** Turns per session in the period. Only main-agent prompts are human turns (sub-agent sidechains never start one). */
function turns(repo: Repo, from: number, to: number, kinds?: string[]): Turn[] {
  const rows = repo.raw.prepare(`SELECT session_id, agent_id, ts, kind, tool, target, extra FROM events WHERE ts >= ? AND ts <= ?${kinds ? ` AND kind IN (${kinds.map(() => '?').join(',')})` : ''} ORDER BY session_id, ts, id`)
    .all(from, to, ...(kinds ?? [])) as Row[];
  const out: Turn[] = [];
  let cur: Turn | null = null, sid = '';
  const close = (end: number) => { if (cur) { cur.end = end; out.push(cur); cur = null; } };
  for (const r of rows) {
    const s = String(r.session_id);
    if (s !== sid) { close(Number.POSITIVE_INFINITY); sid = s; }
    if (r.kind === 'prompt' && r.agent_id === 'main') { close(Number(r.ts)); cur = { sessionId: s, start: Number(r.ts), end: 0, tools: 0, events: [] }; }
    if (!cur) continue;
    const t: Turn = cur;
    t.events.push(r);
    if (r.kind === 'tool_call' || r.kind === 'agent_spawn') t.tools++;
  }
  close(Number.POSITIVE_INFINITY);
  return out;
}

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// ---------- 5. autonomy ----------

export function autonomy(repo: Repo, o: PeriodOpts): AutonomyReport {
  const p = period(o);
  const by = new Map<string, number[]>();
  for (const t of turns(repo, p.from, o.now, ['prompt', 'tool_call', 'agent_spawn'])) {
    const w = p.weekOf(t.start);
    const l = by.get(w); if (l) l.push(t.tools); else by.set(w, [t.tools]);
  }
  const weeks: AutonomyWeek[] = [];
  for (let w = p.weekOf(p.from), last = p.weekOf(o.now); w <= last; w = p.addDays(w, 7)) {
    const xs = by.get(w) ?? [];
    weeks.push({ week: w, prompts: xs.length, medianTools: median(xs), maxRun: xs.length ? Math.max(...xs) : 0 });
  }
  return { weeks };
}

// ---------- 6. delegation profile ----------

function activeMs(times: number[]): number {
  let total = 0, a = NaN, b = NaN;
  for (const t of [...times].sort((x, y) => x - y)) {
    if (Number.isNaN(a)) { a = b = t; continue; }
    if (t - b <= IDLE_GAP) b = t; else { total += b - a; a = b = t; }
  }
  return Number.isNaN(a) ? 0 : total + (b - a);
}

export function delegation(repo: Repo, o: PeriodOpts): DelegationReport {
  const p = period(o);
  const usage = repo.raw.prepare('SELECT session_id, agent_id, ts, cost_usd FROM usage WHERE ts >= ? AND ts <= ? ORDER BY session_id, ts').all(p.from, o.now) as Row[];
  const total = usage.reduce((a, r) => a + Number(r.cost_usd || 0), 0);
  const share = (v: number) => (total > 0 ? r6(v / total) : 0);

  // sub-agents by type: their own requests, from start to end (or their last event while still running)
  const byAgent = new Map<string, number>();
  for (const u of usage) if (u.agent_id !== 'main') { const k = `${u.session_id}\u0000${u.agent_id}`; byAgent.set(k, (byAgent.get(k) ?? 0) + Number(u.cost_usd || 0)); }
  const lastEv = new Map((repo.raw.prepare("SELECT session_id, agent_id, MAX(ts) AS t FROM events WHERE ts >= ? AND ts <= ? AND agent_id <> 'main' GROUP BY session_id, agent_id").all(p.from, o.now) as Row[])
    .map(r => [`${r.session_id}\u0000${r.agent_id}`, Number(r.t)]));
  const types = new Map<string, DelegationRow & { cost: number }>();
  for (const a of repo.raw.prepare("SELECT session_id, agent_id, type, started_at, ended_at FROM agents WHERE agent_id <> 'main' AND started_at >= ? AND started_at <= ?").all(p.from, o.now) as Row[]) {
    const k = `${a.session_id}\u0000${a.agent_id}`, name = a.type ? String(a.type) : 'sub-agent (type unknown)';
    const start = Number(a.started_at), end = a.ended_at ? Number(a.ended_at) : Math.max(start, lastEv.get(k) ?? start);
    let t = types.get(name);
    if (!t) types.set(name, (t = { name, runs: 0, activeMs: 0, share: 0, cost: 0 }));
    t.runs++; t.activeMs += Math.max(0, end - start); t.cost += byAgent.get(k) ?? 0;
  }

  // skills and MCP servers: the turns that used them (a turn's requests count once per skill / server it used)
  const useBySession = new Map<string, Row[]>();
  for (const u of usage) { const l = useBySession.get(u.session_id); if (l) l.push(u); else useBySession.set(u.session_id, [u]); }
  const skills = new Map<string, DelegationRow & { cost: number }>(), mcp = new Map<string, DelegationRow & { cost: number }>();
  const row = (m: Map<string, DelegationRow & { cost: number }>, name: string) => { let x = m.get(name); if (!x) m.set(name, (x = { name, runs: 0, activeMs: 0, share: 0, cost: 0 })); return x; };
  for (const t of turns(repo, p.from, o.now)) {
    const usedSkills = new Set<string>(), usedMcp = new Set<string>();
    const calls = new Map<string, { ts: number; server: string }>();
    for (const e of t.events) {
      const tool = String(e.tool ?? '');
      if (e.kind === 'tool_call' && tool === 'Skill' && e.target) { usedSkills.add(String(e.target)); row(skills, String(e.target)).runs++; }
      if (e.kind === 'tool_call' && tool.startsWith('mcp__')) {
        const server = tool.split('__')[1] || tool;
        usedMcp.add(server); row(mcp, server).runs++;
        const id = callIdOf(e.extra); if (id) calls.set(id, { ts: Number(e.ts), server });
      }
      if (e.kind === 'tool_result') {
        const id = callIdOf(e.extra), c = id ? calls.get(id) : undefined;
        if (c) { row(mcp, c.server).activeMs += Math.max(0, Number(e.ts) - c.ts); calls.delete(id!); }
      }
    }
    if (!usedSkills.size && !usedMcp.size) continue;
    let cost = 0;
    for (const u of useBySession.get(t.sessionId) ?? []) { const ts = Number(u.ts); if (ts >= t.start && ts < t.end) cost += Number(u.cost_usd || 0); }
    const span = activeMs(t.events.map(e => Number(e.ts)));
    for (const s of usedSkills) { const x = row(skills, s); x.cost += cost; x.activeMs += span; }
    for (const s of usedMcp) row(mcp, s).cost += cost;
  }
  const out = (m: Map<string, DelegationRow & { cost: number }>): DelegationRow[] => [...m.values()]
    .map(({ cost, ...x }) => ({ ...x, share: share(cost) }))
    .sort((a, b) => b.share - a.share || b.runs - a.runs || a.name.localeCompare(b.name));
  return { agents: out(types), skills: out(skills), mcp: out(mcp) };
}

function callIdOf(extra: unknown): string | undefined {
  if (typeof extra !== 'string' || !extra.includes('callId')) return undefined;
  try { const v = JSON.parse(extra) as { callId?: unknown }; return typeof v.callId === 'string' ? v.callId : undefined; } catch { return undefined; }
}

// ---------- routes ----------

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (d: unknown): d is string => { if (typeof d !== 'string' || !ISO_DAY.test(d)) return false; const t = Date.parse(d + 'T00:00:00Z'); return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === d; };
const dayDiff = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY);

/** A custom from–to period (local days, both included) as the charts take it: the last moment of its "to" day (or now,
 *  when it reaches today) and its length in days. Cut to the kept history and 90 days; null when it makes no sense. */
export function rangePeriod(o: { from: unknown; to: unknown; now: number; retention: number } & Clock): { now: number; days: number; from: string; to: string } | null {
  if (!isDay(o.from) || !isDay(o.to)) return null;
  const c = clock(o);
  const today = c.dayOf(o.now), oldest = c.addDays(today, -(Math.max(1, o.retention) - 1));
  let from = o.from < oldest ? oldest : o.from;
  const to = o.to > today ? today : o.to;
  if (from > to) return null;
  if (dayDiff(from, to) + 1 > 90) from = c.addDays(to, -89);
  const back = dayDiff(to, today);
  return { now: back === 0 ? o.now : c.midnight(o.now, back - 1) - 1, days: dayDiff(from, to) + 1, from, to };
}

export function registerAnalysis(app: FastifyInstance, deps: { repo: Repo; live: LiveState; now: () => number }) {
  const { repo, live, now } = deps;
  const q = (req: { query: unknown }) => {
    const x = req.query as Record<string, string | undefined>;
    const n = (v: string | undefined) => (v === undefined || v === '' || !Number.isFinite(Number(v)) ? undefined : Number(v));
    const retention = repo.getSettings().retentionDays;
    // the period never claims more days than the dashboard keeps
    const days = Math.min(Math.max(Math.round(n(x.days) ?? 30), 1), 90, retention);
    const tz = typeof x.tzName === 'string' && x.tzName && x.tzName.length <= 64 ? x.tzName : undefined;
    const tzOffsetMin = n(x.tz) ?? 0, t = now();
    // a custom from–to range (local days) wins over days when it makes sense
    const range = x.from !== undefined || x.to !== undefined ? rangePeriod({ from: x.from, to: x.to, now: t, retention, tz, tzOffsetMin }) : null;
    return { now: range?.now ?? t, days: range?.days ?? days, tz, tzOffsetMin, retention, resetsAt: n(x.window) };
  };
  app.get('/api/analysis/pace', async req => { const o = q(req); return limitPace(repo, { now: o.now, limits: live.limits, tz: o.tz, tzOffsetMin: o.tzOffsetMin }); });
  app.get('/api/analysis/week', async req => { const o = q(req); return weekSplit(repo, { now: o.now, limits: live.limits, retentionDays: o.retention, ...(o.resetsAt !== undefined ? { resetsAt: o.resetsAt } : {}) }); });
  app.get('/api/analysis/models', async req => modelMix(repo, q(req)));
  app.get('/api/analysis/rhythm', async req => rhythm(repo, q(req)));
  app.get('/api/analysis/autonomy', async req => autonomy(repo, q(req)));
  app.get('/api/analysis/delegation', async req => delegation(repo, q(req)));
  app.get('/api/analysis/outcomes', async req => outcomes(repo, q(req)));
  app.get('/api/analysis/friction', async req => friction(repo, q(req)));
}

// ---------- 7. session outcomes ----------

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const COMMIT = /\bgit\b(?:\s+-C\s+\S+)?[^|;&\n]*?\bcommit\b/;
const PR = /\bgh\s+pr\s+create\b/;

/** a project's folder name for display (background runs keep their one label) */
const folderName = (key: string) => (key === TEMP_PROJECT ? key : key.split('/').pop() || key);

/** Where each session of the period got to: a PR, a commit, edits only, reading only (10 min or more), or abandoned (short, nothing changed). */
export function outcomes(repo: Repo, o: PeriodOpts): OutcomesReport {
  const p = period(o);
  const rows = repo.raw.prepare("SELECT session_id, ts, kind, tool, target FROM events WHERE ts >= ? AND ts <= ? AND agent_id = 'main' ORDER BY session_id, ts").all(p.from, o.now) as Row[];
  const meta = new Map((repo.raw.prepare('SELECT id, name, cwd FROM sessions').all() as Row[]).map(r => [String(r.id), { name: String(r.name), project: folderName(projectKey(r.cwd)) }]));
  const by = new Map<string, { first: number; last: number; times: number[]; commits: number; prs: number; edits: number }>();
  for (const r of rows) {
    const id = String(r.session_id), ts = Number(r.ts);
    let s = by.get(id); if (!s) by.set(id, (s = { first: ts, last: ts, times: [], commits: 0, prs: 0, edits: 0 }));
    s.last = ts; s.times.push(ts);
    if (r.kind !== 'tool_call') continue;
    if (EDIT_TOOLS.has(String(r.tool))) s.edits++;
    if (r.tool === 'Bash' && typeof r.target === 'string') { const c = cmdHead(r.target); if (COMMIT.test(c)) s.commits++; if (PR.test(c)) s.prs++; }
  }
  const counts: OutcomesReport['counts'] = { pr: 0, commit: 0, edited: 0, explored: 0, abandoned: 0 };
  const sessions: OutcomesReport['sessions'] = [];
  for (const [id, s] of by) {
    // the outcome looks at how long the session spanned; the time shown is the active time (a session left open
    // for days would otherwise read as hundreds of hours of work)
    const span = s.last - s.first;
    const outcome: Outcome = s.prs ? 'pr' : s.commits ? 'commit' : s.edits ? 'edited' : span >= 10 * MIN ? 'explored' : 'abandoned';
    counts[outcome]++;
    const m = meta.get(id);
    sessions.push({ id, name: m?.name ?? id.slice(0, 8), ...(m ? { project: m.project } : {}), outcome, commits: s.commits, prs: s.prs, edits: s.edits, durationMs: activeMs(s.times) });
  }
  sessions.sort((a, b) => b.durationMs - a.durationMs);
  return { counts, sessions: sessions.slice(0, 200) };
}

// ---------- 8. friction ----------

/** Where time goes to problems: failed tool calls by tool (calls that were interrupted by you are counted apart), denied permissions. */
export function friction(repo: Repo, o: PeriodOpts): FrictionReport {
  const p = period(o);
  const rows = repo.raw.prepare("SELECT kind, tool, extra FROM events WHERE ts >= ? AND ts <= ? AND kind IN ('tool_result', 'permission_denied')").all(p.from, o.now) as Row[];
  // a stored result names no tool, only the call it answers (callId): look the tool up from the calls
  const toolOf = new Map<string, string>();
  for (const c of repo.raw.prepare("SELECT tool, extra FROM events WHERE ts >= ? AND ts <= ? AND kind = 'tool_call'").all(p.from - DAY, o.now) as Row[]) {
    try { const id = c.extra ? JSON.parse(String(c.extra)).callId : undefined; if (id && c.tool) toolOf.set(String(id), String(c.tool)); } catch { /* old row */ }
  }
  const tools = new Map<string, { tool: string; errors: number; calls: number }>();
  let denied = 0, interrupted = 0;
  for (const r of rows) {
    if (r.kind === 'permission_denied') { denied++; continue; }
    let x: { ok?: boolean; interrupted?: boolean; callId?: string } = {};
    try { x = r.extra ? JSON.parse(String(r.extra)) : {}; } catch { /* old row */ }
    const name = String(r.tool ?? (x.callId ? toolOf.get(x.callId) : undefined) ?? 'other');
    let t = tools.get(name); if (!t) tools.set(name, (t = { tool: name, errors: 0, calls: 0 }));
    t.calls++;
    if (x.interrupted) interrupted++;
    else if (x.ok === false) t.errors++;
  }
  const errorsByTool = [...tools.values()].filter(t => t.errors > 0).sort((a, b) => b.errors - a.errors || a.tool.localeCompare(b.tool)).slice(0, 12);
  return { errorsByTool, denied, interrupted };
}
