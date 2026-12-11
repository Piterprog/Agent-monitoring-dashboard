import type { AvEvent, EventKind, LimitSample, LimitWarning, LimitWindow, LiveAgent, Profile, SessionSummary, Settings, Source, UsageRec } from '@av/shared';
import type { Db } from './db.js';
import type { FileChange, FileChangesResponse, FileSummary } from '@av/shared';
import type { ChatFolder, ChatFolderColor, CloudSession, ChatFolders } from '@av/shared';
import type { FileCall, FileResult } from '../ingest/fileChanges.js';
import { BACKGROUND_HIDE, BACKGROUND_SQL, isBackgroundCwd } from '@av/shared';

export interface TipStateRow { rule: string; state: 'dismissed' | 'snoozed' | 'acted' | 'shown'; until: number | null; firstAt: number; shownAt: number | null; actedAt: number | null }
export interface TipRestRow { rule: string; subject: string; until: number | null; reason: 'acted' | 'adopted' | 'muted' }

export const DEFAULT_SETTINGS: Settings = {
  retentionDays: 14,
  theme: 'light',
  view: 'graph',
  plan: null,
  planPriceUsd: null,
  planConfirmed: false,
  notifyLimits: true,
  showCost: false,
  showBackground: false,
  checkUpdates: true,
  tips: 'on',
  sessionFilter: 'all',
  dailyBudgetUsd: null,
  notifyApproval: true,
  notifyFinished: true,
  notifySound: false,
  remindEveryMin: 5,
  alertStuckMin: 10,
  alertWaitMin: 5,
  notifyDaySummary: false,
  daySummaryAt: '18:00',
  customHost: null,
};

export interface SessionUpsert {
  id: string; name: string; cwd: string; branch: string; source: Source;
  startedAt: number; lastEventAt: number; endedAt?: number | null;
  permissionMode?: string;
  continuesFrom?: string;
  startedProvisional?: boolean;
}
export interface AgentUpsert {
  id: string; parentId: string | null; type: string; description: string; task: string;
  startedAt: number; endedAt?: number;
}
/** before + beforeId = a cursor: strictly older than the event (before, beforeId) in the (ts DESC, id DESC) order, so events
 *  sharing a millisecond are paged without gaps or repeats. before alone = ts < before. */
export interface EventQuery { sessionId?: string; agentId?: string; kind?: EventKind; kinds?: EventKind[]; text?: string; before?: number; beforeId?: string; limit: number }
export interface SessionQuery { from?: number; to?: number; cwd?: string; branch?: string; limit: number }

const EXTRA_KEYS = ['ok', 'exitCode', 'durationMs', 'interrupted', 'timedOut', 'added', 'removed', 'snippet', 'output', 'callId', 'sched', 'prs'] as const;

type Row = Record<string, any>;

/**
 * Every session with the conversation it belongs to: a dashboard chat copy (session_forks) belongs to its original while
 * the original is stored (forks are recorded against the original, so one level is enough); anything else to itself.
 */
const GROUPS = `SELECT s.id AS id, CASE WHEN f.fork_of IS NOT NULL AND f.own = 0 AND f.fork_of <> s.id AND EXISTS (SELECT 1 FROM sessions o WHERE o.id = f.fork_of)
    THEN f.fork_of ELSE s.id END AS root FROM sessions s LEFT JOIN session_forks f ON f.id = s.id`;
/** an original's conversation (by its id) up to a time: the part a fork of yours starts with (args: root, before) */
const INHERITED = `(session_id IN (SELECT id FROM (${GROUPS}) g WHERE g.root = ?) AND ts < ?)`;

export class Repo {
  constructor(private db: Db) {}

  getProfile(): Profile | null {
    const r = this.db.prepare('SELECT name, created_at FROM profile WHERE id = 1').get() as Row | undefined;
    return r ? { name: r.name, createdAt: r.created_at } : null;
  }

  setProfile(name: string): Profile {
    const now = Date.now();
    this.db.prepare('INSERT INTO profile (id, name, created_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name').run(name, now);
    return this.getProfile()!;
  }

  getSettings(): Settings {
    const rows = this.db.prepare('SELECT key, value FROM settings').all() as Row[];
    const s: Settings = { ...DEFAULT_SETTINGS };
    for (const r of rows) if (r.key in s) (s as any)[r.key] = JSON.parse(r.value);
    if ((s.view as string) === 'cards' || (s.view as string) === 'wall') s.view = 'graph'; // Session Cards and Wall views were removed
    if ((s.sessionFilter as string) === 'active') s.sessionFilter = 'all'; // old Active / Inactive tabs
    if ((s.sessionFilter as string) === 'ended') s.sessionFilter = 'quiet';
    return s;
  }

  updateSettings(p: Partial<Settings>): Settings {
    const st = this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    for (const [k, v] of Object.entries(p)) if (k in DEFAULT_SETTINGS && v !== undefined) st.run(k, JSON.stringify(v));
    return this.getSettings();
  }

  /** Inserts new events and returns only those actually inserted (duplicates by id are ignored). Events of a session
   *  removed from the dashboard are skipped unless they are newer than the removal. */
  insertEvents(events: AvEvent[]): AvEvent[] {
    const st = this.db.prepare(`INSERT OR IGNORE INTO events (id, ts, session_id, agent_id, kind, tool, target, extra)
      SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM hidden_sessions h WHERE h.id = ? AND ? <= h.hidden_at)`);
    // an event read again (after a parser change) refreshes what is stored, but is not new: it is not returned
    const up = this.db.prepare('UPDATE events SET tool = ?, target = ?, extra = ? WHERE id = ?');
    const out: AvEvent[] = [];
    this.tx(() => {
      for (const e of events) {
        const extra: Row = {};
        for (const k of EXTRA_KEYS) if (e[k] !== undefined) extra[k] = e[k];
        const x = Object.keys(extra).length ? JSON.stringify(extra) : null;
        const r = st.run(e.id, e.ts, e.sessionId, e.agentId, e.kind, e.tool ?? null, e.target ?? null, x, e.sessionId, e.ts);
        if (Number(r.changes)) out.push(e); else up.run(e.tool ?? null, e.target ?? null, x, e.id);
      }
    });
    return out;
  }

  /** When the transcript parser learns new fields, every file is read again once (inserts are idempotent). */
  ensureParserVersion(v: number): boolean {
    const r = this.db.prepare("SELECT value FROM settings WHERE key = 'parserVersion'").get() as Row | undefined;
    if (r && Number(r.value) === v) return false;
    this.tx(() => {
      this.db.prepare('DELETE FROM file_offsets').run();
      this.db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('parserVersion', ?)").run(String(v));
    });
    return true;
  }

  insertUsage(recs: UsageRec[]): UsageRec[] {
    const st = this.db.prepare(`INSERT OR IGNORE INTO usage (key, ts, session_id, agent_id, model, input, output, cache_write, cache_write_1h, cache_read, speed, service_tier, cost_usd, effort)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    // a request read again (a newer parser) may now know its effort: filled in, but it is not a new request
    const fill = this.db.prepare('UPDATE usage SET effort = ? WHERE key = ? AND effort IS NULL');
    const out: UsageRec[] = [];
    this.tx(() => {
      for (const u of recs) {
        const r = st.run(u.key, u.ts, u.sessionId, u.agentId, u.model, u.input, u.output, u.cacheWrite, u.cacheWrite1h, u.cacheRead, u.speed ?? null, u.serviceTier ?? null, u.costUsd ?? 0, u.effort ?? null);
        if (Number(r.changes)) out.push(u);
        else if (u.effort) fill.run(u.effort, u.key);
      }
    });
    return out;
  }

  /** Re-prices every stored request with `cost` (the current price table): a price fix also reaches old usage. Returns rows changed. */
  recostUsage(cost: (u: UsageRec) => number): number {
    const rows = this.db.prepare('SELECT key, ts, session_id, agent_id, model, input, output, cache_write, cache_write_1h, cache_read, speed, service_tier, cost_usd FROM usage').all() as Record<string, any>[];
    const up = this.db.prepare('UPDATE usage SET cost_usd = ? WHERE key = ?');
    let n = 0;
    this.tx(() => {
      for (const r of rows) {
        const c = cost({ key: r.key, ts: r.ts, sessionId: r.session_id, agentId: r.agent_id, model: r.model, input: r.input, output: r.output, cacheWrite: r.cache_write, cacheWrite1h: r.cache_write_1h, cacheRead: r.cache_read, ...(r.speed ? { speed: r.speed } : {}), ...(r.service_tier ? { serviceTier: r.service_tier } : {}) });
        if (Math.abs(c - Number(r.cost_usd)) > 1e-12) { up.run(c, r.key); n++; }
      }
    });
    return n;
  }

  upsertSession(s: SessionUpsert): void {
    // a provisional start (housekeeping lines only) gives way to the first real exchange; rows from before this column count as provisional
    this.db.prepare(`INSERT INTO sessions (id, name, cwd, branch, source, started_at, last_event_at, ended_at, permission_mode, continues_from, started_provisional) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, cwd = excluded.cwd, branch = excluded.branch,
        source = CASE WHEN sessions.source IS NULL OR sessions.source IN ('', 'other') THEN excluded.source ELSE sessions.source END,
        started_at = CASE WHEN COALESCE(sessions.started_provisional, 1) = 1 AND excluded.started_provisional = 0 THEN excluded.started_at
          WHEN COALESCE(sessions.started_provisional, 1) = 0 AND excluded.started_provisional = 1 THEN sessions.started_at
          ELSE MIN(sessions.started_at, excluded.started_at) END,
        started_provisional = MIN(COALESCE(sessions.started_provisional, 1), excluded.started_provisional), last_event_at = MAX(sessions.last_event_at, excluded.last_event_at),
        ended_at = COALESCE(excluded.ended_at, sessions.ended_at), permission_mode = COALESCE(excluded.permission_mode, sessions.permission_mode), continues_from = COALESCE(sessions.continues_from, excluded.continues_from)`)
      .run(s.id, s.name, s.cwd, s.branch, s.source, s.startedAt, s.lastEventAt, s.endedAt ?? null, s.permissionMode ?? null, s.continuesFrom ?? null, s.startedProvisional ? 1 : 0);
  }

  upsertAgent(sessionId: string, a: AgentUpsert): void {
    this.db.prepare(`INSERT INTO agents (session_id, agent_id, parent_id, type, description, task, started_at, ended_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(session_id, agent_id) DO UPDATE SET parent_id = excluded.parent_id, type = excluded.type, description = excluded.description,
        task = CASE WHEN excluded.task <> '' THEN excluded.task ELSE agents.task END,
        started_at = MIN(agents.started_at, excluded.started_at), ended_at = CASE WHEN excluded.ended_at IS NULL THEN agents.ended_at WHEN agents.ended_at IS NULL THEN excluded.ended_at ELSE MAX(excluded.ended_at, agents.ended_at) END`)
      .run(sessionId, a.id, a.parentId, a.type, a.description, a.task, a.startedAt, a.endedAt ?? null);
  }

  /** `withBranches`: a session's journal includes its dashboard chat branches (copies folded into it) */
  listEvents(q: EventQuery, opts: { withBranches?: boolean } = {}): AvEvent[] {
    const where: string[] = [];
    const args: (string | number)[] = [];
    // a branch asked for by its own id is just that branch (its root is the original)
    if (q.sessionId && opts.withBranches) {
      const own = `session_id = ? OR session_id IN (SELECT id FROM (${GROUPS}) g WHERE g.root = ?)`;
      args.push(q.sessionId, q.sessionId);
      const up = this.inherited(q.sessionId);
      for (const u of up) args.push(u.root, u.before);
      where.push(`(${[own, ...up.map(() => INHERITED)].join(' OR ')})`);
    }
    else if (q.sessionId) { where.push('session_id = ?'); args.push(q.sessionId); }
    if (q.agentId) { where.push('agent_id = ?'); args.push(q.agentId); }
    if (q.kind) { where.push('kind = ?'); args.push(q.kind); }
    if (q.kinds?.length) { where.push(`kind IN (${q.kinds.map(() => '?').join(',')})`); args.push(...q.kinds); }
    if (q.before && q.beforeId) { where.push('(ts < ? OR (ts = ? AND id < ?))'); args.push(q.before, q.before, q.beforeId); }
    else if (q.before) { where.push('ts < ?'); args.push(q.before); }
    // the text of answers and errors (snippet) counts too, but not the JSON keys around it
    if (q.text) { where.push("(LOWER(COALESCE(tool,'')) LIKE ? OR LOWER(COALESCE(target,'')) LIKE ? OR LOWER(COALESCE(json_extract(extra, '$.snippet'),'')) LIKE ?)"); const t = `%${q.text.toLowerCase()}%`; args.push(t, t, t); }
    const sql = `SELECT * FROM events ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ts DESC, id DESC LIMIT ?`;
    args.push(Math.min(Math.max(q.limit, 1), 1000));
    return (this.db.prepare(sql).all(...args) as Row[]).map(rowToEvent);
  }

  /** A fork you made: Claude Code copies the conversation into it with the same line ids, so those lines are stored under
   *  the original (once). The fork starts with each original's conversation up to the fork (and so on up, 5 levels). */
  private inherited(id: string): { root: string; before: number }[] {
    const out: { root: string; before: number }[] = [];
    for (let x = id, i = 0; i < 5; i++) {
      const f = this.db.prepare('SELECT fork_of FROM session_forks WHERE id = ? AND own = 1').get(x) as Row | undefined;
      const t = this.firstTs(x);
      if (!f || t == null) break;
      out.push({ root: f.fork_of as string, before: t });
      x = f.fork_of as string;
    }
    return out;
  }

  private firstTs(id: string): number | null {
    const r = this.db.prepare('SELECT MIN(ts) AS t FROM events WHERE session_id = ?').get(id) as Row | undefined;
    return r?.t == null ? null : Number(r.t);
  }

  /** Archived: hidden, with no activity since. */
  private isHidden(id: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM hidden_sessions h JOIN sessions s ON s.id = h.id WHERE h.id = ? AND s.last_event_at <= h.hidden_at').get(id);
  }

  /** The events of `id` before this time are the start of a fork of yours that is still shown (or of a fork of it):
   *  an archive keeps them. -Infinity when no shown fork needs them. */
  private neededBefore(id: string, depth = 0): number {
    let keep = -Infinity;
    if (depth >= 5) return keep;
    for (const r of this.db.prepare('SELECT id FROM session_forks WHERE fork_of = ? AND own = 1').all(id) as Row[]) {
      const f = r.id as string;
      const t = this.firstTs(f);
      if (t == null) continue;
      if (!this.isHidden(f) || this.neededBefore(f, depth + 1) > -Infinity) keep = Math.max(keep, t);
    }
    return keep;
  }

  /** One row per conversation: a dashboard chat copy is folded into its original (`fold: false` lists every session on its own). */
  listSessions(q: SessionQuery, opts: { fold?: boolean } = {}): SessionSummary[] {
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (q.from) { where.push('s.last_event_at >= ?'); args.push(q.from); }
    if (q.to) { where.push('s.started_at <= ?'); args.push(q.to); }
    if (q.cwd) { where.push('s.cwd = ?'); args.push(q.cwd); }
    if (q.branch) { where.push('s.branch LIKE ?'); args.push(`%${q.branch}%`); }
    return this.selectSessions(where, args, q.from, q.limit, opts.fold !== false);
  }

  /** The stored folder and branch of a session (hidden ones too), or null. */
  /** the folders of your sessions, the most recently used first (a new session starts in one of them) */
  recentFolders(limit = 30): { cwd: string; name: string; lastUsed: number; sessions: number }[] {
    const rows = this.db.prepare(`SELECT cwd, MAX(COALESCE(last_event_at, started_at)) AS last, COUNT(*) AS n FROM sessions
      WHERE cwd IS NOT NULL AND cwd <> '' GROUP BY cwd ORDER BY last DESC`).all() as { cwd: string; last: number; n: number }[];
    const show = this.getSettings().showBackground; // background runs' temp folders: not offered while they are hidden
    // Claude Code's and the dashboard's own folders: the bridge never starts a session there
    return rows.filter(r => !/\/\.(claude|agents-view)(\/|$)/.test(r.cwd) && (show || !isBackgroundCwd(r.cwd))).slice(0, limit).map(r => ({ cwd: r.cwd, name: r.cwd.split(/[\\/]/).filter(Boolean).pop() ?? r.cwd, lastUsed: Number(r.last), sessions: Number(r.n) }));
  }

  sessionPlace(id: string): { cwd: string; branch: string } | null {
    return (this.db.prepare('SELECT cwd, branch FROM sessions WHERE id = ?').get(id) as { cwd: string; branch: string } | undefined) ?? null;
  }

  /** One session, the same shape listSessions gives it (null when missing or hidden); a dashboard copy gives its whole conversation. */
  getSessionSummary(id: string): SessionSummary | null {
    const r = this.db.prepare(`SELECT root FROM (${GROUPS}) g WHERE g.id = ?`).get(id) as Row | undefined;
    return this.selectSessions(['s.id = ?'], [r?.root ?? id], undefined, 1)[0] ?? null;
  }

  /** Where a dashboard chat for a stored (not live) conversation goes: its part with the newest activity, continued in place. */
  chatTarget(id: string): { root: string; resume: string; cwd: string } | null {
    const r = this.db.prepare(`SELECT root FROM (${GROUPS}) g WHERE g.id = ?`).get(id) as Row | undefined;
    if (!r) return null;
    const head = this.db.prepare(`SELECT m.id, m.cwd FROM (${GROUPS}) g JOIN sessions m ON m.id = g.id WHERE g.root = ? ORDER BY m.last_event_at DESC, (m.id = g.root) DESC LIMIT 1`).get(r.root) as Row;
    return { root: r.root, resume: head.id, cwd: head.cwd };
  }

  private selectSessions(where: string[], args: (string | number)[], from: number | undefined, limit: number, fold = true): SessionSummary[] {
    // a conversation = an original and its dashboard chat copies (g.root); folded, `s` is one row per conversation with
    // the newest activity of any part, and the sums run over all its parts (usage is keyed by message id:requestId,
    // so the history a copy repeats is stored once — the sums never count it twice)
    const g = fold ? GROUPS : 'SELECT id, id AS root FROM sessions';
    // an archived branch is out of the conversation's totals (the live card leaves it out too); its cost stays in Usage
    const members = 'SELECT gv.id FROM gv WHERE gv.root = s.id';
    // hidden sessions stay hidden until their transcript shows activity after the hide
    const conds = ['NOT EXISTS (SELECT 1 FROM hidden_sessions h WHERE h.id = s.id AND s.last_event_at <= h.hidden_at)', ...where];
    const sql = `WITH g AS (${g}),
      gv AS MATERIALIZED (SELECT g.id, g.root FROM g JOIN sessions m ON m.id = g.id WHERE g.id = g.root OR NOT EXISTS (SELECT 1 FROM hidden_sessions h WHERE h.id = g.id AND m.last_event_at <= h.hidden_at)),
      conv AS (SELECT r.id, r.name, r.cwd, r.branch, r.source, r.started_at, r.permission_mode, r.continues_from, r.started_provisional,
        (SELECT MAX(m.last_event_at) FROM g JOIN sessions m ON m.id = g.id WHERE g.root = r.id) AS last_event_at,
        (SELECT m.ended_at FROM g JOIN sessions m ON m.id = g.id WHERE g.root = r.id ORDER BY m.last_event_at DESC, (m.id = g.root) DESC LIMIT 1) AS ended_at,
        (SELECT m.id FROM g JOIN sessions m ON m.id = g.id WHERE g.root = r.id ORDER BY m.last_event_at DESC, (m.id = g.root) DESC LIMIT 1) AS head
        FROM sessions r JOIN g ON g.id = r.id WHERE g.root = r.id)
      SELECT s.*,
        (SELECT COUNT(*) FROM agents a WHERE a.session_id IN (${members})) AS agents,
        (SELECT COALESCE(SUM(input + output + cache_write + cache_write_1h), 0) FROM usage u WHERE u.session_id IN (${members})) AS tokens,
        (SELECT COALESCE(SUM(cache_read), 0) FROM usage u WHERE u.session_id IN (${members})) AS cache_read_tokens,
        (SELECT COALESCE(SUM(cost_usd), 0) FROM usage u WHERE u.session_id IN (${members})) AS cost,
        (SELECT fork_of FROM session_forks f WHERE f.id = s.id) AS fork_of,
        (SELECT own FROM session_forks f WHERE f.id = s.id) AS fork_own,
        (SELECT COALESCE(SUM(cost_usd), 0) FROM usage u WHERE u.session_id IN (${members}) AND u.ts >= ?) AS period_cost
      FROM conv s WHERE ${conds.join(' AND ')} ORDER BY s.last_event_at DESC LIMIT ?`;
    // from ?? 0 binds period_cost in the SELECT list
    const rows = (this.db.prepare(sql).all(from ?? 0, ...args, limit) as Row[]).map(r => ({
      id: r.id, ...(r.permission_mode ? { permissionMode: r.permission_mode } : {}), ...(r.continues_from ? { continuesFrom: r.continues_from } : {}), name: r.name, cwd: r.cwd, branch: r.branch, source: r.source, startedAt: r.started_at,
      endedAt: r.ended_at ?? null, lastEventAt: r.last_event_at, agents: Number(r.agents), tokens: Number(r.tokens), cacheReadTokens: Number(r.cache_read_tokens), costUsd: Number(r.cost), ...(r.started_provisional !== 0 ? { startedProvisional: true } : {}), ...(r.fork_of && (r.fork_own === 1 || !(fold && this.hasSession(r.fork_of))) ? { forkOf: r.fork_of, ...(r.fork_own === 1 ? { forkOwn: true as const } : {}) } : {}), ...(from ? { periodCostUsd: Number(r.period_cost) } : {}),
      ...(r.head && r.head !== r.id ? { resumeId: r.head as string } : {}),
    } as SessionSummary));
    if (!fold || !rows.length) return rows;
    // each branch on its own: its own requests only
    const br = this.db.prepare(`WITH g AS (${GROUPS}) SELECT g.root, m.id, m.started_at, m.last_event_at,
        (SELECT COALESCE(SUM(input + output + cache_write + cache_write_1h), 0) FROM usage u WHERE u.session_id = m.id) AS tokens,
        (SELECT COALESCE(SUM(cache_read), 0) FROM usage u WHERE u.session_id = m.id) AS cache_read_tokens,
        (SELECT COALESCE(SUM(cost_usd), 0) FROM usage u WHERE u.session_id = m.id) AS cost
      FROM g JOIN sessions m ON m.id = g.id WHERE g.root <> g.id
        AND NOT EXISTS (SELECT 1 FROM hidden_sessions h WHERE h.id = m.id AND m.last_event_at <= h.hidden_at)
      ORDER BY m.started_at, m.id`).all() as Row[];
    for (const r of rows) {
      const mine = br.filter(b => b.root === r.id);
      if (mine.length) r.branches = mine.map(b => ({ id: b.id, startedAt: b.started_at, lastEventAt: b.last_event_at, tokens: Number(b.tokens), cacheReadTokens: Number(b.cache_read_tokens), costUsd: Number(b.cost) }));
    }
    return rows;
  }

  /** The session ids of one conversation: the original first, then its dashboard chat branches (oldest first). */
  conversationIds(id: string): string[] {
    const r = this.db.prepare(`SELECT root FROM (${GROUPS}) g WHERE g.id = ?`).get(id) as Row | undefined;
    const root = (r?.root as string | undefined) ?? id;
    const br = this.db.prepare(`SELECT g.id FROM (${GROUPS}) g JOIN sessions m ON m.id = g.id WHERE g.root = ? AND g.id <> g.root ORDER BY m.started_at, m.id`).all(root) as Row[];
    return [root, ...br.map(b => b.id as string)];
  }

  /** Each dashboard chat branch → the conversation (original) it belongs to; sessions that are their own conversation are left out. */
  branchRoots(): Map<string, string> {
    return new Map((this.db.prepare(`SELECT id, root FROM (${GROUPS}) g WHERE g.root <> g.id`).all() as Row[]).map(r => [r.id as string, r.root as string]));
  }

  private hasSession(id: string): boolean { return !!this.db.prepare('SELECT 1 FROM sessions WHERE id = ?').get(id); }

  /** "Delete" from the dashboard: journal and agent tree go, usage stays so cost totals stay true. ~/.claude is never touched. */
  hideSession(id: string, at: number): void {
    // the whole conversation: its dashboard chat copies go with it (a fork of its own stays)
    const ids = this.copiesOf(id);
    this.tx(() => {
      for (const x of ids) {
        this.db.prepare('INSERT OR REPLACE INTO hidden_sessions (id, hidden_at) VALUES (?, ?)').run(x, at);
        this.db.prepare('DELETE FROM agents WHERE session_id = ?').run(x);
        this.db.prepare('DELETE FROM file_changes WHERE session_id = ?').run(x);
      }
      // the part a fork of yours starts with stays (its chat reads it from here); the rest of the journal goes
      this.dropJournal(id);
      // an archived original whose part was kept for this fork: kept only while a shown fork still needs it
      for (let x = id, i = 0; i < 5; i++) {
        const f = this.db.prepare('SELECT fork_of FROM session_forks WHERE id = ? AND own = 1').get(x) as Row | undefined;
        if (!f) break;
        x = f.fork_of as string;
        if (this.isHidden(x)) this.dropJournal(x);
      }
    });
  }

  /** a session and its dashboard chat copies (folded into it) */
  private copiesOf(id: string): string[] {
    return [id, ...(this.db.prepare('SELECT id FROM session_forks WHERE fork_of = ? AND own = 0').all(id) as Row[]).map(r => r.id as string)];
  }

  /** An archived conversation's journal goes, except the part a shown fork of yours starts with. */
  private dropJournal(id: string): void {
    const keep = this.neededBefore(id);
    for (const x of this.copiesOf(id)) {
      if (keep === -Infinity) this.db.prepare('DELETE FROM events WHERE session_id = ?').run(x);
      else this.db.prepare('DELETE FROM events WHERE session_id = ? AND ts >= ?').run(x, keep);
    }
  }

  /** `own`: a fork you made (a conversation of its own); else a chat copy, folded into its original */
  setForkOf(id: string, of: string, own = false): void { this.db.prepare('INSERT OR REPLACE INTO session_forks (id, fork_of, own) VALUES (?, ?, ?)').run(id, of, own ? 1 : 0); }
  forks(): { id: string; forkOf: string; own: boolean }[] { return (this.db.prepare('SELECT id, fork_of, own FROM session_forks').all() as Row[]).map(r => ({ id: r.id, forkOf: r.fork_of, own: r.own === 1 })); }

  /** Archived sessions (the hide still holds: no activity since), newest archive first, for the Sessions screen's Archived list. */
  archivedSessions(limit = 500): { id: string; name: string; cwd: string; branch: string; lastEventAt: number; archivedAt: number }[] {
    return (this.db.prepare(`SELECT s.id, s.name, s.cwd, s.branch, s.last_event_at, h.hidden_at FROM hidden_sessions h JOIN sessions s ON s.id = h.id
      WHERE s.last_event_at <= h.hidden_at AND h.hidden_at < ? AND s.id NOT IN (SELECT id FROM session_forks WHERE own = 0) ORDER BY h.hidden_at DESC LIMIT ?`).all(BACKGROUND_HIDE, limit) as Row[])
      .map(r => ({ id: r.id, name: r.name, cwd: r.cwd, branch: r.branch, lastEventAt: r.last_event_at, archivedAt: r.hidden_at }));
  }

  /** Undo an archive: the session (and its chat copies) shows again. Its journal was dropped when archived, so its transcript
   *  files are read again from the start (inserts are idempotent). False when it was not archived. */
  restoreSession(id: string): boolean {
    if (!this.db.prepare('SELECT 1 FROM hidden_sessions WHERE id = ?').get(id)) return false;
    const ids = [id, ...(this.db.prepare('SELECT id FROM session_forks WHERE fork_of = ? AND own = 0').all(id) as Row[]).map(r => r.id as string)];
    this.tx(() => {
      for (const x of ids) {
        this.db.prepare('DELETE FROM hidden_sessions WHERE id = ?').run(x);
        this.db.prepare("DELETE FROM file_offsets WHERE path LIKE ? ESCAPE '\\' OR path LIKE ? ESCAPE '\\'").run(`%/${likeEsc(x)}.jsonl`, `%/${likeEsc(x)}/%`);
      }
    });
    return true;
  }

  /** Background runs (isBackgroundCwd) are kept out of the way: hidden like an archive that new activity never undoes, their
   *  journal, agent tree and edits dropped (their usage stays, so Usage is true). Returns the sessions hidden just now. */
  hideBackground(): string[] {
    // SQL narrows (its GLOB `*` also crosses `/`), isBackgroundCwd decides; a session you archived yourself keeps its own archive
    const ids = (this.db.prepare(`SELECT id, cwd FROM sessions WHERE ${BACKGROUND_SQL('cwd')} AND id NOT IN (SELECT id FROM hidden_sessions) ORDER BY id`).all() as Row[])
      .filter(r => isBackgroundCwd(String(r.cwd))).map(r => String(r.id));
    this.tx(() => {
      for (const id of ids) this.db.prepare('INSERT OR IGNORE INTO hidden_sessions (id, hidden_at) VALUES (?, ?)').run(id, BACKGROUND_HIDE);
      for (const t of ['events', 'agents', 'file_changes']) this.db.prepare(`DELETE FROM ${t} WHERE session_id IN (SELECT id FROM hidden_sessions WHERE hidden_at = ?)`).run(BACKGROUND_HIDE);
    });
    return ids;
  }

  /** Settings → Show background runs: they come back everywhere (what was dropped of their journal stays dropped) */
  showBackground(): void { this.db.prepare('DELETE FROM hidden_sessions WHERE hidden_at = ?').run(BACKGROUND_HIDE); }

  hiddenSessions(): { id: string; hiddenAt: number }[] {
    return (this.db.prepare('SELECT id, hidden_at FROM hidden_sessions').all() as Row[]).map(r => ({ id: r.id, hiddenAt: r.hidden_at }));
  }

  getSessionAgents(sessionId: string): LiveAgent[] {
    const rows = this.db.prepare('SELECT * FROM agents WHERE session_id = ?').all(sessionId) as Row[];
    return rows.map(r => {
      const tok = this.db.prepare('SELECT COALESCE(SUM(input + output + cache_write + cache_write_1h), 0) AS t FROM usage WHERE session_id = ? AND agent_id = ?').get(sessionId, r.agent_id) as Row;
      const calls = this.db.prepare("SELECT COUNT(*) AS c FROM events WHERE session_id = ? AND agent_id = ? AND kind IN ('tool_call','agent_spawn')").get(sessionId, r.agent_id) as Row;
      return {
        id: r.agent_id, parentId: r.parent_id, type: r.type, description: r.description ?? '', task: r.task ?? '',
        status: r.ended_at ? 'done' : 'ended', startedAt: r.started_at, endedAt: r.ended_at ?? undefined,
        tokens: Number(tok.t), toolCalls: Number(calls.c), children: rows.filter(x => x.parent_id === r.agent_id).length,
      } as LiveAgent;
    });
  }


  /** Totals for the main conversation (not a row in the agents table). */
  mainTotals(sessionId: string): { tokens: number; toolCalls: number } {
    const t = this.db.prepare("SELECT COALESCE(SUM(input + output + cache_write + cache_write_1h), 0) AS t FROM usage WHERE session_id = ? AND agent_id = 'main'").get(sessionId) as Row;
    const c = this.db.prepare("SELECT COUNT(*) AS c FROM events WHERE session_id = ? AND agent_id = 'main' AND kind IN ('tool_call','agent_spawn')").get(sessionId) as Row;
    return { tokens: Number(t.t), toolCalls: Number(c.c) };
  }

  /** Stores a limit reading unless it equals the latest one of its window. */
  addLimitSample(x: LimitSample): boolean {
    const last = this.db.prepare('SELECT used_pct, resets_at FROM limit_samples WHERE window = ? ORDER BY ts DESC LIMIT 1').get(x.window) as Row | undefined;
    if (last && last.used_pct === x.usedPct && last.resets_at === x.resetsAt) return false;
    this.db.prepare('INSERT OR REPLACE INTO limit_samples (ts, window, used_pct, resets_at) VALUES (?, ?, ?, ?)').run(x.ts, x.window, x.usedPct, x.resetsAt);
    return true;
  }
  limitSamples(window: LimitWindow, since: number): LimitSample[] {
    return (this.db.prepare('SELECT ts, window, used_pct, resets_at FROM limit_samples WHERE window = ? AND ts >= ? ORDER BY ts').all(window, since) as Row[])
      .map(r => ({ ts: r.ts, window: r.window, usedPct: r.used_pct, resetsAt: r.resets_at }));
  }
  /** A warning is stored once (by key) and stays pending until a browser shows it. */
  addWarning(w: LimitWarning, now: number): void {
    this.db.prepare('INSERT OR IGNORE INTO limit_warnings (key, window, kind, resets_at, used_pct, runs_out_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(w.key, w.window, w.kind, w.resetsAt, w.usedPct, w.runsOutAt ?? null, now);
  }
  pendingWarnings(now: number): LimitWarning[] {
    return (this.db.prepare('SELECT * FROM limit_warnings WHERE shown_at IS NULL AND resets_at > ? ORDER BY created_at').all(now) as Row[])
      .map(r => ({ key: r.key, window: r.window, kind: r.kind, usedPct: r.used_pct, resetsAt: r.resets_at, ...(r.runs_out_at ? { runsOutAt: r.runs_out_at } : {}) }));
  }
  /** Every warning of a window that has not reset yet, with when a browser first showed it. */
  activeWarnings(now: number): LimitWarning[] {
    return (this.db.prepare('SELECT * FROM limit_warnings WHERE resets_at > ? ORDER BY created_at').all(now) as Row[])
      .map(r => ({ key: r.key, window: r.window, kind: r.kind, usedPct: r.used_pct, resetsAt: r.resets_at, ...(r.runs_out_at ? { runsOutAt: r.runs_out_at } : {}), ...(r.shown_at ? { shownAt: r.shown_at } : {}) }));
  }
  markWarningShown(key: string, now: number): boolean {
    this.db.prepare('UPDATE limit_warnings SET shown_at = COALESCE(shown_at, ?) WHERE key = ?').run(now, key);
    return true;
  }
  /** weeklyResetBefore: weekly readings go by their window's reset (older windows than that), not by their age */
  pruneLimitSamples(before: number, weeklyResetBefore?: number): void {
    this.db.prepare('DELETE FROM limit_warnings WHERE resets_at < ?').run(before);
    if (weeklyResetBefore === undefined) { this.db.prepare('DELETE FROM limit_samples WHERE ts < ?').run(before); return; }
    this.db.prepare("DELETE FROM limit_samples WHERE window <> 'sevenDay' AND ts < ?").run(before);
    this.db.prepare("DELETE FROM limit_samples WHERE window = 'sevenDay' AND resets_at < ?").run(weeklyResetBefore);
  }

  getOffset(path: string): { offset: number; size: number } | null {
    const r = this.db.prepare('SELECT offset, size FROM file_offsets WHERE path = ?').get(path) as Row | undefined;
    return r ? { offset: r.offset, size: r.size } : null;
  }

  setOffset(path: string, offset: number, size: number): void {
    this.db.prepare('INSERT INTO file_offsets (path, offset, size) VALUES (?, ?, ?) ON CONFLICT(path) DO UPDATE SET offset = excluded.offset, size = excluded.size').run(path, offset, size);
  }

  // ---------- smart tips ----------
  tipStates(): Map<string, TipStateRow> {
    const m = new Map<string, TipStateRow>();
    for (const r of this.db.prepare('SELECT * FROM tip_state').all() as Row[]) m.set(String(r.key), { rule: String(r.rule), state: r.state as TipStateRow['state'], until: r.until == null ? null : Number(r.until), firstAt: Number(r.first_at), shownAt: r.shown_at == null ? null : Number(r.shown_at), actedAt: r.acted_at == null ? null : Number(r.acted_at) });
    return m;
  }
  /** upsert one tip's state; 'shown' only stamps shown_at (it never replaces a dismiss or snooze) */
  setTipState(key: string, rule: string, state: TipStateRow['state'], now: number, until: number | null = null): void {
    if (state === 'shown') {
      this.db.prepare(`INSERT INTO tip_state (key, rule, state, first_at, shown_at) VALUES (?, ?, 'shown', ?, ?)
        ON CONFLICT(key) DO UPDATE SET shown_at = COALESCE(shown_at, excluded.shown_at)`).run(key, rule, now, now);
      return;
    }
    this.db.prepare(`INSERT INTO tip_state (key, rule, state, until, first_at, acted_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET state = excluded.state, until = excluded.until, acted_at = COALESCE(excluded.acted_at, acted_at)`)
      .run(key, rule, state, until, now, state === 'acted' ? now : null);
  }
  /** today's Claude Code level (one row a day; a later sample the same day replaces it); keeps a year */
  recordSkill(day: string, score: number, doing: number, total: number): void {
    this.db.prepare('INSERT INTO skill_samples (day, score, doing, total) VALUES (?, ?, ?, ?) ON CONFLICT(day) DO UPDATE SET score = excluded.score, doing = excluded.doing, total = excluded.total').run(day, score, doing, total);
    this.db.prepare('DELETE FROM skill_samples WHERE day NOT IN (SELECT day FROM skill_samples ORDER BY day DESC LIMIT 366)').run();
  }

  skillHistory(fromDay: string): { day: string; score: number }[] {
    return (this.db.prepare('SELECT day, score FROM skill_samples WHERE day >= ? ORDER BY day').all(fromDay) as Row[]).map(r => ({ day: String(r.day), score: Number(r.score) }));
  }

  // Chats screen folders: the user's own, not transcript data (the retention purge leaves them alone)
  /** cloud sessions you started here, newest first */
  cloudSessions(): CloudSession[] {
    return (this.db.prepare('SELECT id, title, cwd, task, created_at, last_message_at FROM cloud_sessions ORDER BY created_at DESC, rowid DESC').all() as Row[])
      .map(r => ({ id: String(r.id), url: `https://claude.ai/code/${r.id}`, title: String(r.title), cwd: String(r.cwd), task: String(r.task), createdAt: Number(r.created_at),
        ...(r.last_message_at != null ? { lastMessageAt: Number(r.last_message_at) } : {}) }));
  }
  cloudSession(id: string): CloudSession | null { return this.cloudSessions().find(c => c.id === id) ?? null; }
  addCloudSession(c: { id: string; title: string; cwd: string; task: string }, at: number): void {
    this.db.prepare('INSERT OR REPLACE INTO cloud_sessions (id, title, cwd, task, created_at) VALUES (?, ?, ?, ?, ?)').run(c.id, c.title, c.cwd, c.task, at);
  }
  touchCloudSession(id: string, at: number): void { this.db.prepare('UPDATE cloud_sessions SET last_message_at = ? WHERE id = ?').run(at, id); }
  removeCloudSession(id: string): boolean { return Number(this.db.prepare('DELETE FROM cloud_sessions WHERE id = ?').run(id).changes) > 0; }

  chatFolders(): ChatFolders {
    const folders = (this.db.prepare('SELECT id, name, color FROM chat_folders ORDER BY created_at, rowid').all() as Row[])
      .map(r => ({ id: String(r.id), name: String(r.name), color: String(r.color) as ChatFolderColor }));
    const items: Record<string, string> = {};
    for (const r of this.db.prepare('SELECT session_id, folder_id FROM chat_folder_items').all() as Row[]) items[String(r.session_id)] = String(r.folder_id);
    const projects: Record<string, ChatFolderColor> = {};
    for (const r of this.db.prepare('SELECT cwd, color FROM project_colors').all() as Row[]) projects[String(r.cwd)] = String(r.color) as ChatFolderColor;
    return { folders, items, ...(Object.keys(projects).length ? { projects } : {}) };
  }
  /** a project's color in the Chats list (null: none) */
  setProjectColor(cwd: string, color: ChatFolderColor | null): void {
    if (color === null) this.db.prepare('DELETE FROM project_colors WHERE cwd = ?').run(cwd);
    else this.db.prepare('INSERT INTO project_colors (cwd, color) VALUES (?, ?) ON CONFLICT(cwd) DO UPDATE SET color = excluded.color').run(cwd, color);
  }
  chatFolder(id: string): ChatFolder | null { return this.chatFolders().folders.find(f => f.id === id) ?? null; }
  addChatFolder(f: ChatFolder, at: number): void {
    this.db.prepare('INSERT INTO chat_folders (id, name, color, created_at) VALUES (?, ?, ?, ?)').run(f.id, f.name, f.color, at);
  }
  updateChatFolder(id: string, p: Partial<Pick<ChatFolder, 'name' | 'color'>>): void {
    if (p.name !== undefined) this.db.prepare('UPDATE chat_folders SET name = ? WHERE id = ?').run(p.name, id);
    if (p.color !== undefined) this.db.prepare('UPDATE chat_folders SET color = ? WHERE id = ?').run(p.color, id);
  }
  deleteChatFolder(id: string): void {
    this.db.prepare('DELETE FROM chat_folder_items WHERE folder_id = ?').run(id);
    this.db.prepare('DELETE FROM chat_folders WHERE id = ?').run(id);
  }
  /** put a session in a folder (null: back to its project) */
  setChatFolder(sessionId: string, folderId: string | null): void {
    if (folderId === null) this.db.prepare('DELETE FROM chat_folder_items WHERE session_id = ?').run(sessionId);
    else this.db.prepare('INSERT INTO chat_folder_items (session_id, folder_id) VALUES (?, ?) ON CONFLICT(session_id) DO UPDATE SET folder_id = excluded.folder_id').run(sessionId, folderId);
  }

  tipRests(): TipRestRow[] {
    return (this.db.prepare('SELECT rule, subject, until, reason FROM tip_rest ORDER BY rule, subject').all() as Row[])
      .map(r => ({ rule: String(r.rule), subject: String(r.subject), until: r.until == null ? null : Number(r.until), reason: r.reason as TipRestRow['reason'] }));
  }
  setTipRest(rule: string, subject: string, until: number | null, reason: TipRestRow['reason']): void {
    this.db.prepare('INSERT INTO tip_rest (rule, subject, until, reason) VALUES (?, ?, ?, ?) ON CONFLICT(rule, subject) DO UPDATE SET until = excluded.until, reason = excluded.reason').run(rule, subject, until, reason);
  }
  clearTipRest(rule: string, subject: string): void { this.db.prepare('DELETE FROM tip_rest WHERE rule = ? AND subject = ?').run(rule, subject); }
  /** finished rows older than 90 days go; mutes (no until) and rows still in force stay */
  /** drops finished tip rows after 90 days; `keep` = keys of tips still firing (their "shown" must stay, or they pop up again) */
  pruneTipState(now: number, keep: readonly string[] = []): void {
    const old = now - 90 * 86_400_000;
    const live = new Set(keep);
    const del = this.db.prepare('DELETE FROM tip_state WHERE key = ?');
    for (const r of this.db.prepare('SELECT key FROM tip_state WHERE first_at < ? AND (until IS NULL OR until < ?)').all(old, now) as { key: string }[]) if (!live.has(r.key)) del.run(r.key);
    this.db.prepare('DELETE FROM tip_rest WHERE until IS NOT NULL AND until < ?').run(old);
  }

  purgeBefore(ts: number): { events: number; usage: number; sessions: number } {
    let res = { events: 0, usage: 0, sessions: 0 };
    this.tx(() => {
      const e = this.db.prepare('DELETE FROM events WHERE ts < ?').run(ts);
      const u = this.db.prepare('DELETE FROM usage WHERE ts < ?').run(ts);
      this.db.prepare('DELETE FROM file_changes WHERE ts < ?').run(ts);
      this.db.prepare('DELETE FROM agents WHERE session_id IN (SELECT id FROM sessions WHERE last_event_at < ?)').run(ts);
      const s = this.db.prepare('DELETE FROM sessions WHERE last_event_at < ?').run(ts);
      this.db.prepare('DELETE FROM hidden_sessions WHERE (hidden_at < ? OR hidden_at = ?) AND id NOT IN (SELECT id FROM sessions)').run(ts, BACKGROUND_HIDE);
      res = { events: Number(e.changes), usage: Number(u.changes), sessions: Number(s.changes) };
    });
    return res;
  }

  /** the name of the newest Workflow call of a session's main conversation before `ts` (a resumed run has no script of its own) */
  workflowCallName(sessionId: string, ts: number): string | null {
    const r = this.db.prepare("SELECT target FROM events WHERE session_id = ? AND agent_id = 'main' AND kind = 'tool_call' AND tool = 'Workflow' AND ts <= ? AND target IS NOT NULL ORDER BY ts DESC LIMIT 1").get(sessionId, ts) as { target: string } | undefined;
    return r?.target ?? null;
  }

  /** agentId that issued the tool_use with this id (spawn events carry callId) */
  findCallOwner(sessionId: string, callId: string): string | null {
    const r = this.db.prepare("SELECT agent_id FROM events WHERE session_id = ? AND kind = 'agent_spawn' AND json_extract(extra, '$.callId') = ? LIMIT 1").get(sessionId, callId) as Row | undefined;
    return r ? r.agent_id : null;
  }

  getAgentRow(sessionId: string, agentId: string): { parentId: string | null; startedAt: number; endedAt: number | null; task: string } | null {
    const r = this.db.prepare('SELECT parent_id, started_at, ended_at, task FROM agents WHERE session_id = ? AND agent_id = ?').get(sessionId, agentId) as Row | undefined;
    return r ? { parentId: r.parent_id, startedAt: r.started_at, endedAt: r.ended_at ?? null, task: r.task ?? '' } : null;
  }

  /**
   * File changes read from transcripts: a call is stored (or refreshed, when read again after a parser change) as pending,
   * then its tool result sets the outcome and, when Claude Code gave one, the real patch. Results of other tools match no row.
   * A session removed from the dashboard keeps only changes newer than its removal.
   */
  applyFileChanges(calls: FileCall[], results: FileResult[]): void {
    if (!calls.length && !results.length) return;
    const ins = this.db.prepare(`INSERT INTO file_changes (session_id, call_id, agent_id, ts, path, tool, kind, status, reason, added, removed, diff, truncated)
      SELECT ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM hidden_sessions h WHERE h.id = ? AND ? <= h.hidden_at)
      ON CONFLICT(session_id, call_id) DO UPDATE SET agent_id = excluded.agent_id, ts = excluded.ts, path = excluded.path, tool = excluded.tool,
        kind = excluded.kind, status = 'pending', reason = NULL, added = excluded.added, removed = excluded.removed, diff = excluded.diff, truncated = excluded.truncated`);
    const res = this.db.prepare(`UPDATE file_changes SET status = ?, reason = ?, kind = CASE WHEN ? IS NOT NULL AND tool = 'Write' THEN ? ELSE kind END
      WHERE session_id = ? AND call_id = ?`);
    const patch = this.db.prepare('UPDATE file_changes SET diff = ?, added = ?, removed = ?, truncated = ? WHERE session_id = ? AND call_id = ?');
    this.tx(() => {
      for (const c of calls) ins.run(c.sessionId, c.callId, c.agentId, c.ts, c.path, c.tool, c.kind, c.added, c.removed, c.diff, c.truncated ? 1 : 0, c.sessionId, c.ts);
      for (const r of results) {
        const k = r.kind ?? null;
        if (!Number(res.run(r.status, r.reason ?? null, k, k, r.sessionId, r.callId).changes)) continue;
        if (r.patch) patch.run(r.patch.diff, r.patch.added, r.patch.removed, r.patch.truncated ? 1 : 0, r.sessionId, r.callId);
      }
    });
  }

  /** who made a change, as the panel names agents: "main", or the sub-agent's description / type */
  private static AGENT_LABEL = `CASE WHEN c.agent_id = 'main' THEN 'main' ELSE COALESCE(NULLIF(a.description, ''), NULLIF(a.type, ''), c.agent_id) END`;

  /** The files a conversation changed (its session ids), newest first; +/− count succeeded changes only. `agentId` narrows to one agent. */
  fileSummary(sessionIds: string[], agentId?: string): FileChangesResponse {
    if (!sessionIds.length) return { files: [], total: 0 };
    const ph = sessionIds.map(() => '?').join(',');
    const rows = this.db.prepare(`SELECT c.path, c.ts, c.status, c.added, c.removed, ${Repo.AGENT_LABEL} AS label FROM file_changes c
      LEFT JOIN agents a ON a.session_id = c.session_id AND a.agent_id = c.agent_id
      WHERE c.session_id IN (${ph})${agentId ? ' AND c.agent_id = ?' : ''} ORDER BY c.ts`).all(...sessionIds, ...(agentId ? [agentId] : [])) as Row[];
    const by = new Map<string, FileSummary>();
    for (const r of rows) {
      let f = by.get(r.path);
      if (!f) { f = { path: r.path, edits: 0, failed: 0, added: 0, removed: 0, agents: [], lastTs: 0 }; by.set(r.path, f); }
      f.edits++;
      if (r.status === 'failed' || r.status === 'denied') f.failed++;
      if (r.status === 'ok') { f.added += Number(r.added); f.removed += Number(r.removed); }
      if (!f.agents.includes(r.label)) f.agents.push(r.label);
      f.lastTs = Math.max(f.lastTs, Number(r.ts));
    }
    return { files: [...by.values()].sort((x, y) => y.lastTs - x.lastTs || x.path.localeCompare(y.path)), total: rows.length };
  }

  /** For the chat's side panel, from the whole conversation (the journal loads only the newest 500): the latest task
   *  list, every TaskCreate (and the failed ones' results), the newest 2000 TaskUpdates, the last 5 plans, the newest
   *  300 events with a link in them and the newest 300 command results with a pull request. `forkOf`: a fork of yours
   *  (by its id) also has the conversation it was forked from, up to the fork. */
  sideEvents(sessionIds: string[], agentId = 'main', forkOf?: string): AvEvent[] {
    if (!sessionIds.length) return [];
    const up = forkOf ? this.inherited(forkOf) : [];
    const inS = `(session_id IN (${sessionIds.map(() => '?').join(',')})${up.map(() => ` OR ${INHERITED}`).join('')}) AND agent_id = ?`;
    const a: (string | number)[] = [...sessionIds, ...up.flatMap(u => [u.root, u.before]), agentId];
    const q = (where: string, limit: number) => (this.db.prepare(`SELECT * FROM events WHERE ${inS} AND ${where} ORDER BY ts DESC, id DESC LIMIT ${limit}`).all(...a) as Row[]).map(rowToEvent);
    return [
      ...q("tool = 'TodoWrite'", 1),
      // tasks are numbered by their order of creation: every TaskCreate is needed, and the failed ones (they take no number)
      ...q("tool = 'TaskCreate'", 5000),
      ...q("tool = 'TaskUpdate'", 2000),
      ...(this.db.prepare(`SELECT * FROM events WHERE ${inS} AND kind = 'tool_result' AND json_extract(extra, '$.ok') = 0
        AND json_extract(extra, '$.callId') IN (SELECT json_extract(extra, '$.callId') FROM events WHERE ${inS} AND tool = 'TaskCreate')`).all(...a, ...a) as Row[]).map(rowToEvent),
      ...q("tool = 'ExitPlanMode'", 5),
      ...q("kind = 'tool_result' AND json_extract(extra, '$.prs') IS NOT NULL", 300),
      ...q("((kind IN ('narration','command_output','prompt') AND (json_extract(extra, '$.snippet') LIKE '%http%' OR target LIKE '%http%')) OR tool = 'WebFetch')", 300),
    ];
  }

  /** Every change to one file in a conversation, oldest first, with its diff. */
  fileChanges(sessionIds: string[], filePath: string, agentId?: string): FileChange[] {
    return this.changesWhere(sessionIds, `c.path = ?${agentId ? ' AND c.agent_id = ?' : ''}`, [filePath, ...(agentId ? [agentId] : [])]);
  }

  /** the one change a tool call made (by its tool_use id), or null */
  fileChangeByCall(sessionIds: string[], callId: string): FileChange | null {
    return this.changesWhere(sessionIds, 'c.call_id = ?', [callId])[0] ?? null;
  }

  private changesWhere(sessionIds: string[], where: string, args: string[]): FileChange[] {
    if (!sessionIds.length) return [];
    const ph = sessionIds.map(() => '?').join(',');
    const rows = this.db.prepare(`SELECT c.*, ${Repo.AGENT_LABEL} AS label FROM file_changes c
      LEFT JOIN agents a ON a.session_id = c.session_id AND a.agent_id = c.agent_id
      WHERE c.session_id IN (${ph}) AND ${where} ORDER BY c.ts, c.call_id`).all(...sessionIds, ...args) as Row[];
    return rows.map(r => ({
      callId: r.call_id, sessionId: r.session_id, agentId: r.agent_id, agentLabel: r.label, ts: r.ts, path: r.path, tool: r.tool, kind: r.kind, status: r.status,
      ...(r.reason ? { reason: r.reason } : {}), added: Number(r.added), removed: Number(r.removed), diff: r.diff, ...(r.truncated ? { truncated: true } : {}),
    }));
  }

  /** raw access for aggregate queries (usage/toolkit) */
  get raw(): Db { return this.db; }

  private depth = 0;
  /** Runs fn in a transaction; nested calls join the outer transaction. */
  transaction(fn: () => void): void { this.tx(fn); }
  private tx(fn: () => void): void {
    if (this.depth > 0) { fn(); return; }
    this.db.exec('BEGIN');
    this.depth++;
    try { fn(); this.depth--; this.db.exec('COMMIT'); } catch (e) { this.depth--; this.db.exec('ROLLBACK'); throw e; }
  }
}

function rowToEvent(r: Row): AvEvent {
  const e: AvEvent = { id: r.id, ts: r.ts, sessionId: r.session_id, agentId: r.agent_id, kind: r.kind };
  if (r.tool != null) e.tool = r.tool;
  if (r.target != null) e.target = r.target;
  if (r.extra) Object.assign(e, JSON.parse(r.extra));
  return e;
}

/** a value inside a LIKE pattern, literally (session ids are plain, but never trust that) */
const likeEsc = (v: string) => v.replace(/[\\%_]/g, c => `\\${c}`);
