import type { WorkflowRunInfo } from '../ingest/workflows.js';
import { MAIN, BACKGROUND_HIDE, isBackgroundCwd, type AgentStatus, type AvEvent, type Kpis, type LiveAgent, type LiveSession, type LiveSnapshot, type Limits, type SessionStatus, type ScheduleInfo, type SessionStatusline, type Tip, type UsageRec, type WorkflowRun } from '@av/shared';
import type { SessionRegistryEntry } from '../ingest/registry.js';
import type { AgentMeta, SessionMeta } from '../ingest/ingester.js';
import type { HookState } from '../ingest/hookFiles.js';
import type { JobInfo } from '../ingest/jobs.js';
import { cleanPrompt, isSyntheticPrompt, shortTempPaths } from '../ingest/transcript.js';
import { computeAlerts, DEFAULT_ALERTS, type AlertCfg, type AlertSubject } from './alerts.js';

const KEEP_ENDED_MS = 24 * 3_600_000;
/** a finished dashboard chat keeps a closed session "Completed" this long (the card's Completed window), then it is Closed */
const CHAT_DONE_MS = 2 * 3_600_000;
const CONTEXT_WINDOW = 1_000_000;
const SMALL_WINDOW = 200_000;
/** the windows Claude Code compacts at (/context: "Auto-compact window: auto (400k tokens)" for Opus 5.5) */
const KNOWN_WINDOWS = [200_000, 400_000, 1_000_000];
/**
 * Models whose own window is 1M (no opt-in), as in Claude Code 2.1.332's model table (`context.native_1m`):
 * Opus 4.7+, Sonnet 5+, Haiku 5+, Fable and Mythos. Older ones (Opus ≤ 4.6, Sonnet 4.x, Haiku 4.5) are 200k
 * unless opted in with a [1m] suffix.
 */
function native1m(model: string): boolean {
  const m = /claude-(opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d{1,2})(?!\d))?/i.exec(model);
  if (!m) return false;
  const family = m[1]!.toLowerCase(), v = Number(m[2]) + Number(m[3] ?? 0) / 100;
  return family === 'fable' || family === 'mythos' || (family === 'opus' ? v >= 4.07 : v >= 5);
}
/**
 * The context window of a session: 1M when the model id carries [1m], when the model is native 1M, or once any main
 * request of the session used more than 200k (only a 1M window allows that); otherwise 200k (older and unknown models).
 * Not visible here: an autoCompactWindow setting / CLAUDE_CODE_AUTO_COMPACT_WINDOW, which can shrink the window.
 */
export const contextWindow = (model?: string, maxContext = 0) =>
  (model && (/\[1m\]/i.test(model) || native1m(model))) || maxContext > SMALL_WINDOW ? CONTEXT_WINDOW : SMALL_WINDOW;
/**
 * Claude Code's context pressure, checked against 2.1.332: the effective window is the window minus
 * min(maxOutputTokens, 20k) kept for output; auto-compact fires 13k below that (200k → 167k, 1M → 967k); "Context low"
 * shows from 20k below the auto-compact threshold (147k / 947k); "% remaining" = round((threshold − used) / threshold),
 * floored at 0. Past the threshold the conversation is compacted (with auto-compact off it is blocked 3k before the
 * effective window). Every current model's output limit is ≥ 64k, so the reserve is always the 20k cap.
 */
const OUTPUT_RESERVE = 20_000, AUTOCOMPACT_BUFFER = 13_000, WARNING_BUFFER = 20_000;
/** "Free space" as /context shows it: the window less what is used and less the autocompact buffer (33k), % of the window */
export function freePct(tokens: number, window: number): number {
  return Math.max(0, Math.round(((window - tokens - OUTPUT_RESERVE - AUTOCOMPACT_BUFFER) / window) * 100));
}
export function contextState(tokens: number, window: number): { level?: 'low' | 'full'; leftPct: number } {
  const threshold = window - OUTPUT_RESERVE - AUTOCOMPACT_BUFFER;
  const leftPct = freePct(tokens, window);
  return { ...(tokens >= threshold ? { level: 'full' as const } : tokens >= threshold - WARNING_BUFFER ? { level: 'low' as const } : {}), leftPct };
}
const ORDER: Record<SessionStatus, number> = { waiting: 0, running: 1, stale: 2, idle: 3, ended: 4 };

interface AgentState extends Omit<LiveAgent, 'status' | 'children' | 'skills' | 'mcpServers'> { finished: boolean; lastEventAt: number; skillSet?: Set<string>; mcpSet?: Set<string> }
interface SessState {
  meta: SessionMeta;
  status: SessionStatus;
  statusSince?: number;
  hasMeta?: boolean;
  customName?: boolean;
  waitingFor?: string;
  kind?: string;
  /** Remote Control link while the process is connected (registry bridgeSessionId) */
  remoteUrl?: string;
  /** the Claude Code version the open process runs (registry) */
  ccVersion?: string;
  hasConversation?: boolean;
  pid?: number;
  lastPrompt?: { text: string; ts: number };
  /** output tokens written since the turn began (`since` = that prompt's time) */
  turnOut?: { since: number; out: number };
  /** files this session (any agent) edited, with the newest time */
  edits?: Map<string, number>;
  /** how long the last turn took (Claude Code's turn_duration) */
  lastTurn?: { ms: number; ts: number };
  /** Claude Code's recap for when you come back; shown until you write again */
  recap?: { text: string; ts: number };
  /** scheduled jobs (CronCreate, /loop) by id, and CronCreate / ScheduleWakeup calls waiting for their answer (by call id) */
  scheds?: Map<string, ScheduleInfo>;
  schedCalls?: Map<string, { cron?: string; recurring?: boolean; prompt?: string; reason?: string }>;
  inRegistry: boolean;
  /** when the running process started (registry): hooks load then */
  procStart?: number;
  /** the registry carries a name the user picked */
  regUserName?: boolean;
  /** the start time is only from housekeeping lines so far */
  startProvisional?: boolean;
  /** when the transcript last reported a different permission mode */
  modeAt?: number;
  /** last real conversation activity (transcript), never the registry heartbeat */
  activityAt?: number;
  tokens: number;
  cacheRead: number;
  costUsd: number;
  contextPct?: number;
  ctxTs: number;
  /** latest main request's context and model, and the largest main context the session ever used */
  ctxTokens?: number;
  ctxModel?: string;
  maxCtx: number;
  /** the session's real window as Claude Code's statusline showed it (an autoCompactWindow setting can make it smaller than the model's) */
  ccWindow?: number;
  /** latest compaction of the main conversation (compact_boundary) */
  compactedAt?: number;
  compactTrigger?: 'auto' | 'manual';
  agents: Map<string, AgentState>;
  /** Workflow runs (Claude Code's Workflow tool) by run id, as the ingester last read them */
  workflows?: Map<string, WorkflowRunInfo>;
  /** latest model per agent id — kept apart from agent records, which are rebuilt on every meta update */
  models: Map<string, { model: string; ts: number; fast: boolean; effort?: string }>;
}

/** New tokens of a request. Cache reads are left out: they re-read the whole context on every turn and would dwarf real work. */
const tok = (u: UsageRec) => u.input + u.output + u.cacheWrite + u.cacheWrite1h;
const startOfDay = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
/** how recent an edit counts for a file conflict between open sessions */
const CONFLICT_MS = 30 * 60_000;

export class LiveState {
  /** smart tips for this snapshot (set by the server's TipEngine) */
  tipsFor?: (sessions: LiveSession[], limits: Limits | null, now: number) => Tip[];
  private sessions = new Map<string, SessState>();
  private hidden = new Map<string, number>();
  /** dashboard chats: running since / finished at — `claude -p` runs never appear in the session registry */
  private chats = new Map<string, { running: boolean; ts: number; waitingSince?: number }>();

  setChat(id: string, running: boolean, at: number): void { this.chats.set(id, { running, ts: at }); }
  /** a dashboard chat asked for Allow / Deny (a can_use_tool control_request) — or got its answer */
  setChatWaiting(id: string, waiting: boolean, at: number): void {
    const c = this.chats.get(id);
    if (!c?.running) return;
    if (waiting) { if (c.waitingSince === undefined) c.waitingSince = at; }
    else if (c.waitingSince !== undefined) { delete c.waitingSince; c.ts = at; }
  }
  /** a running chat waits for your answer: its own question, or the registry says its process waits */
  private chatWaits(s: SessState): boolean {
    const c = this.chats.get(s.meta.id);
    return !!c?.running && (c.waitingSince !== undefined || (s.status === 'waiting' && !!s.inRegistry));
  }
  clearChat(id: string): void { this.chats.delete(id); }
  private jobs = new Map<string, JobInfo>();
  /** background jobs: a blocked job needs input even when it is weeks old */
  applyJobs(list: JobInfo[]): void {
    for (const raw of list) {
      // like `claude agents`: an active job is working, whatever its last state says
      const j = raw.tempo === 'active' && raw.state !== 'done' && raw.state !== 'stopped' ? { ...raw, state: 'working' } : raw;
      this.jobs.set(j.sessionId, j);
      const s = this.ensure(j.sessionId);
      if (!s.hasMeta) { s.meta = { id: j.sessionId, name: j.name, cwd: j.cwd, branch: '', source: 'cli', startedAt: j.createdAt, lastEventAt: j.updatedAt }; s.hasMeta = true; }
      s.kind = 'bg';
    }
  }
  /** the job as it stands now: a "blocked" file older than your last prompt was answered (in the terminal, or by
   *  `claude attach`) — Claude Code rewrites the file only later, so until then the question is gone and the job works */
  private jobOf(s: SessState): JobInfo | undefined {
    const j = this.jobs.get(s.meta.id);
    // a job's question counts only while its process runs: a closed job's file still says "blocked", but nothing can answer it
    if (j?.state === 'blocked' && !s.inRegistry) { const { needs: _n, suggestedReply: _r, ...rest } = j; return { ...rest, state: 'done' }; }
    if (j?.state !== 'blocked' || !s.lastPrompt || s.lastPrompt.ts <= j.updatedAt) return j;
    const { needs: _n, suggestedReply: _r, ...rest } = j;
    return { ...rest, state: s.status === 'running' ? 'working' : 'done' }; // the process says what it does now
  }
  /** a scheduled job of an open session, as the dashboard knows it */
  scheduleOf(sessionId: string, id: string): ScheduleInfo | undefined {
    const s = this.sessions.get(sessionId);
    return s?.inRegistry ? s.scheds?.get(id) : undefined;
  }
  /** stops asked before this server started (the chat helper keeps them for the hook): session:task → when */
  private stopsAsked = new Map<string, number>();
  applyStops(list: { sessionId: string; id: string; at: number }[]): void {
    for (const x of list) this.stopsAsked.set(`${x.sessionId}:${x.id}`, x.at);
  }
  /** you asked to stop it: shown on the job until its next run */
  markScheduleStop(sessionId: string, id: string, at: number): boolean {
    const j = this.scheduleOf(sessionId, id);
    if (!j) return false;
    j.stopAsked = at;
    return true;
  }
  /** a background job that only asked in its reply ("Needs you") while its process is idle: the next message answers it
   *  (as Claude Code's own background session — a dashboard chat would land in a copy) */
  answersJob(id: string): boolean {
    const own = (x: string) => { const s = this.sessions.get(x); return !!s && s.inRegistry && this.jobOf(s)?.state === 'blocked' && s.status !== 'running' && s.status !== 'waiting' && !this.chatWaits(s); };
    // the card's own question, or one a chat copy folded into it asks
    return own(id) || [...this.forks].some(([b, of]) => of === id && !this.ownForks.has(b) && own(b));
  }
  private jobStatus(s: SessState): { status: SessionStatus; since: number } | null {
    const j = this.jobOf(s);
    // the job file keeps its last state after the process is gone: only a running session is "needs input" / "working"
    if (!j || !s.inRegistry) return null;
    if (j.state === 'blocked') return { status: 'waiting', since: j.updatedAt };
    // a permission prompt in a working job: Claude Code's file still says working, but its tempo is not active and the registry
    // waits — Approval needed (the hook's prompt can be answered here), never "Working" for as long as nobody answers
    if (j.state === 'working' && j.tempo !== 'active' && s.status === 'waiting') return { status: 'waiting', since: j.updatedAt };
    // a session continued with no message (Remote Control) waits for one: its file says working, its tempo and the registry do not
    if (j.state === 'working' && j.tempo && j.tempo !== 'active' && s.status === 'idle') return null;
    if (j.state === 'working') return { status: 'running', since: j.updatedAt };
    if (j.state === 'done') return { status: s.status === 'running' || s.status === 'waiting' ? s.status : 'idle', since: j.updatedAt };
    return null; // stopped: whatever the registry says (usually closed)
  }
  /** live permission mode reported by the Agent Monitor hook (newer than the transcript, which only records it per turn) */
  private hookModes = new Map<string, { mode: string; ts: number }>();
  setHookMode(id: string, mode: string, ts: number): void { this.hookModes.set(id, { mode, ts }); }
  private statuslines = new Map<string, SessionStatusline>();
  private hookStates = new Map<string, HookState>();
  /** the local hook's latest signals for this session */
  setHookState(id: string, st: HookState): void { this.hookStates.set(id, st); }
  /** the hook reported this session at or after `since` (its mode at start-up or any action, a prompt, a compaction…) */
  private hookedSince(id: string, since: number): boolean {
    const h = this.hookStates.get(id), m = this.hookModes.get(id);
    return [m?.ts, h?.ask?.ts, h?.failure?.ts, h?.compact?.ts, h?.ended?.ts].some(t => t !== undefined && t >= since);
  }
  /** the statusline helper's latest extract for this session */
  setStatusline(id: string, st: SessionStatusline): void {
    this.statuslines.set(id, st);
    const s = this.sessions.get(id);
    if (s) this.learnWindow(s);
  }
  /** A statusline at least as new as the last main request read the same context: its "% left" tells the real window. */
  private freshLeft(s: SessState): number | undefined {
    const st = this.statuslines.get(s.meta.id);
    return st && typeof st.contextLeftPct === 'number' && st.ts >= s.ctxTs && s.ctxTs > 0 ? Math.max(0, Math.min(100, st.contextLeftPct)) : undefined;
  }
  /** Learn from the reading the statusline saw. Not while a compaction waits for its first request (the tokens are the old
   *  conversation's), and not from a small context: a whole-number % of a few tokens says little about the window. */
  private learnWindow(s: SessState): void {
    const left = this.freshLeft(s);
    if (left === undefined || left > 90 || !s.ctxTokens) return;
    if (s.compactedAt !== undefined && s.compactedAt > s.ctxTs) return;
    const raw = s.ctxTokens / (1 - left / 100);
    // a whole % says the window only roughly (86.2k at 22 % → 392k): one of Claude Code's windows when it is that close
    const w = KNOWN_WINDOWS.find(k => Math.abs(raw - k) <= 0.05 * k) ?? raw;
    if (w >= 50_000 && w <= 1.05 * CONTEXT_WINDOW) { s.ccWindow = w; this.updateContextPct(s); }
  }
  private modeOf(s: SessState): string | undefined {
    const h = this.hookModes.get(s.meta.id);
    return h && h.ts >= (s.modeAt ?? 0) ? h.mode : s.meta.permissionMode;
  }
  private forks = new Map<string, string>();
  /** forks you made (Fork / /fork): conversations of their own, shown with forkOf but never folded into their original */
  private ownForks = new Set<string>();
  /** `id` is a copy of `of` (the chat continued an open session in a fork). `create: false` (rebuilding from the DB) only
   *  links them: a copy that is not stored (removed from the dashboard) must not become a placeholder that "started just now".
   *  `own`: a fork you made — its own card, marked as a fork of `of`. */
  setForkOf(id: string, of: string, create = true, own = false): void {
    this.forks.set(id, of);
    if (own) this.ownForks.add(id); else this.ownForks.delete(id);
    if (!create) return;
    const o = this.sessions.get(of);
    const s = this.ensure(id);
    if (o && !s.hasMeta) { s.meta = { ...o.meta, id, startedAt: Date.now(), lastEventAt: Date.now() }; s.hasMeta = true; }
  }
  private seeded = new Map<string, Map<string, { model: string; ts: number; fast: boolean; effort?: string }>>();
  private window: [number, number][] = [];
  private today = { day: 0, tokens: 0, cost: 0 };
  limits: Limits | null = null;

  constructor(private staleAfterMs: number) {}

  /** stuck / waiting-too-long thresholds (Settings → Notifications) */
  private alertCfg: AlertCfg = { ...DEFAULT_ALERTS };
  setAlertConfig(c: AlertCfg): void { this.alertCfg = { ...c }; }
  /** open dashboard tabs: last "I am in view" / "I show notifications myself" (the host notifier stays quiet meanwhile) */
  private presence: { visibleAt?: number; notifyAt?: number } = {};
  notePresence(p: { visible: boolean; notify: boolean }, at: number): void {
    if (p.visible) this.presence.visibleAt = Math.max(this.presence.visibleAt ?? 0, at);
    if (p.notify) this.presence.notifyAt = Math.max(this.presence.notifyAt ?? 0, at);
  }

  private ensure(id: string): SessState {
    let s = this.sessions.get(id);
    if (!s) {
      s = { meta: { id, name: id.slice(0, 8), cwd: '', branch: '', source: 'other', startedAt: Date.now(), lastEventAt: 0 }, status: 'ended', inRegistry: false, tokens: 0, cacheRead: 0, costUsd: 0, ctxTs: 0, maxCtx: 0, agents: new Map(), models: this.seeded.get(id) ?? new Map() };
      this.seeded.delete(id);
      const runs = this.pendingRuns.get(id);
      if (runs) { s.workflows = runs; this.pendingRuns.delete(id); }
      this.sessions.set(id, s);
    }
    if (!s.agents.has(MAIN)) s.agents.set(MAIN, { id: MAIN, parentId: null, type: 'main', description: 'Main conversation', task: '', startedAt: s.meta.startedAt, tokens: 0, toolCalls: 0, finished: false, lastEventAt: 0 });
    return s;
  }

  applyRegistry(entries: SessionRegistryEntry[]): void {
    const seen = new Set<string>();
    for (const e of entries) {
      seen.add(e.sessionId);
      let s = this.sessions.get(e.sessionId);
      if (!s) {
        // a live session without a transcript yet (e.g. stuck on a trust dialog) — still show it
        s = this.ensure(e.sessionId);
        s.meta = { id: e.sessionId, name: e.name ?? (e.cwd.split('/').pop() || e.sessionId.slice(0, 8)), cwd: e.cwd, branch: '', source: 'cli', startedAt: e.startedAt || e.updatedAt, lastEventAt: e.updatedAt || e.startedAt };
        s.hasMeta = true;
        const main = s.agents.get(MAIN); if (main) main.startedAt = s.meta.startedAt;
      }
      s.procStart = e.startedAt || undefined; s.waitingFor = e.waitingFor; s.kind = e.kind ?? (this.jobs.has(e.sessionId) ? 'bg' : undefined); s.pid = e.pid;
      s.remoteUrl = e.bridgeSessionId ? `https://claude.ai/code/${e.bridgeSessionId}` : undefined;
      s.ccVersion = e.version;
      if (s.status !== e.status || s.statusSince === undefined) s.statusSince = e.updatedAt || Date.now();
      s.status = e.status;
      s.inRegistry = true;
      // a name the user picked wins; an automatic (derived) one only stands in until the transcript names the session
      if (e.name && (e.nameSource === 'user' ? true : !s.customName && (e.nameSource !== 'derived' || !s.hasConversation))) s.meta.name = e.name;
      s.regUserName = e.nameSource === 'user' && !!e.name;
    }
    for (const [id, s] of this.sessions) if (!seen.has(id)) { if (s.status !== 'ended') s.statusSince = s.meta.lastEventAt; s.status = 'ended'; s.inRegistry = false; s.pid = undefined; s.remoteUrl = undefined; s.ccVersion = undefined; }
    this.registryCache = entries;
  }
  private registryCache: SessionRegistryEntry[] = [];

  applySession(m: SessionMeta, at: number = m.lastEventAt): void {
    const s = this.ensure(m.id);
    s.hasConversation = true;
    s.activityAt = Math.max(s.activityAt ?? 0, m.lastEventAt);
    if (m.customName) s.customName = true;
    const name = m.customName || !s.inRegistry || !s.regUserName ? m.name : s.meta.name;
    // the placeholder created by ensure() has no real start time — take the first real one
    // a session keeps the source it started with (chatting via the SDK later does not make it "SDK")
    const source = s.hasMeta && s.meta.source !== 'other' ? s.meta.source : m.source;
    if (m.permissionMode && m.permissionMode !== s.meta.permissionMode) s.modeAt = at; // a real change in the transcript
    const permissionMode = m.permissionMode ?? s.meta.permissionMode, continuesFrom = s.meta.continuesFrom ?? m.continuesFrom;
    s.meta = { ...m, name, source, ...(permissionMode ? { permissionMode } : {}), ...(continuesFrom ? { continuesFrom } : {}), startedAt: !s.hasMeta || (s.startProvisional && !m.startedProvisional) ? m.startedAt : !s.startProvisional && m.startedProvisional ? s.meta.startedAt : Math.min(s.meta.startedAt, m.startedAt), lastEventAt: Math.max(s.meta.lastEventAt, m.lastEventAt) };
    const main = s.agents.get(MAIN);
    if (main) main.startedAt = s.hasMeta && !(s.startProvisional && !m.startedProvisional) ? Math.min(main.startedAt, s.meta.startedAt) : s.meta.startedAt;
    s.startProvisional = s.hasMeta ? !!(s.startProvisional && m.startedProvisional) : !!m.startedProvisional;
    s.hasMeta = true;
    const reg = this.registryCache.find(r => r.sessionId === m.id);
    if (reg) { s.status = reg.status; s.inRegistry = true; if (reg.name && !s.customName && reg.nameSource !== 'derived') s.meta.name = reg.name; }
  }

  applyAgent(sessionId: string, a: AgentMeta): void {
    const s = this.ensure(sessionId);
    const prev = s.agents.get(a.id);
    s.agents.set(a.id, {
      id: a.id, parentId: a.parentId ?? MAIN, type: a.type, description: a.description, task: a.task || prev?.task || '',
      startedAt: a.startedAt, ...(a.endedAt ? { endedAt: a.endedAt } : {}),
      tokens: prev?.tokens ?? 0, toolCalls: prev?.toolCalls ?? 0, ...(prev?.last ? { last: prev.last } : {}),
      ...(prev?.skillSet ? { skillSet: prev.skillSet } : {}), ...(prev?.mcpSet ? { mcpSet: prev.mcpSet } : {}),
      finished: a.finished, lastEventAt: prev?.lastEventAt ?? a.startedAt,
      ...(a.workflowRun ? { workflowRun: a.workflowRun, ...(a.workflowPhase ? { workflowPhase: a.workflowPhase } : {}) } : {}),
    });
  }

  /** a Workflow run's latest reading (its agents come through applyAgent) */
  applyWorkflow(sessionId: string, run: WorkflowRunInfo): void {
    const s = this.sessions.get(sessionId);
    // a run read before its session (the first scan reads runs mid-way): kept until the session shows up, never a card of its own
    if (!s) { const m = this.pendingRuns.get(sessionId) ?? new Map(); m.set(run.id, run); this.pendingRuns.set(sessionId, m); return; }
    (s.workflows ??= new Map()).set(run.id, run);
  }
  private pendingRuns = new Map<string, Map<string, WorkflowRunInfo>>();

  /** the session's runs for the card and the panel, newest first: phases with done / total from its agents' live status */
  private workflowsOf(s: SessState, agents: LiveAgent[], ended: boolean): WorkflowRun[] {
    if (!s.workflows?.size) return [];
    const out: WorkflowRun[] = [];
    for (const r of s.workflows.values()) {
      const mine = agents.filter(a => a.workflowRun === r.id);
      const titles = [...r.phases];
      for (const a of mine) if (a.workflowPhase && !titles.includes(a.workflowPhase)) titles.push(a.workflowPhase);
      // done = handed back its result; an agent a stopped run left behind is 'ended', never counted done
      const isDone = (a: LiveAgent) => a.status === 'done';
      const phases = titles.map(title => {
        const ps = mine.filter(a => a.workflowPhase === title);
        return { title, total: ps.length, done: ps.filter(isDone).length, running: ps.filter(a => a.status === 'running').length };
      });
      // its files can be newer than its first agent (a journal written later, a resumed run): the earliest wins
      const startedAt = Math.min(r.startedAt ?? Infinity, ...mine.map(a => a.startedAt));
      const status: WorkflowRun['status'] = r.status === 'running' && ended ? 'stopped' : r.status;
      // a run that ended with its session wrote no end of its own: it ended with its agents' last activity
      const endedAt = r.endedAt ?? (status === 'stopped' ? Math.max(startedAt, ...mine.map(a => a.endedAt ?? a.last?.ts ?? a.startedAt)) : undefined);
      out.push({
        id: r.id, name: r.name, status, startedAt: Number.isFinite(startedAt) ? startedAt : 0, ...(endedAt && Number.isFinite(endedAt) ? { endedAt } : {}),
        phases, agents: mine.length, agentsDone: mine.filter(isDone).length,
        tokens: mine.reduce((n, a) => n + a.tokens, 0), toolCalls: mine.reduce((n, a) => n + a.toolCalls, 0),
        ...(r.error ? { error: r.error } : {}),
      });
    }
    return out.sort((a, b) => b.startedAt - a.startedAt);
  }

  applyEvents(events: AvEvent[]): void {
    for (const e of events) {
      const s = this.ensure(e.sessionId);
      // a recap is written while you are away: it is no activity of the session (its "Completed" time stays)
      if (e.kind === 'schedule' || e.kind === 'schedule_fire') { this.applySchedule(s, e); continue; } // a run is no activity of its own: the turn it starts is
      if (e.kind === 'command') continue; // a typed slash command only feeds the Library's habits
      if (e.kind === 'recap') { if (e.agentId === MAIN && e.snippet && (!s.recap || e.ts >= s.recap.ts)) s.recap = { text: e.snippet, ts: e.ts }; continue; }
      if (e.kind === 'turn' && e.agentId === MAIN && e.durationMs && (!s.lastTurn || e.ts >= s.lastTurn.ts)) s.lastTurn = { ms: e.durationMs, ts: e.ts };
      if (e.kind === 'tool_call' && e.target && EDIT_TOOLS.has(e.tool ?? '') && e.target.startsWith('/')) { const m = (s.edits ??= new Map()); m.set(e.target, Math.max(m.get(e.target) ?? 0, e.ts)); }
      s.meta.lastEventAt = Math.max(s.meta.lastEventAt, e.ts);
      s.activityAt = Math.max(s.activityAt ?? 0, e.ts);
      s.hasConversation = true;
      // events stored before the parser skipped them can still hold a compaction summary or an interrupt marker
      if (e.kind === 'prompt' && e.target && !isSyntheticPrompt(e.target) && (!s.lastPrompt || e.ts >= s.lastPrompt.ts)) s.lastPrompt = { text: shortTempPaths(cleanPrompt(e.target)), ts: e.ts }; // older stored prompts still hold the whole temp path
      let a = s.agents.get(e.agentId);
      if (!a) { a = { id: e.agentId, parentId: MAIN, type: 'agent', description: '', task: '', startedAt: e.ts, tokens: 0, toolCalls: 0, finished: false, lastEventAt: e.ts }; s.agents.set(e.agentId, a); }
      a.lastEventAt = Math.max(a.lastEventAt, e.ts);
      if (e.kind === 'tool_call' && e.tool === 'Skill' && e.target) (a.skillSet ??= new Set()).add(e.target);
      if (e.kind === 'tool_call' && e.tool?.startsWith('mcp__')) (a.mcpSet ??= new Set()).add(e.tool.split('__')[1]);
      if (e.kind === 'tool_call' || e.kind === 'agent_spawn') {
        a.toolCalls++;
        if (!a.last || e.ts >= a.last.ts) a.last = { tool: e.tool ?? '', ...(e.target ? { target: e.target.length > 300 ? `${e.target.slice(0, 300)}…` : e.target } : {}), ts: e.ts }; // the card shows a line: the whole command stays in the journal
      }
      if (e.kind === 'agent_done') { a.finished = true; a.endedAt = Math.max(a.endedAt ?? 0, e.ts); } // a resumed agent's later end wins over a replayed first one
      if (e.kind === 'compact' && e.agentId === MAIN && e.ts >= (s.compactedAt ?? 0)) {
        s.compactedAt = e.ts; s.compactTrigger = e.target === 'auto' || e.target === 'manual' ? e.target : undefined;
      }
    }
  }

  /** Removed by the user: gone from the snapshot until the session shows activity after `at`. */
  /** background runs (a temp folder, isBackgroundCwd) are never a card unless Settings → Show background runs is on */
  private showBackground = false;
  setShowBackground(on: boolean): void { this.showBackground = on; if (on) for (const [id, at] of this.hidden) if (at >= BACKGROUND_HIDE) this.hidden.delete(id); }
  hide(id: string, at: number): void { this.hidden.set(id, at); }
  /** an archive undone (Sessions → Archived → Restore) */
  unhide(id: string): void { this.hidden.delete(id); }

  /** Context % from the latest main request in the DB (sessions idle longer than the usage replay window). */
  seedContext(sessionId: string, ts: number, model: string, contextTokens: number, maxContext = contextTokens): void {
    const s = this.sessions.get(sessionId); // never creates a session (hidden or out of retention ones stay out)
    if (!s) return;
    s.maxCtx = Math.max(s.maxCtx, maxContext, contextTokens);
    const st = this.statuslines.get(sessionId);
    if (ts >= s.ctxTs && st && st.ts < ts) this.learnWindow(s);
    if (ts >= s.ctxTs) { s.ctxTs = ts; s.ctxTokens = contextTokens; s.ctxModel = model; this.learnWindow(s); }
    this.updateContextPct(s);
  }

  /** Context fields of a snapshot: after a compaction the last size is stale, so it is left out until the next main request. */
  private contextOf(s: SessState): Pick<LiveSession, 'contextPct' | 'contextLevel' | 'contextLeftPct' | 'contextTokens' | 'contextWindow' | 'compaction'> {
    const pending = s.compactedAt !== undefined && s.compactedAt > s.ctxTs;
    const compaction = s.compactedAt !== undefined ? { compaction: { at: s.compactedAt, ...(s.compactTrigger ? { trigger: s.compactTrigger } : {}), ...(pending ? { pending: true } : {}) } } : {};
    if (pending || s.contextPct === undefined || s.ctxTokens === undefined) return compaction;
    if (s.ccWindow) {
      // Claude Code's own numbers: its statusline when it read this very request, else the window it showed
      // its statusline's "% left" counts the autocompact buffer as free; /context does not: Free space = that less the buffer
      const fresh = this.freshLeft(s), w = s.ccWindow, t = s.ctxTokens;
      const leftPct = fresh !== undefined ? Math.max(0, Math.round(fresh - ((OUTPUT_RESERVE + AUTOCOMPACT_BUFFER) / w) * 100)) : freePct(t, w);
      const level = t >= w - OUTPUT_RESERVE - AUTOCOMPACT_BUFFER ? 'full' as const : t >= w - OUTPUT_RESERVE - AUTOCOMPACT_BUFFER - WARNING_BUFFER ? 'low' as const : undefined;
      return { contextPct: fresh !== undefined ? 100 - fresh : s.contextPct, ...(level ? { contextLevel: level } : {}), contextLeftPct: leftPct, contextTokens: t, contextWindow: w, ...compaction };
    }
    const w = contextWindow(s.ctxModel, s.maxCtx), { level, leftPct } = contextState(s.ctxTokens, w);
    return { contextPct: s.contextPct, ...(level ? { contextLevel: level } : {}), contextLeftPct: leftPct, contextTokens: s.ctxTokens, contextWindow: w, ...compaction };
  }

  private updateContextPct(s: SessState): void {
    if (s.ctxTokens === undefined) return;
    s.contextPct = (s.ctxTokens / (s.ccWindow ?? contextWindow(s.ctxModel, s.maxCtx))) * 100;
  }

  seedTotals(sessionId: string, agentId: string, tokens: number, toolCalls?: number): void {
    const a = this.ensure(sessionId).agents.get(agentId);
    if (a) { a.tokens = tokens; if (toolCalls !== undefined) a.toolCalls = toolCalls; }
  }

  seedSessionTotals(sessionId: string, tokens: number, costUsd: number, cacheRead = 0): void {
    const s = this.ensure(sessionId);
    s.tokens = tokens; s.costUsd = costUsd; s.cacheRead = cacheRead;
  }

  private noteModel(s: SessState, agentId: string, model: string, ts: number, fast: boolean, effort?: string): void {
    const cur = s.models.get(agentId);
    if (!model || (cur && ts < cur.ts)) return;
    s.models.set(agentId, { model, ts, fast, ...(effort ? { effort } : {}) });
  }

  /** Latest known model from the DB (sessions whose last request is older than the usage replay window). */
  seedModel(sessionId: string, agentId: string, model: string, ts: number, fast = false, effort?: string): void {
    const s = this.sessions.get(sessionId);
    if (s) { this.noteModel(s, agentId, model, ts, fast, effort); return; }
    // not live yet: remember it so the session shows its model as soon as it appears
    const m = this.seeded.get(sessionId) ?? new Map();
    m.set(agentId, { model, ts, fast, ...(effort ? { effort } : {}) }); this.seeded.set(sessionId, m);
  }

  /** totals:false = only rolling window / today / context (used when totals were seeded from the DB) */
  applyUsage(recs: UsageRec[], opts: { totals?: boolean } = {}): void {
    const totals = opts.totals ?? true;
    for (const u of recs) {
      const s = this.ensure(u.sessionId);
      const t = tok(u);
      if (totals) {
        s.tokens += t;
        s.cacheRead += u.cacheRead;
        s.costUsd += u.costUsd ?? 0;
        const a = s.agents.get(u.agentId);
        if (a) a.tokens += t;
      }
      // this turn's output (the terminal's ↓ count): every request since your last prompt, sub-agents included
      if (totals && s.lastPrompt && u.ts >= s.lastPrompt.ts) {
        if (s.turnOut?.since !== s.lastPrompt.ts) s.turnOut = { since: s.lastPrompt.ts, out: 0 };
        s.turnOut.out += u.output;
      }
      this.noteModel(s, u.agentId, u.model, u.ts, u.speed === 'fast', u.effort);
      if (u.agentId === MAIN) {
        const c = u.input + u.cacheRead + u.cacheWrite + u.cacheWrite1h;
        // the largest context counts only for the model in use: a 1M window earned on one model is not another's
        // the reading the statusline saw: the old one only when the statusline came before this request (it may also be
        // this very request, written before the ingester read it)
        const st = this.statuslines.get(s.meta.id);
        if (u.ts >= s.ctxTs && st && st.ts < u.ts) this.learnWindow(s);
        if (u.ts >= s.ctxTs && s.ctxModel !== undefined && u.model !== s.ctxModel) { s.maxCtx = 0; s.ccWindow = undefined; }
        if (u.ts >= s.ctxTs || u.model === s.ctxModel) s.maxCtx = Math.max(s.maxCtx, c);
        if (u.ts >= s.ctxTs) { s.ctxTs = u.ts; s.ctxTokens = c; s.ctxModel = u.model; this.learnWindow(s); }
        this.updateContextPct(s);
      }
      this.window.push([u.ts, t]);
      const day = startOfDay(u.ts);
      if (day > this.today.day) this.today = { day, tokens: 0, cost: 0 };
      if (day === this.today.day) { this.today.tokens += t; this.today.cost += u.costUsd ?? 0; }
    }
  }

  /** Registry updatedAt can lag during long tool calls; fresh transcript activity overrides "stale". */
  private effective(s: SessState, now: number): SessionStatus {
    const c = this.chats.get(s.meta.id);
    if (c?.running) return this.chatWaits(s) ? 'waiting' : 'running';
    const js = this.jobStatus(s);
    if (js) return js.status;
    // a chat turn that finished is "Completed"; a session with no process (closed) stays so only for the Completed window,
    // then it is Closed again — never "Idle · open" without a terminal or job behind it
    if (c && (s.status === 'idle' || (s.status === 'ended' && now - c.ts < CHAT_DONE_MS)) && c.ts >= (s.statusSince ?? 0)) return 'idle';
    if (s.status === 'stale' && now - s.meta.lastEventAt < this.staleAfterMs) return 'running';
    // a Workflow run works in its own agents' files: a quiet main transcript is no "No response" while one runs
    if (s.status === 'stale' && s.inRegistry && [...(s.workflows?.values() ?? [])].some(r => r.status === 'running')) return 'running';
    return s.status;
  }

  private agentStatus(s: SessState, a: AgentState, now: number, seen: Set<string> = new Set()): AgentStatus {
    const ss = this.effective(s, now);
    if (a.id === MAIN) return ss;
    if (a.finished || a.endedAt) {
      // an agent of a stopped or failed Workflow run that never handed back its result: ended, not done
      const run = a.workflowRun ? s.workflows?.get(a.workflowRun) : undefined;
      if (run && run.status !== 'running' && run.agents[a.id] && !run.agents[a.id].done) return 'ended';
      // finished, but writing again (woken by its own background shell / monitor): running while it stays active, as Claude Code shows it
      const woke = a.endedAt !== undefined && a.lastEventAt > a.endedAt + 2000;
      if (woke && now - a.lastEventAt < this.staleAfterMs && ss !== 'ended') return 'running';
      // its turn ended, but a sub-agent it launched still runs and will wake it with its result: still at work
      return ss !== 'ended' && this.hasOpenChild(s, a.id, now, seen.add(a.id)) ? 'running' : 'done';
    }
    if (ss === 'stale' || ss === 'ended') return ss;
    // a session waiting for your answer holds its quiet sub-agents (one of them is usually the one asking): not "no response"
    if (now - a.lastEventAt > this.staleAfterMs) return ss === 'waiting' ? 'waiting' : 'stale';
    return 'running';
  }

  /** A sub-agent of `id` (at any depth) that is still running or waiting. */
  private hasOpenChild(s: SessState, id: string, now: number, seen: Set<string>): boolean {
    for (const c of s.agents.values()) {
      if (c.parentId !== id || seen.has(c.id)) continue;
      seen.add(c.id);
      const cs = this.agentStatus(s, c, now, seen);
      if (cs === 'running' || cs === 'waiting') return true;
    }
    return false;
  }

  private applySchedule(s: SessState, e: AvEvent): void {
    const x = e.sched; if (!x) return;
    const m = (s.scheds ??= new Map()), calls = (s.schedCalls ??= new Map());
    const id = x.id;
    if (e.kind === 'schedule_fire') {
      const j = id ? m.get(id) : undefined; if (!j) return;
      if (j.lastFireAt && e.ts > j.lastFireAt) j.gapMs = e.ts - j.lastFireAt;
      j.fires++; j.lastFireAt = Math.max(j.lastFireAt ?? 0, e.ts);
      // a run after you asked to stop it is told to delete it (or is skipped by the hook): it is done here
      const asked = j.stopAsked ?? this.stopsAsked.get(`${e.sessionId}:${j.id}`);
      if (!j.recurring || (asked && e.ts >= asked)) m.delete(j.id);
      else if (j.via === 'loop' && j.nextAt && j.nextAt <= e.ts + 60_000) delete j.nextAt; // this wake-up happened; the next one is armed anew
      return;
    }
    if (x.stop) { if (id) m.delete(id); return; }
    // the call: remembered until its answer names the job
    if (!x.nextAt && !x.human) { if (e.callId) calls.set(e.callId, { ...(x.cron ? { cron: x.cron } : {}), ...(x.recurring !== undefined ? { recurring: x.recurring } : {}), ...(e.snippet ? { prompt: e.snippet } : {}), ...(x.reason ? { reason: x.reason } : {}) }); return; }
    if (!id) return;
    const call = e.callId ? calls.get(e.callId) : undefined;
    if (e.callId) calls.delete(e.callId);
    if (x.via === 'loop') {
      const prev = m.get('loop');
      m.set('loop', { id: 'loop', via: 'loop', ...(call?.prompt ?? prev?.prompt ? { prompt: call?.prompt ?? prev?.prompt } : {}), ...(call?.reason ?? prev?.reason ? { reason: call?.reason ?? prev?.reason } : {}),
        recurring: true, createdAt: prev?.createdAt ?? e.ts, nextAt: x.nextAt, fires: prev?.fires ?? 0, ...(prev?.lastFireAt ? { lastFireAt: prev.lastFireAt } : {}) });
      return;
    }
    const recurring = x.recurring ?? call?.recurring ?? true;
    m.set(id, { id, via: 'cron', ...(call?.cron ? { cron: call.cron } : {}), ...(x.human ? { human: x.human } : {}), ...(call?.prompt ? { prompt: call.prompt } : {}), recurring, ...(x.durable !== undefined ? { durable: x.durable } : {}),
      createdAt: e.ts, ...(x.nextAt ? (recurring ? { firstAt: x.nextAt } : { nextAt: x.nextAt }) : {}), fires: 0, ...(recurring && x.maxAgeMs ? { expiresAt: e.ts + x.maxAgeMs } : {}) });
  }

  /** The jobs still due to run: only in an open session, not expired, and a /loop only while its next wake-up is ahead (or just due), or it is running a wake-up now. */
  private schedulesOf(s: SessState, now: number): ScheduleInfo[] {
    if (!s.inRegistry || !s.scheds?.size) return [];
    return [...s.scheds.values()].filter(j => (!j.expiresAt || j.expiresAt > now) && (j.via !== 'loop' || (j.nextAt !== undefined ? j.nextAt > now - 5 * 60_000 : (j.lastFireAt ?? 0) > now - 10 * 60_000))).map(j => {
      const asked = j.stopAsked ?? this.stopsAsked.get(`${s.meta.id}:${j.id}`);
      return { ...j, ...(asked ? { stopAsked: asked } : {}) };
    });
  }

  /** When the shown status began. */
  private sinceOf(s: SessState): number | undefined {
    const c = this.chats.get(s.meta.id), js = this.jobStatus(s);
    if (c?.running && this.chatWaits(s)) return c.waitingSince ?? s.statusSince ?? c.ts;
    if (c && (c.running || c.ts >= (s.statusSince ?? 0))) return c.ts;
    // a working job counts from when the process went busy (the job file and the transcript update on every step)
    if (js?.status === 'running') return s.status === 'running' && s.statusSince !== undefined ? s.statusSince : js.since;
    const quiet = s.status === 'idle' || !!js;
    const base = js ? js.since : s.statusSince;
    return quiet && base !== undefined ? Math.max(base, s.activityAt ?? 0) : base;
  }

  /** One session as a card (before folding its dashboard copies into it). */
  private entry(s: SessState, now: number): LiveSession {
    const list = [...s.agents.values()];
    const agents: LiveAgent[] = list.map(a => {
      const { finished, lastEventAt, skillSet, mcpSet, ...rest } = a;
      const m = s.models.get(a.id);
      return { ...rest, ...(m ? { model: m.model, ...(m.fast ? { fast: true } : {}), ...(m.effort ? { effort: m.effort } : {}) } : {}), status: this.agentStatus(s, a, now), children: list.filter(x => x.parentId === a.id).length,
        ...(skillSet?.size ? { skills: [...skillSet] } : {}), ...(mcpSet?.size ? { mcpServers: [...mcpSet] } : {}) };
    });
    return {
      id: s.meta.id, ...(this.forks.has(s.meta.id) ? { forkOf: this.forks.get(s.meta.id)!, ...(this.ownForks.has(s.meta.id) ? { forkOwn: true as const } : {}) } : {}), name: s.meta.name, cwd: s.meta.cwd, branch: s.meta.branch, source: s.meta.source, status: this.effective(s, now), ...(() => { const since = this.sinceOf(s); return since !== undefined ? { statusSince: since } : {}; })(), ...(() => { const j = this.jobOf(s); const w = j?.state === 'blocked' && s.inRegistry ? (j.needs ?? j.detail) : s.status === 'waiting' ? s.waitingFor : this.chatWaits(s) ? 'permission prompt' : undefined; return w ? { waitingFor: w } : {}; })(),
      ...(() => { const j = this.jobOf(s); return j ? { job: { state: j.state, ...(j.detail ? { detail: j.detail } : {}), ...(j.needs ? { needs: j.needs } : {}), ...(j.suggestedReply ? { suggestedReply: j.suggestedReply } : {}), ...(j.inFlight ? { inFlight: j.inFlight } : {}) } } : {}; })(), ...(s.kind ? { kind: s.kind } : {}), ...(s.remoteUrl ? { remoteUrl: s.remoteUrl } : {}), ...(s.ccVersion ? { ccVersion: s.ccVersion } : {}), hasConversation: !!s.hasConversation, ...(s.pid ? { pid: s.pid } : {}),
      startedAt: s.meta.startedAt, lastEventAt: s.meta.lastEventAt, tokens: s.tokens, cacheReadTokens: s.cacheRead, costUsd: s.costUsd,
      ...this.contextOf(s),
      ...(() => { const sk = new Set<string>(), mc = new Set<string>(); for (const a of list) { a.skillSet?.forEach(x => sk.add(x)); a.mcpSet?.forEach(x => mc.add(x)); } return { ...(sk.size ? { skills: [...sk] } : {}), ...(mc.size ? { mcpServers: [...mc] } : {}) }; })(),
      ...(s.lastPrompt ? { lastPrompt: s.lastPrompt } : {}),
      ...(s.lastTurn ? { lastTurn: s.lastTurn } : {}),
      ...(this.statuslines.has(s.meta.id) ? { statusline: this.statuslines.get(s.meta.id)! } : {}),
      ...(s.inRegistry ? { hooked: this.hookedSince(s.meta.id, (s.procStart ?? 0) - 5000) } : {}),
      ...(() => { // the local hook: what a permission prompt asks (while it waits), a failed turn and a compaction (until it works again)
        const h = this.hookStates.get(s.meta.id); if (!h) return {};
        const status = this.effective(s, now), after = (ts: number) => (s.activityAt ?? 0) <= ts + 300;
        return {
          ...(h.ask && status === 'waiting' && h.ask.ts >= (s.statusSince ?? 0) - 5000 ? { permissionAsk: { tool: h.ask.tool, ...(h.ask.target ? { target: h.ask.target } : {}), ...(h.ask.id && h.ask.until && h.ask.until > now ? { id: h.ask.id, until: h.ask.until } : {}), ...(h.ask.questions ? { questions: h.ask.questions } : {}) } } : {}),
          ...(h.failure && after(h.failure.ts) && status !== 'running' ? { failure: { error: h.failure.error, ...(h.failure.details ? { details: h.failure.details } : {}), ts: h.failure.ts } } : {}),
          ...(h.compact && !h.compact.done && now - h.compact.ts < 10 * 60_000 ? { compacting: true } : {}),
        };
      })(),
      ...(() => { const sc = this.schedulesOf(s, now); return sc.length ? { schedules: sc } : {}; })(),
      ...(() => { const w = this.workflowsOf(s, agents, this.effective(s, now) === 'ended'); return w.length ? { workflows: w } : {}; })(),
      ...(s.recap && (!s.lastPrompt || s.recap.ts > s.lastPrompt.ts) ? { recap: s.recap } : {}),
      ...(() => { const st = this.effective(s, now); return (st === 'running' || st === 'waiting') && s.turnOut && s.lastPrompt && s.turnOut.since === s.lastPrompt.ts && s.turnOut.out > 0 ? { turnOutputTokens: s.turnOut.out } : {}; })(),
      ...(() => { const pm = this.modeOf(s); return pm ? { permissionMode: pm } : {}; })(),
      ...(s.meta.continuesFrom ? { continuesFrom: s.meta.continuesFrom } : {}),
      ...(() => { const m = s.models.get(MAIN); return m ? { model: m.model, ...(m.fast ? { fast: true } : {}) } : {}; })(),
      agents,
    };
  }

  /** The original a dashboard copy belongs to (through copies of copies); the id itself when it is no copy or its original is unknown. */
  private rootOf(id: string): string {
    let r = id;
    for (let i = 0; i < 20 && this.forks.has(r) && !this.ownForks.has(r); i++) {
      const of = this.forks.get(r)!;
      if (!this.sessions.has(of) || of === id) break;
      r = of;
    }
    return r;
  }

  /**
   * The original's card with its chat branches folded in: working if any part works, tokens and cost added up (each part
   * stores only its own requests — the history a copy repeats has the same message id:requestId and is stored once),
   * model / context / last prompt from the part with the newest activity, the branch's sub-agents under the card.
   */
  private fold(root: SessState, own: LiveSession, br: SessState[], now: number): LiveSession {
    const parts = br.map(b => ({ s: b, e: this.entry(b, now) }));
    const all = [{ s: root, e: own }, ...parts];
    const lead = all.reduce((a, b) => (ORDER[b.e.status] < ORDER[a.e.status] ? b : a));
    const head = all.reduce((a, b) => ((b.s.activityAt ?? 0) > (a.s.activityAt ?? 0) ? b : a));
    const main = own.agents.find(a => a.id === MAIN);
    const extra: LiveAgent[] = [];
    for (const p of parts) for (const a of p.e.agents) {
      if (a.id !== MAIN) { extra.push({ ...a, sessionId: p.s.meta.id }); continue; }
      if (main) { main.tokens += a.tokens; main.toolCalls += a.toolCalls; if (a.last && (!main.last || a.last.ts > main.last.ts)) main.last = a.last; }
    }
    if (main) { main.status = lead.e.status; main.children += extra.filter(a => a.parentId === MAIN).length; }
    // the main agent talks with the newest part's model (as the card and the panel header both say)
    const headMain = head.e.agents.find(a => a.id === MAIN);
    if (main && head.s !== root && headMain?.model) {
      main.model = headMain.model;
      if (headMain.fast) main.fast = true; else delete main.fast;
      if (headMain.effort) main.effort = headMain.effort; else delete main.effort;
    }
    const { contextPct: _p, contextLevel: _l, contextLeftPct: _r, compaction: _c, model: _m, fast: _f, statusSince: _s, waitingFor: _w, ...rest0 } = own;
    const { permissionAsk: _a, ...restNoAsk } = rest0;
    const rest = lead.s !== root ? restNoAsk : rest0;
    const ctx = head.e.contextPct !== undefined || head.e.compaction ? head.e : own;
    const mod = head.e.model ? head.e : own;
    const lastPrompt = all.map(x => x.e.lastPrompt).filter(x => !!x).sort((a, b) => b!.ts - a!.ts)[0];
    const union = (k: 'skills' | 'mcpServers') => { const v = [...new Set(all.flatMap(x => x.e[k] ?? []))]; return v.length ? { [k]: v } : {}; };
    return {
      ...rest,
      status: lead.e.status, ...(lead.e.statusSince !== undefined ? { statusSince: lead.e.statusSince } : {}), ...(lead.e.waitingFor ? { waitingFor: lead.e.waitingFor } : {}),
      lastEventAt: Math.max(...all.map(x => x.e.lastEventAt)),
      tokens: all.reduce((n, x) => n + x.e.tokens, 0), cacheReadTokens: all.reduce((n, x) => n + (x.e.cacheReadTokens ?? 0), 0), costUsd: all.reduce((n, x) => n + x.e.costUsd, 0),
      ...(ctx.contextPct !== undefined ? { contextPct: ctx.contextPct } : {}), ...(ctx.contextLevel ? { contextLevel: ctx.contextLevel } : {}),
      ...(ctx.contextLeftPct !== undefined ? { contextLeftPct: ctx.contextLeftPct } : {}), ...(ctx.compaction ? { compaction: ctx.compaction } : {}),
      ...(mod.model ? { model: mod.model, ...(mod.fast ? { fast: true } : {}) } : {}),
      ...union('skills'), ...union('mcpServers'),
      // Remote Control: the link of whichever part is connected (a background copy of a closed original, say)
      ...(() => { const u = all.find(x => x.e.remoteUrl)?.e.remoteUrl; return u ? { remoteUrl: u } : {}; })(),
      // the Claude Code version of the part whose process runs (the one Stop and Restart reach)
      ...(() => { const v = lead.e.ccVersion ?? all.find(x => x.e.ccVersion)?.e.ccVersion; return v ? { ccVersion: v } : {}; })(),
      ...(lastPrompt ? { lastPrompt } : {}),
      // a Workflow run started in a copy belongs to the one card too (its agents come with `extra`)
      ...(() => { const w = all.flatMap(x => x.e.workflows ?? []).sort((a, b) => b.startedAt - a.startedAt); return w.length ? { workflows: w } : {}; })(),
      agents: [...own.agents, ...extra],
      branches: parts.map(p => ({ id: p.s.meta.id, startedAt: p.e.startedAt, lastEventAt: p.e.lastEventAt, status: p.e.status, tokens: p.e.tokens, cacheReadTokens: p.e.cacheReadTokens ?? 0, costUsd: p.e.costUsd })),
      ...(head.s !== root ? { resumeId: head.s.meta.id } : {}),
      // a copy that leads (waiting, working): its prompt goes with its own id (answered there), and — the original being
      // closed — its process, so Stop session reaches it
      ...(lead.s !== root ? {
        ...(lead.e.permissionAsk ? { permissionAsk: { ...lead.e.permissionAsk, sessionId: lead.s.meta.id } } : {}),
        ...(lead.e.hooked !== undefined ? { hooked: lead.e.hooked } : {}),
        ...(lead.e.job ? { job: { ...lead.e.job, sessionId: lead.s.meta.id } } : {}),
        // Stop session stops the part that is at work or asks (never the terminal in place of its copy)
        ...(lead.e.pid ? { stopId: lead.s.meta.id, ...(lead.e.kind ? { stopKind: lead.e.kind } : {}), ...(!own.pid ? { pid: lead.e.pid, ...(lead.e.kind ? { kind: lead.e.kind } : {}) } : {}) } : {}),
      } : {}),
    };
  }

  /**
   * Where the next dashboard chat message for a conversation goes: the part with the newest activity (original or a
   * chat branch). Open in a terminal / the background → a new copy of it (two processes appending to one transcript fork
   * the conversation inside the file); otherwise it is continued in place.
   */
  /** the session itself is open in a terminal right now (Claude Code's interactive process, not a background one) */
  inTerminal(id: string): boolean {
    const s = this.sessions.get(id);
    return !!s?.pid && s.kind === 'interactive';
  }

  /** a session's folder, also while it is not on a card (hidden as continued, or an old closed one still held) */
  cwdOf(id: string): string | undefined { return this.sessions.get(id)?.meta.cwd || undefined; }

  chatTarget(id: string): { root: string; resume: string; fork: boolean } | null {
    if (!this.sessions.has(id)) return null;
    const root = this.rootOf(id);
    let head = this.sessions.get(root)!;
    for (const s of this.sessions.values()) if (s !== head && this.rootOf(s.meta.id) === root && (s.activityAt ?? 0) > (head.activityAt ?? 0)) head = s;
    return { root, resume: head.meta.id, fork: !!head.pid };
  }

  snapshot(now: number): LiveSnapshot {
    const sessions: LiveSession[] = [];
    const subjects: AlertSubject[] = [];
    const editors = new Map<string, Set<string>>();
    // sessions continued under a new id → the newest activity of their continuation (one pass, not one per session)
    // a move to the background hides the old (still open) terminal entry; any other copy hides only closed originals
    const continued = new Map<string, number>(), movedToBg = new Map<string, number>();
    for (const b of this.sessions.values()) {
      const from = b.meta.continuesFrom;
      if (!from || this.forks.has(b.meta.id)) continue;
      continued.set(from, Math.max(continued.get(from) ?? -1, b.activityAt ?? 0));
      if (b.kind === 'bg' || this.jobs.has(b.meta.id)) movedToBg.set(from, Math.max(movedToBg.get(from) ?? -1, b.activityAt ?? 0));
    }
    // dashboard chat copies (forks) are folded into their original: one card per conversation, the copies as its branches
    const branchesOf = new Map<string, SessState[]>();
    for (const s of this.sessions.values()) {
      const r = this.rootOf(s.meta.id);
      if (r === s.meta.id || !s.hasMeta) continue;
      // a branch removed from the dashboard stays out until it shows new activity (like a removed card)
      const h = this.hidden.get(s.meta.id);
      if (h !== undefined && (s.activityAt ?? 0) <= h) continue;
      branchesOf.set(r, [...(branchesOf.get(r) ?? []), s]);
    }
    for (const s of this.sessions.values()) {
      if (this.rootOf(s.meta.id) !== s.meta.id) continue; // shown inside its original
      if (!this.showBackground && isBackgroundCwd(s.meta.cwd)) continue; // a plugin's helper run, an eval, a test: out of the way
      const br = branchesOf.get(s.meta.id) ?? [], all = [s, ...br];
      // the conversation's newest activity / last event, whichever part it was in
      const act = Math.max(...all.map(x => x.activityAt ?? 0)), last = Math.max(...all.map(x => x.meta.lastEventAt));
      const busy = all.some(x => x.status === 'running' || x.status === 'waiting' || this.chats.get(x.meta.id)?.running);
      if (all.every(x => this.effective(x, now) === 'ended') && now - last > KEEP_ENDED_MS) continue;
      const job = this.jobs.get(s.meta.id);
      // a finished background job older than a day is history, not a live card (blocked / working always show)
      if (job && !s.inRegistry && now - Math.max(job.updatedAt, last) > KEEP_ENDED_MS) continue;
      // continued under a new id (moved to the background): show only the newer one, unless the old one was used again
      // (copied history keeps its old timestamps, so compare the latest activity, and never hide a busy session)
      if (!busy && act <= ((s.inRegistry ? movedToBg : continued).get(s.meta.id) ?? -1)) continue;
      const h = this.hidden.get(s.meta.id);
      if (h !== undefined) { if (act <= h) continue; this.hidden.delete(s.meta.id); }
      const own = this.entry(s, now);
      const card = br.length ? this.fold(s, own, br, now) : own;
      sessions.push(card);
      if (card.status !== 'ended') for (const x of all) for (const [f, t] of x.edits ?? []) if (now - t <= CONFLICT_MS) (editors.get(f) ?? editors.set(f, new Set()).get(f)!).add(card.id);
      // alerts need the transcript activity the card leaves out (never the registry heartbeat)
      const agentActivity = new Map<string, number>();
      for (const x of all) for (const a of x.agents.values()) if (a.id !== MAIN) agentActivity.set(a.id, Math.max(agentActivity.get(a.id) ?? 0, a.lastEventAt));
      const tempo = job && s.inRegistry ? job.tempo : undefined;
      subjects.push({ session: card, activityAt: act, agentActivity, ...(tempo ? { jobTempo: tempo } : {}) });
    }
    // the same file edited by two open sessions lately: both cards say so
    for (const card of sessions) {
      const c = [...editors].filter(([, ids]) => ids.has(card.id) && ids.size > 1).map(([file, ids]) => ({ file, with: [...ids].filter(i => i !== card.id) }));
      if (c.length) card.conflicts = c.slice(0, 5);
    }
    // stable within a status group (newest session first) so the layout doesn't jump on every event
    sessions.sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.startedAt - a.startedAt || a.id.localeCompare(b.id));
    this.window = this.window.filter(([t]) => now - t <= 60_000);
    if (startOfDay(now) > this.today.day) this.today = { day: startOfDay(now), tokens: 0, cost: 0 };
    const kpis: Kpis = {
      agentsRunning: sessions.reduce((n, s) => n + s.agents.filter(a => a.status === 'running').length, 0),
      needsYou: sessions.filter(s => s.status === 'waiting').length,
      tokensPerMin: this.window.reduce((n, [, t]) => n + t, 0),
      tokensToday: this.today.tokens,
      costTodayUsd: this.today.cost,
    };
    let tips: Tip[] | undefined;
    if (this.tipsFor) { try { tips = this.tipsFor(sessions, this.limits ?? null, now); } catch (e) { console.error('[tips]', e); tips = []; } }
    return { sessions, kpis, limits: this.limits, serverTime: now, alerts: computeAlerts(subjects, now, this.alertCfg), presence: { ...this.presence }, ...(tips ? { tips } : {}) };
  }
}
