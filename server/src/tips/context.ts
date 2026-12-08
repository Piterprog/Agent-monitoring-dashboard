import { MAIN, type ClaudeCodeNews, type LiveSession, type Limits, type Tip, type TipAction } from '@av/shared';
import type { Repo } from '../db/repo.js';
import type { ToolkitReport } from '../ingest/toolkit.js';
import type { CatalogPlugin } from '../ingest/pluginCatalog.js';
import type { WorkSignal } from './pluginMap.js';
import { cmdHead } from '../ingest/cmdHead.js';

/** A rule noticed something. The engine turns it into a Tip with the catalog's wording. */
export interface TipHit {
  rule: string;
  /** what a rest applies to: the session id, plugin, command prefix, MCP server… or '*' */
  subject: string;
  sessionId?: string;
  /** a new episode makes a new key (a new compaction, a new day…) */
  episode: string;
  /** the evidence, from the user's own data */
  why: string;
  /** overrides the catalog's action (a concrete rule, a plugin's install command) */
  action?: TipAction;
  urgent?: boolean;
  plugin?: Tip['plugin'];
}

/** DB aggregates, refreshed every ≤ 10 minutes. */
export interface HistoryFacts {
  /** open session → auto compactions */
  compactions: Map<string, number>;
  /** open session → most Read / Grep / Glob calls by the main conversation in one prompt (sessions with sub-agents left out) */
  searchBursts: Map<string, number>;
  friction: Map<string, { interrupts: number; denied: number; edits: number }>;
  /** open session → its most failing tool */
  toolErrors: Map<string, { tool: string; n: number }>;
  /** Opus's share of the last 7 days' usage (cost-weighted, like "who spends") */
  opusShare7d: number;
  /** sessions of the last 7 days with at most 3 prompts */
  shortSessions7d: number;
  work: Record<WorkSignal, number>;
  /** the window the work counts cover: min(14, retention) */
  windowDays: number;
}

export interface TipContext {
  now: number;
  sessions: LiveSession[];
  limits: Limits | null;
  toolkit: ToolkitReport | null;
  history: HistoryFacts | null;
  catalog: CatalogPlugin[] | null;
  /** Bash command prefix → approvals asked in the last 7 days */
  asks: Map<string, number>;
  /** sessions the dashboard has seen in total */
  sessionCount: number;
  /** the installed Claude Code against its changelog (update check on) */
  claudeCode?: ClaudeCodeNews | null;
}

const DAY = 86_400_000;
/** a threshold for `fullDays` of data, scaled to the days that exist (never below 2) */
export function scaled(threshold: number, fullDays: number, windowDays: number): number {
  if (windowDays >= fullDays) return threshold;
  return Math.max(2, Math.ceil(threshold * windowDays / fullDays));
}

/** open = a card that is not closed */
export const isOpen = (s: LiveSession) => s.status !== 'ended';

const WORK0: Record<WorkSignal, number> = { commits: 0, prs: 0, ts: 0, py: 0, go: 0, rs: 0, frontend: 0, browserTests: 0, securityPaths: 0, featureSessions: 0, newUser: 0 };
export function emptyFacts(windowDays: number): HistoryFacts {
  return { compactions: new Map(), searchBursts: new Map(), friction: new Map(), toolErrors: new Map(), opusShare7d: 0, shortSessions7d: 0, work: { ...WORK0 }, windowDays };
}

const EDIT = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);
const SEARCH = new Set(['Read', 'Grep', 'Glob']);
const EXT: [RegExp, WorkSignal][] = [[/\.(ts|tsx|js|jsx|mjs|cjs)$/i, 'ts'], [/\.py$/i, 'py'], [/\.go$/i, 'go'], [/\.rs$/i, 'rs']];
const FRONTEND = /\.(tsx|jsx|css|scss|html|vue|svelte)$/i;
const SECURITY = /(^|[\/_.-])(auth|crypto|security|session|token)s?([\/_.-]|$)/i;
type Row = Record<string, any>;
const parse = (x: unknown): Row => { try { return x ? JSON.parse(String(x)) : {}; } catch { return {}; } };

/** Every aggregate the history rules need, from indexed queries over the retention window. */
export function historyFacts(repo: Repo, now: number, retentionDays: number, openIds: string[]): HistoryFacts {
  const windowDays = Math.min(14, retentionDays);
  const f = emptyFacts(windowDays);
  const db = repo.raw, from = now - windowDays * DAY;

  // work signals: edited paths and Bash commands (targets only, never contents)
  const editFiles = new Map<string, Set<string>>(), editCount = new Map<string, number>();
  for (const r of db.prepare("SELECT session_id, tool, target FROM events WHERE ts >= ? AND kind = 'tool_call' AND tool IN ('Edit','MultiEdit','Write','NotebookEdit','Bash') AND target IS NOT NULL").all(from) as Row[]) {
    const t = String(r.target);
    if (r.tool === 'Bash') {
      const t = cmdHead(String(r.target)); // the command itself, not its heredoc or quoted text
      if (/\bgit\s+(commit|push)\b|\bgh\s+pr\s+create\b/.test(t)) f.work.commits++;
      if (/\bgh\s+pr\s+create\b/.test(t)) f.work.prs++;
      if (/\b(playwright|cypress)\b/.test(t)) f.work.browserTests++;
      continue;
    }
    for (const [re, sig] of EXT) if (re.test(t)) f.work[sig]++;
    if (FRONTEND.test(t)) f.work.frontend++;
    if (SECURITY.test(t)) f.work.securityPaths++;
    const sid = String(r.session_id);
    (editFiles.get(sid) ?? editFiles.set(sid, new Set()).get(sid)!).add(t);
    editCount.set(sid, (editCount.get(sid) ?? 0) + 1);
  }
  for (const [sid, n] of editCount) if (n >= 30 && (editFiles.get(sid)?.size ?? 0) >= 10) f.work.featureSessions++;

  // model mix of the last 7 days (cost-weighted) and short sessions
  const week = now - Math.min(7, retentionDays) * DAY;
  let all = 0, opus = 0;
  for (const r of db.prepare('SELECT model, SUM(cost_usd) AS c FROM usage WHERE ts >= ? GROUP BY model').all(week) as Row[]) {
    const c = Number(r.c) || 0; all += c; if (/opus/i.test(String(r.model ?? ''))) opus += c;
  }
  f.opusShare7d = all > 0 ? opus / all : 0;
  f.shortSessions7d = Number((db.prepare("SELECT COUNT(*) AS n FROM (SELECT session_id FROM events WHERE ts >= ? AND kind = 'prompt' GROUP BY session_id HAVING COUNT(*) <= 3)").get(week) as Row).n) || 0;

  // per open session: compactions, search bursts, friction, failing tools
  if (!openIds.length) return f;
  const ids = openIds.slice(0, 200), q = ids.map(() => '?').join(',');
  const rows = db.prepare(`SELECT session_id, agent_id, kind, tool, target, extra FROM events WHERE session_id IN (${q}) AND ts >= ? AND kind IN ('prompt','tool_call','agent_spawn','tool_result','permission_denied','compact') ORDER BY session_id, ts`).all(...ids, from) as Row[];
  const spawned = new Set<string>(), burst = new Map<string, number>(), toolOf = new Map<string, string>(), errs = new Map<string, Map<string, number>>(), streak = new Map<string, Map<string, number>>();
  // failing tools: the longest run of failures in a row of one tool within one prompt (a retry loop), not failures spread over the session
  for (const r of rows) {
    const sid = String(r.session_id), x = parse(r.extra);
    if (r.kind === 'agent_spawn') spawned.add(sid);
    if (r.kind === 'compact' && r.target === 'auto') f.compactions.set(sid, (f.compactions.get(sid) ?? 0) + 1);
    const fr = f.friction.get(sid) ?? { interrupts: 0, denied: 0, edits: 0 };
    if (r.kind === 'permission_denied') fr.denied++;
    if (r.kind === 'tool_call') {
      if (x.callId && r.tool) toolOf.set(String(x.callId), String(r.tool));
      if (EDIT.has(String(r.tool))) fr.edits++;
      if (r.agent_id === MAIN && SEARCH.has(String(r.tool))) {
        const n = (burst.get(sid) ?? 0) + 1; burst.set(sid, n);
        f.searchBursts.set(sid, Math.max(f.searchBursts.get(sid) ?? 0, n));
      }
    }
    if (r.kind === 'prompt') burst.set(sid, 0);
    if (r.kind === 'tool_result') {
      if (x.interrupted) fr.interrupts++;
      else if (x.ok === false) {
        const tool = String(r.tool ?? (x.callId ? toolOf.get(String(x.callId)) : undefined) ?? 'a tool');
        const run = (streak.get(sid) ?? streak.set(sid, new Map()).get(sid)!), k = (run.get(tool) ?? 0) + 1;
        run.set(tool, k);
        const m = errs.get(sid) ?? errs.set(sid, new Map()).get(sid)!;
        m.set(tool, Math.max(m.get(tool) ?? 0, k));
      } else if (x.ok === true) {
        // a success ends that tool's run of failures
        const tool = String(r.tool ?? (x.callId ? toolOf.get(String(x.callId)) : undefined) ?? 'a tool');
        streak.get(sid)?.delete(tool);
      }
    }
    if (r.kind === 'prompt') streak.delete(sid); // a new prompt starts over
    if (fr.interrupts || fr.denied || fr.edits) f.friction.set(sid, fr);
  }
  for (const sid of spawned) f.searchBursts.delete(sid);
  for (const [sid, m] of errs) {
    const [tool, n] = [...m].sort((a, b) => b[1] - a[1])[0]!;
    f.toolErrors.set(sid, { tool, n });
  }
  return f;
}
