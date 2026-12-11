import type { Repo } from '../db/repo.js';
import { rateFor, type PriceTable } from '../ingest/pricing.js';
import { BACKGROUND_KEY, isBackgroundCwd } from '@av/shared';
/** the one Usage row every background run counts under (session and task) */
const BG_KEY = BACKGROUND_KEY;

export interface DayModel { requests: number; tokens: number; costUsd: number; last: number }
export interface DayRow { day: string; input: number; output: number; cacheWrite: number; cacheRead: number; costUsd: number; costByType: { input: number; output: number; cacheWrite: number; cacheRead: number }; /** which models did the day's work, by model id */ byModel: Record<string, DayModel> }
export interface UsageReport {
  byDay: DayRow[]; byProject: [string, number][]; bySession: { id: string; name: string; startedAt?: number; costUsd: number }[];
  byAgentType: [string, number][]; byModel: { model: string; requests: number; tokens: number; costUsd: number; last: number }[];
  topTools: [string, number][]; cacheSavedUsd: number;
  totals: { today: Win; d7: Win; d30: Win };
  /** cost of the whole window by token type (API prices) */
  costByType: { input: number; output: number; cacheWrite: number; cacheRead: number };
  tokenMix: { input: number; output: number; cacheWrite: number; cacheRead: number };
  /** API-equivalent $ since each current limit window started (only when the kept days cover the whole window) */
  windowCost: { fiveHour?: number; sevenDay?: number };
  /** spend by task (ticket id / branch / project) for each window the totals use: today, 7 days, the whole report */
  byTask: { today: TaskRow[]; d7: TaskRow[]; d30: TaskRow[] };
  /** the 3 conversations that spent most (API-equivalent $) since each current limit window started — same condition as windowCost */
  windowTop: { fiveHour?: WindowUser[]; sevenDay?: WindowUser[] };
}
export interface WindowUser { id: string; name: string; startedAt?: number; costUsd: number }
export type TaskKind = 'ticket' | 'branch' | 'main' | 'project';
export interface TaskKey { key: string; kind: TaskKind; label: string; project?: string }
export interface TaskSession { id: string; name: string; startedAt?: number; branch?: string; project: string; costUsd: number; tokens: number; lastActive: number }
export interface TaskRow extends TaskKey { costUsd: number; tokens: number; lastActive: number; sessions: TaskSession[] }
type R = Record<string, any>;
type Win = { costUsd: number; tokens: number; cacheRead: number };
/** The rates a request was charged at — the same choice as costUsd (fast mode, Haiku 5.5 long prompts). */
const rate = (r: R, prices: PriceTable) => rateFor({ model: r.model, speed: r.speed, input: r.input, cacheRead: r.cache_read, cacheWrite: r.cache_write, cacheWrite1h: r.cache_write_1h }, prices);
/** new tokens: cache reads (the context re-read every turn) are reported apart, in tokenMix */
const tok = (r: R) => r.input + r.output + r.cache_write + r.cache_write_1h;

/** The row a session's folder counts under in "Top projects". */
export const TEMP_PROJECT = 'Background runs';
/** The dashboard's own throwaway chat tests (~/.agents-view/…) and OS temp dirs. */
/** The full folder (two folders with the same name never merge); background runs (temp folders) are one row. */
export function projectKey(cwd: unknown): string {
  const p = String(cwd ?? '').replace(/\/+$/, '');
  if (!p) return '(unknown)';
  return isBackgroundCwd(p) ? TEMP_PROJECT : p;
}

/** Words that look like ABC-123 but name a version or a format, not a ticket. */
const NOT_TICKET = new Set(['UTF', 'SHA', 'MD', 'ISO', 'RFC', 'IPV', 'HTTP', 'TLS', 'ES', 'PY', 'NODE', 'OPUS', 'SONNET', 'HAIKU', 'CLAUDE', 'GPT', 'PHASE', 'STEP', 'PART', 'DAY', 'WEEK', 'ROUND', 'TOP']);
const TICKET = /(?<![A-Za-z0-9])([A-Za-z]{2,10})-(\d{1,6})(?![A-Za-z0-9])/g;
const MAIN_LINE = new Set(['main', 'master', 'develop']);
function ticketIn(text: string): string | null {
  for (const m of text.matchAll(TICKET)) { const k = m[1].toUpperCase(); if (!NOT_TICKET.has(k)) return `${k}-${m[2]}`; }
  return null;
}
/**
 * What a conversation works on: a ticket id in its name, else in its branch (ABC-123, case-insensitive, the first one);
 * else its git branch (per project folder; main / master / develop are the project's "main line"); else the project folder.
 */
export function taskKeyOf(s: { name?: string | null; branch?: string | null; cwd?: string | null }): TaskKey {
  const t = ticketIn(String(s.name ?? '')) ?? ticketIn(String(s.branch ?? ''));
  if (t) return { key: `ticket:${t}`, kind: 'ticket', label: t };
  const project = projectKey(s.cwd), b = String(s.branch ?? '').trim();
  if (MAIN_LINE.has(b)) return { key: `main:${project}`, kind: 'main', label: b, project }; // the branch's name; its badge says "main line"
  if (b && b !== 'HEAD') return { key: `branch:${project}:${b}`, kind: 'branch', label: b, project };
  return { key: `project:${project}`, kind: 'project', label: project, project };
}

const QUARTER = 15 * 60_000;
/**
 * Calendar days in the viewer's time zone. With the zone's name (e.g. Asia/Jerusalem) every timestamp gets the offset
 * in force at that moment, so days on the other side of a daylight-saving switch still start at local midnight;
 * without it (or with a name this runtime does not know) one fixed offset (getTimezoneOffset, minutes) is used.
 */
export function localDays(tz: string | undefined, tzOffsetMin: number) {
  let fmt: Intl.DateTimeFormat | null = null;
  if (tz) try { fmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); } catch { fmt = null; }
  // every zone offset is a multiple of 15 minutes and switches on a quarter hour: one lookup per quarter
  const memo = new Map<number, number>();
  const offset = (ts: number): number => {
    if (!fmt) return -tzOffsetMin * 60_000;
    const q = Math.floor(ts / QUARTER);
    let v = memo.get(q);
    if (v === undefined) {
      const p = Object.fromEntries(fmt.formatToParts(q * QUARTER).map(x => [x.type, x.value]));
      v = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute) - q * QUARTER;
      memo.set(q, v);
    }
    return v;
  };
  const dayOf = (ts: number) => new Date(ts + offset(ts)).toISOString().slice(0, 10);
  /** local midnight `back` calendar days before the day of `ts` */
  const midnight = (ts: number, back = 0) => {
    const d = new Date(ts + offset(ts));
    const wall = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - back);
    return wall - offset(wall - offset(wall));
  };
  return { dayOf, midnight, offset };
}

export function usageReport(repo: Repo, o: { days: number; now: number; tzOffsetMin: number; tz?: string; prices: PriceTable; windows?: { fiveHour?: number; sevenDay?: number } }): UsageReport {
  // calendar days in the viewer's time zone: today and the days before it — the same days the chart draws
  const { dayOf, midnight } = localDays(o.tz, o.tzOffsetMin);
  const todayStart = midnight(o.now);
  const from = midnight(o.now, o.days - 1);
  const rows = repo.raw.prepare('SELECT u.*, s.cwd AS cwd, s.name AS sname, s.started_at AS sstart, a.type AS atype FROM usage u LEFT JOIN sessions s ON s.id = u.session_id LEFT JOIN agents a ON a.session_id = u.session_id AND a.agent_id = u.agent_id WHERE u.ts >= ?').all(from) as R[];
  const days = new Map<string, DayRow>(), proj = new Map<string, number>(), sess = new Map<string, { id: string; name: string; startedAt?: number; costUsd: number }>();
  const types = new Map<string, number>(), models = new Map<string, { model: string; requests: number; tokens: number; costUsd: number; last: number }>();
  const mix = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
  const win = (): Win => ({ costUsd: 0, tokens: 0, cacheRead: 0 });
  const totals = { today: win(), d7: win(), d30: win() };
  const byType = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
  let saved = 0;
  const roots = repo.branchRoots();
  const d7Start = midnight(o.now, 6), d30Start = midnight(o.now, 29);
  // a conversation's own name, folder, branch and start (a chat branch counts under its original)
  const info = new Map<string, { name: string; cwd?: string; branch?: string; startedAt?: number; task: TaskKey }>();
  const infoOf = (key: string) => {
    let v = info.get(key);
    if (!v && key === BG_KEY) { v = { name: TEMP_PROJECT, cwd: undefined, task: { key: `project:${TEMP_PROJECT}`, kind: 'project', label: TEMP_PROJECT, project: TEMP_PROJECT } }; info.set(key, v); }
    if (!v) {
      const x = repo.raw.prepare('SELECT name, cwd, branch, started_at FROM sessions WHERE id = ?').get(key) as R | undefined;
      v = { name: x?.name ?? key.slice(0, 8), cwd: x?.cwd ?? undefined, branch: x?.branch || undefined, ...(x?.started_at ? { startedAt: Number(x.started_at) } : {}), task: taskKeyOf({ name: x?.name, branch: x?.branch, cwd: x?.cwd }) };
      info.set(key, v);
    }
    return v;
  };
  const tasks = { today: new Map<string, TaskRow>(), d7: new Map<string, TaskRow>(), d30: new Map<string, TaskRow>() };
  const addTask = (m: Map<string, TaskRow>, conv: string, r: R) => {
    const c = infoOf(conv);
    let t = m.get(c.task.key);
    if (!t) { t = { ...c.task, costUsd: 0, tokens: 0, lastActive: 0, sessions: [] }; m.set(c.task.key, t); }
    let s = t.sessions.find(x => x.id === conv);
    if (!s) { s = { id: conv, name: c.name, ...(c.startedAt ? { startedAt: c.startedAt } : {}), ...(c.branch ? { branch: c.branch } : {}), project: projectKey(c.cwd), costUsd: 0, tokens: 0, lastActive: 0 }; t.sessions.push(s); }
    for (const x of [t, s]) { x.costUsd += r.cost_usd; x.tokens += tok(r); x.lastActive = Math.max(x.lastActive, r.ts); }
  };
  for (const r of rows) {
    const p = rate(r, o.prices);
    const day = dayOf(r.ts);
    const d = days.get(day) ?? { day, input: 0, output: 0, cacheWrite: 0, cacheRead: 0, costUsd: 0, costByType: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 }, byModel: {} };
    const dm = (d.byModel[r.model] ??= { requests: 0, tokens: 0, costUsd: 0, last: 0 });
    dm.requests++; dm.tokens += tok(r); dm.costUsd += r.cost_usd; dm.last = Math.max(dm.last, r.ts);
    d.input += r.input; d.output += r.output; d.cacheWrite += r.cache_write + r.cache_write_1h; d.cacheRead += r.cache_read; d.costUsd += r.cost_usd;
    if (p) {
      d.costByType.input += (r.input * p.inputTokens) / 1e6; d.costByType.output += (r.output * p.outputTokens) / 1e6;
      d.costByType.cacheWrite += (r.cache_write * p.promptCacheWriteTokens + r.cache_write_1h * p.promptCacheWrite1hTokens) / 1e6;
      d.costByType.cacheRead += (r.cache_read * p.promptCacheReadTokens) / 1e6;
      // what the cache reads would have cost as fresh input, minus the premium paid to write the cache
      saved += (r.cache_read * (p.inputTokens - p.promptCacheReadTokens) - r.cache_write * (p.promptCacheWriteTokens - p.inputTokens) - r.cache_write_1h * (p.promptCacheWrite1hTokens - p.inputTokens)) / 1e6;
      byType.input += (r.input * p.inputTokens) / 1e6; byType.output += (r.output * p.outputTokens) / 1e6;
      byType.cacheWrite += (r.cache_write * p.promptCacheWriteTokens + r.cache_write_1h * p.promptCacheWrite1hTokens) / 1e6;
      byType.cacheRead += (r.cache_read * p.promptCacheReadTokens) / 1e6;
    }
    days.set(day, d);
    const project = projectKey(r.cwd);
    proj.set(project, (proj.get(project) ?? 0) + r.cost_usd);
    // a dashboard chat branch is part of its conversation: one row, named and dated after the original
    const root = roots.get(r.session_id);
    const key = project === TEMP_PROJECT ? BG_KEY : root ?? r.session_id;
    let s = sess.get(key);
    if (!s && key === BG_KEY) { s = { id: BG_KEY, name: TEMP_PROJECT, costUsd: 0 }; sess.set(key, s); }
    if (!s) {
      const o = root ? (repo.raw.prepare('SELECT name, started_at FROM sessions WHERE id = ?').get(root) as R | undefined) : { name: r.sname, started_at: r.sstart };
      s = { id: key, name: o?.name ?? key.slice(0, 8), ...(o?.started_at ? { startedAt: Number(o.started_at) } : {}), costUsd: 0 };
      sess.set(key, s);
    }
    s.costUsd += r.cost_usd;
    const t = r.agent_id === 'main' ? 'main' : r.atype ?? 'sub-agent';
    types.set(t, (types.get(t) ?? 0) + r.cost_usd);
    const m = models.get(r.model) ?? { model: r.model, requests: 0, tokens: 0, costUsd: 0, last: 0 }; m.requests++; m.tokens += tok(r); m.costUsd += r.cost_usd; m.last = Math.max(m.last, r.ts); models.set(r.model, m);
    mix.input += r.input; mix.output += r.output; mix.cacheWrite += r.cache_write + r.cache_write_1h; mix.cacheRead += r.cache_read;
    const add = (w: Win) => { w.costUsd += r.cost_usd; w.tokens += tok(r); w.cacheRead += r.cache_read; };
    if (r.ts >= todayStart) { add(totals.today); addTask(tasks.today, key, r); }
    if (r.ts >= d7Start) { add(totals.d7); addTask(tasks.d7, key, r); }
    if (r.ts >= d30Start) { add(totals.d30); addTask(tasks.d30, key, r); }
  }
  const tools = repo.raw.prepare("SELECT tool, COUNT(*) AS n FROM events WHERE kind = 'tool_call' AND ts >= ? AND tool IS NOT NULL GROUP BY tool").all(from) as R[];
  const tmap = new Map<string, number>();
  for (const t of tools) { const name = String(t.tool).startsWith('mcp__') ? 'mcp:' + String(t.tool).split('__')[1] : String(t.tool); tmap.set(name, (tmap.get(name) ?? 0) + Number(t.n)); }
  // the plan's 5-hour / weekly windows: what the same work cost at API prices since each started
  const windowCost: UsageReport['windowCost'] = {}, windowTop: UsageReport['windowTop'] = {};
  for (const w of ['fiveHour', 'sevenDay'] as const) {
    const start = o.windows?.[w];
    if (start === undefined || start < from || start > o.now) continue;
    windowCost[w] = Number((repo.raw.prepare('SELECT COALESCE(SUM(cost_usd), 0) AS c FROM usage WHERE ts >= ? AND ts <= ?').get(start, o.now) as R).c);
    // who used the window: the same requests, by conversation
    const by = new Map<string, number>();
    for (const r of repo.raw.prepare('SELECT u.session_id, s.cwd, SUM(u.cost_usd) AS c FROM usage u LEFT JOIN sessions s ON s.id = u.session_id WHERE u.ts >= ? AND u.ts <= ? GROUP BY u.session_id').all(start, o.now) as R[]) {
      const key = projectKey(r.cwd) === TEMP_PROJECT ? BG_KEY : roots.get(r.session_id) ?? r.session_id;
      by.set(key, (by.get(key) ?? 0) + Number(r.c));
    }
    windowTop[w] = [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id, costUsd]) => { const c = infoOf(id); return { id, name: c.name, ...(c.startedAt ? { startedAt: c.startedAt } : {}), costUsd }; });
  }
  const taskList = (m: Map<string, TaskRow>) => [...m.values()].map(t => ({ ...t, sessions: t.sessions.sort((a, b) => b.costUsd - a.costUsd) })).sort((a, b) => b.costUsd - a.costUsd);
  const desc = <T,>(a: [string, number][]) => a.sort((x, y) => y[1] - x[1]);
  return {
    byDay: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)),
    byProject: desc([...proj.entries()]).slice(0, 8),
    bySession: [...sess.values()].sort((a, b) => b.costUsd - a.costUsd).slice(0, 8),
    byAgentType: desc([...types.entries()]),
    byModel: [...models.values()].sort((a, b) => b.costUsd - a.costUsd),
    topTools: desc([...tmap.entries()]).slice(0, 10),
    cacheSavedUsd: saved, totals, tokenMix: mix, windowCost, windowTop,
    byTask: { today: taskList(tasks.today), d7: taskList(tasks.d7), d30: taskList(tasks.d30) }, costByType: Object.fromEntries(Object.entries(byType).map(([k, v]) => [k, Math.round(v * 1e6) / 1e6])) as UsageReport['costByType'],
  };
}

export interface CostPart { tokens: number; usd: number }
export interface CostBreakdown { input: CostPart; output: CostPart; cacheWrite: CostPart; cacheRead: CostPart }

/** Where a session's cost goes, by token type (same prices as the totals), so tokens and dollars can be read together. */
export function costBreakdown(repo: Repo, sessionId: string | string[], prices: PriceTable): CostBreakdown {
  const b: CostBreakdown = { input: { tokens: 0, usd: 0 }, output: { tokens: 0, usd: 0 }, cacheWrite: { tokens: 0, usd: 0 }, cacheRead: { tokens: 0, usd: 0 } };
  const ids = Array.isArray(sessionId) ? sessionId : [sessionId];
  for (const r of repo.raw.prepare(`SELECT * FROM usage WHERE session_id IN (${ids.map(() => '?').join(',')})`).all(...ids) as R[]) {
    const p = rate(r, prices);
    b.input.tokens += r.input; b.output.tokens += r.output; b.cacheWrite.tokens += r.cache_write + r.cache_write_1h; b.cacheRead.tokens += r.cache_read;
    if (!p) continue;
    b.input.usd += (r.input * p.inputTokens) / 1e6; b.output.usd += (r.output * p.outputTokens) / 1e6;
    b.cacheWrite.usd += (r.cache_write * p.promptCacheWriteTokens + r.cache_write_1h * p.promptCacheWrite1hTokens) / 1e6;
    b.cacheRead.usd += (r.cache_read * p.promptCacheReadTokens) / 1e6;
  }
  for (const k of Object.keys(b) as (keyof CostBreakdown)[]) b[k].usd = Math.round(b[k].usd * 1e6) / 1e6;
  return b;
}
