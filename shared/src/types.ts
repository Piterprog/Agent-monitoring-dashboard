import type { PlanId } from './plan.js';
export * from './plan.js';
export * from './analysis.js';
export * from './tips.js';
export * from './prompts.js';
export * from './background.js';
import type { Tip, TipsMode } from './tips.js';
export type SessionStatus = 'running' | 'waiting' | 'idle' | 'stale' | 'ended';
export type AgentStatus = 'running' | 'waiting' | 'idle' | 'done' | 'stale' | 'ended';
export type EventKind =
  | 'prompt'
  | 'tool_call'
  | 'agent_spawn'
  | 'agent_done'
  | 'permission_wait'
  | 'narration'
  /** Claude's thinking before it answers or acts (snippet = the text, redacted, capped) */
  | 'thinking'
  | 'tool_result'
  | 'permission_denied'
  | 'agent_result'
  /** Claude Code compacted the conversation (compact_boundary): target = 'auto' | 'manual' */
  | 'compact'
  /** a turn ended: durationMs = how long it took */
  | 'turn'
  /** Claude Code's recap for when you come back (snippet = its text) */
  | 'recap'
  /** a scheduled job was made, answered, or stopped (CronCreate / CronDelete / ScheduleWakeup): sched, snippet = its prompt */
  | 'schedule'
  /** a scheduled job ran (Claude Code sent its prompt by itself): sched.id */
  | 'schedule_fire'
  /** a slash command you typed: target = its name only (/clear); its arguments are never kept */
  | 'command'
  /** what a slash command printed (Claude Code ran it itself, e.g. /context): snippet = its output, shown in the chat */
  | 'command_output';

/** What a schedule event says. `via: 'loop'` is /loop (ScheduleWakeup, one per session, id 'loop'); `via: 'cron'` is a CronCreate job. */
export interface ScheduleEventInfo {
  via: 'cron' | 'loop';
  id?: string;
  /** a 5-field cron in the local time zone (CronCreate) */
  cron?: string;
  /** Claude Code's own words, e.g. "Every 5 minutes" */
  human?: string;
  recurring?: boolean;
  /** kept across restarts (otherwise it dies with the session) */
  durable?: boolean;
  /** the next run, ms */
  nextAt?: number;
  /** a recurring job ends on its own after this long */
  maxAgeMs?: number;
  /** /loop: the delay asked for, and why */
  delaySec?: number;
  reason?: string;
  stop?: boolean;
}

/** A job that runs on its own in a session: a CronCreate job or a /loop. */
export interface ScheduleInfo {
  id: string;
  via: 'cron' | 'loop';
  cron?: string;
  human?: string;
  /** the prompt each run sends */
  prompt?: string;
  recurring: boolean;
  durable?: boolean;
  createdAt: number;
  /** the first run Claude Code announced (its fixed offset from the bare cron, e.g. :47 s) */
  firstAt?: number;
  /** the next run when it is known exactly (a /loop wake-up, a one-shot job) */
  nextAt?: number;
  lastFireAt?: number;
  /** the time between its last two runs: Claude Code runs a job a little early each time, so this beats the bare cron */
  gapMs?: number;
  fires: number;
  /** a recurring job expires at this time */
  expiresAt?: number;
  reason?: string;
  /** you asked to stop it in the dashboard (ms): its next run deletes it instead of doing it */
  stopAsked?: number;
}
export type Source = 'cli' | 'desktop' | 'sdk' | 'other';

/** agentId of a session's main conversation */
export const MAIN = 'main';

export interface AvEvent {
  id: string;
  ts: number;
  sessionId: string;
  agentId: string;
  kind: EventKind;
  tool?: string;
  target?: string;
  ok?: boolean;
  exitCode?: number;
  durationMs?: number;
  interrupted?: boolean;
  timedOut?: boolean;
  added?: number;
  removed?: number;
  snippet?: string;
  /** a step that worked: the first lines it printed (redacted), or "Read N lines" */
  output?: string;
  callId?: string;
  sched?: ScheduleEventInfo;
  /** pull requests a command made or touched (Claude Code's gitOperation record) or printed: a URL, a number, what was done */
  prs?: PrRef[];
}
export interface PrRef { url?: string; number?: number; action?: 'created' | 'edited' | 'merged' | 'closed' | 'reopened' | 'commented' }

export interface UsageRec {
  key: string;
  ts: number;
  sessionId: string;
  agentId: string;
  model: string;
  input: number;
  output: number;
  cacheWrite: number;
  cacheWrite1h: number;
  cacheRead: number;
  speed?: string;
  serviceTier?: string;
  /** reasoning effort the request ran at (low / medium / high / …), when the transcript says */
  effort?: string;
  costUsd?: number;
}

/**
 * A dashboard chat branch: the chat continued a conversation that was open in a terminal, so Claude Code made a copy
 * (`--fork-session`, a new session id). The copy is folded into its original and shown as a branch of it, never as a card of its own.
 */
export interface SessionBranch {
  id: string;
  startedAt: number;
  lastEventAt: number;
  /** live only */
  status?: SessionStatus;
  /** the branch's own requests (the history it copied is counted once, in the original) */
  tokens: number;
  cacheReadTokens?: number;
  costUsd: number;
}

export interface LiveAgent {
  id: string;
  /** set when this agent runs in a chat branch (its events are stored under that session id) */
  sessionId?: string;
  parentId: string | null;
  type: string;
  description: string;
  task: string;
  status: AgentStatus;
  startedAt: number;
  endedAt?: number;
  tokens: number;
  toolCalls: number;
  children: number;
  last?: { tool: string; target?: string; ts: number };
  /** distinct skills / MCP servers this agent used, in first-use order */
  skills?: string[];
  mcpServers?: string[];
  /** model of this agent's latest request */
  model?: string;
  fast?: boolean;
  /** reasoning effort of this agent's latest request */
  effort?: string;
  /** an agent of a Workflow run (Claude Code's multi-agent tool): the run's id and this agent's phase */
  workflowRun?: string;
  workflowPhase?: string;
}

/** A Workflow run of a session (Claude Code's Workflow tool): its phases and how far each got. Its agents are the session's
 *  agents with this `workflowRun`. Only names, titles, states and counts: never a prompt, result, script or log. */
export interface WorkflowRun {
  id: string;
  name: string;
  /** stopped = the session ended while the run had not finished */
  status: 'running' | 'completed' | 'killed' | 'failed' | 'stopped';
  startedAt: number;
  endedAt?: number;
  phases: { title: string; total: number; done: number; running: number }[];
  agents: number;
  agentsDone: number;
  tokens: number;
  toolCalls: number;
  /** why it stopped (redacted) */
  error?: string;
}

export interface LiveSession {
  id: string;
  /** Claude Code background job ("claude agents"): its state and the one-line status Claude shows */
  job?: { /** the chat copy whose question it is, when not the card itself (answered / attached there) */ sessionId?: string; state: string; detail?: string; needs?: string; /** the reply Claude Code suggests */ suggestedReply?: string; /** background work still running inside it */ inFlight?: { tasks: number; queued: number } };
  /** this session continues an older one under a new id (e.g. moved to the background) */
  continuesFrom?: string;
  /** Claude Code permission mode: default | acceptEdits | plan | auto | bypassPermissions | dontAsk */
  permissionMode?: string;
  /** this session is a copy (fork) of another one, made by the dashboard chat — only when its original is not known here;
   *  otherwise the copy is folded into the original's `branches`; or a fork you made on purpose (`forkOwn`: Fork…, /fork) */
  forkOf?: string;
  forkOwn?: true;
  /** dashboard chat branches of this conversation; tokens, cost and status above already include them */
  branches?: SessionBranch[];
  /** the id to continue this conversation from (`claude --resume`) when it is not `id`: the branch with the newest activity */
  resumeId?: string;
  /** model of the main conversation's latest request */
  model?: string;
  fast?: boolean;
  name: string;
  cwd: string;
  branch: string;
  source: Source;
  status: SessionStatus;
  /** when the current status began (registry updatedAt on change) */
  statusSince?: number;
  /** what a waiting session is waiting for (e.g. "dialog open"), from the registry */
  waitingFor?: string;
  /** 'bg' = background session (Claude Code agents view) */
  kind?: string;
  /** Remote Control: https://claude.ai/code/session_… while this session's process is connected (open it on a phone) */
  remoteUrl?: string;
  /** the Claude Code version the open process runs (registry), e.g. 2.1.337 */
  ccVersion?: string;
  /** false = no conversation yet (can't be resumed with --resume) */
  hasConversation?: boolean;
  pid?: number;
  startedAt: number;
  lastEventAt: number;
  /** new tokens: input + output + cache writes. Cache reads (re-used context) are counted apart. */
  tokens: number;
  /** cache-read tokens: the context re-read on every request (cheap, not new work) */
  cacheReadTokens?: number;
  costUsd: number;
  /** context used by the latest main request, % of the window — left out after a compaction until the next request */
  contextPct?: number;
  /** like Claude Code's "Context low" warning: 'low' from 20k before the auto-compact threshold, 'full' from that threshold on */
  contextLevel?: 'low' | 'full';
  /** "Free space" as /context shows it: % of the window that is neither used nor the autocompact buffer (33k) */
  contextLeftPct?: number;
  /** tokens the latest main request used and the window they count against (/context's "86.2k/400k tokens") */
  contextTokens?: number;
  contextWindow?: number;
  /** latest compaction of the main conversation; pending = no model request since, so the context size is not known yet */
  compaction?: { at: number; trigger?: 'auto' | 'manual'; pending?: boolean };
  skills?: string[];
  mcpServers?: string[];
  /** the user's most recent prompt in this session (redacted, ≤200 chars) */
  lastPrompt?: { text: string; ts: number };
  /** files this open session and another open one both edited in the last 30 minutes */
  conflicts?: { file: string; with: string[] }[];
  /** what the waiting permission prompt asks (from the local hook) */
  /** id + until: it can be answered from the dashboard until then (the hook holds it; the terminal prompt shows too) */
  /** questions: Claude asks you to pick (AskUserQuestion); answered by place in the list */
  /** open sessions: the dashboard's hook has reported this process (false → it started before the hook was installed, or without it: its prompts are answered only in its terminal) */
  hooked?: boolean;
  /** Stop session targets this copy (the original is closed, a background copy of it runs) */
  stopId?: string;
  /** that copy's kind (bg / interactive) */
  stopKind?: string;
  permissionAsk?: { /** the chat copy that asks, when it is not the card itself (answer it there) */ sessionId?: string; tool: string; target?: string; id?: string; until?: number; questions?: { question: string; header: string; multiSelect: boolean; options: { label: string; description: string }[] }[] };
  /** the last turn failed (Claude Code's StopFailure: rate_limit, overloaded, …) and nothing ran since */
  failure?: { error: string; details?: string; ts: number };
  /** Claude Code is compacting the conversation right now */
  compacting?: boolean;
  /** what Claude Code's statusline knows about this session (via the statusline helper) */
  statusline?: SessionStatusline;
  /** how long the last turn took (Claude Code's "Worked for …") */
  lastTurn?: { ms: number; ts: number };
  /** Claude Code's recap for when you come back; only while nothing was written after it */
  recap?: { text: string; ts: number };
  /** while it works: tokens Claude wrote this turn (output since your last prompt), the terminal's ↓ count */
  turnOutputTokens?: number;
  /** jobs that run on their own in this open session (CronCreate jobs, /loop) */
  schedules?: ScheduleInfo[];
  /** Workflow runs of this session, newest first (only while the session is in the live view) */
  workflows?: WorkflowRun[];
  agents: LiveAgent[];
}

export interface Kpis {
  agentsRunning: number;
  needsYou: number;
  tokensPerMin: number;
  tokensToday: number;
  costTodayUsd: number;
}

export interface Limits {
  ts: number;
  /** resetsAt in ms */
  fiveHour?: { usedPct: number; resetsAt: number };
  sevenDay?: { usedPct: number; resetsAt: number };
  /** weekly limit of Sonnet only (Claude Code /usage "Current week (Sonnet only)"); shown only, no forecast or warnings */
  sevenDaySonnet?: { usedPct: number; resetsAt: number };
  /** weekly limit of Opus only, when Claude Code reports it */
  sevenDayOpus?: { usedPct: number; resetsAt: number };
  /** other per-model weekly limits ("Current week (<name>)") */
  modelScoped?: { name: string; usedPct: number; resetsAt: number }[];
  stale: boolean;
  forecast?: { fiveHour?: Forecast; sevenDay?: Forecast };
  /** warnings of windows that have not reset (shownAt set once a browser showed one) */
  warnings?: LimitWarning[];
  /** a window Anthropic reset before its scheduled time: when, and the % it had then */
  earlyReset?: Partial<Record<LimitWindow, { at: number; fromPct: number }>>;
}

export type LimitWindow = 'fiveHour' | 'sevenDay';
export interface LimitSample { ts: number; window: LimitWindow; usedPct: number; resetsAt: number }
export interface LimitWarning { key: string; window: LimitWindow; /** reset: good news — the window was reset before its time */ kind: 'p80' | 'p95' | 'early' | 'reset'; usedPct: number; resetsAt: number; runsOutAt?: number; /** when a browser first showed it (then no new notification) */ shownAt?: number }
export type Forecast = { ratePctPerHour: number; runsOutAt: number | null; beforeReset: boolean; /** earliest / latest run-out of the other reasonable paces */ range?: { early: number; late: number } } | { insufficient: true };

/**
 * Something that may need you even though nobody asked: a session or sub-agent that is working but has written nothing
 * to its transcript for `alertStuckMin` minutes ("stuck", the card says "No response"), or a session that has waited for
 * your answer for `alertWaitMin` minutes. The key is stable while the state lasts (it carries `since`), so a client
 * notifies once per key; new activity or a new wait makes a new key.
 */
export type LiveAlertKind = 'stuck' | 'waiting';
export interface LiveAlert {
  key: string;
  kind: LiveAlertKind;
  /** the card it belongs to (a dashboard chat branch's agents belong to their original's card) */
  sessionId: string;
  /** a sub-agent (absent = the session itself) */
  agentId?: string;
  /** last transcript activity (stuck) or when the wait began (waiting) */
  since: number;
  /** one line for a notification, e.g. "Fix login — no response for 12 min while working" */
  text: string;
}

/** Last time an open dashboard tab said it is visible, or that it shows desktop notifications itself (POST /api/presence). */
export interface Presence { visibleAt?: number; notifyAt?: number }

export interface LiveSnapshot {
  sessions: LiveSession[];
  kpis: Kpis;
  limits?: Limits | null;
  serverTime: number;
  /** current stuck / waiting-too-long alerts (enabled kinds only) */
  alerts?: LiveAlert[];
  /** read by helper/notify.mjs: it stays quiet while a dashboard tab notifies or is in view */
  presence?: Presence;
  /** smart tips the user's own data calls for now (urgent first) */
  tips?: Tip[];
}

export type Retention = 1 | 7 | 14 | 30;
export const RETENTIONS: Retention[] = [1, 7, 14, 30];

export interface Settings {
  retentionDays: Retention;
  theme: 'light' | 'dim';
  /** the remembered live view (the Wall was removed; a stored 'wall' reads as 'graph') */
  view: 'graph';
  sessionFilter: 'you' | 'work' | 'quiet' | 'all';
  dailyBudgetUsd: number | null;
  notifyApproval: boolean;
  notifyFinished: boolean;
  notifySound: boolean;
  remindEveryMin: number;
  /** optional local name for the dashboard (e.g. agents.localhost) — accepted by the Host guard */
  customHost: string | null;
  /** billing plan; null = the one detected from the account */
  plan: PlanId | null;
  /** what this user pays per month (null = not set) */
  planPriceUsd: number | null;
  /** the user confirmed the plan (onboarding step or the one-time banner) */
  planConfirmed: boolean;
  /** desktop warnings before a limit runs out */
  notifyLimits: boolean;
  /** show API-equivalent $ on a plan (off: limits and shares instead); with an API key $ is real spend and always shown */
  showCost: boolean;
  /** show background runs (sessions in a temp folder: plugin helper runs, evals, tests) like any other session; off by default */
  showBackground: boolean;
  /** opt-in: ask GitHub once a day whether a newer Agent Monitor release exists (off = no request leaves the machine) */
  checkUpdates: boolean;
  /** smart tips: on · quiet (no pop-ups) · off */
  tips: TipsMode;
  /** alert when a working session / sub-agent writes nothing for this many minutes (0 = off) */
  alertStuckMin: number;
  /** alert when a session has waited for your answer this many minutes (0 = off) */
  alertWaitMin: number;
  /** one evening notification with the day's summary (off by default) */
  notifyDaySummary: boolean;
  /** local time of that notification, "HH:MM" (24 h) */
  daySummaryAt: string;
}

/** Chats screen: folders you make to sort chats (dashboard only; Claude Code knows nothing of them) */
/** `claude --effort`: how hard Claude thinks; none = the session's own default */
export const CHAT_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type ChatEffort = typeof CHAT_EFFORTS[number];

export const CHAT_FOLDER_COLORS = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink', 'gray'] as const;
export type ChatFolderColor = typeof CHAT_FOLDER_COLORS[number];
export interface ChatFolder { id: string; name: string; color: ChatFolderColor }
/** the folders, and which folder each sorted session is in (session id → folder id) */
/** a cloud session started from the dashboard (claude --cloud); its conversation is only at its link */
export interface CloudSession { id: string; url: string; title: string; cwd: string; task: string; createdAt: number; lastMessageAt?: number }

export interface ChatFolders { folders: ChatFolder[]; items: Record<string, string>; /** colors you picked for projects (folders on disk), by cwd */ projects?: Record<string, ChatFolderColor> }

export interface Profile {
  name: string;
  createdAt: number;
}

export type WsMsg = { type: 'snapshot'; data: LiveSnapshot } | { type: 'events'; data: AvEvent[] };

export interface SessionSummary {
  id: string;
  continuesFrom?: string;
  permissionMode?: string;
  name: string;
  cwd: string;
  branch: string;
  source: Source;
  startedAt: number;
  endedAt: number | null;
  lastEventAt: number;
  agents: number;
  tokens: number;
  cacheReadTokens?: number;
  costUsd: number;
  /** start time only from housekeeping lines so far (server-side detail) */
  startedProvisional?: boolean;
  /** model of the latest main request (GET /api/sessions/:id) */
  model?: string;
  /** this session is a copy the dashboard chat made of another one (only when the original is not stored), or a fork you
   *  made on purpose (Fork…, /fork: `forkOwn`, always shown) */
  forkOf?: string;
  forkOwn?: true;
  /** dashboard chat branches folded into this row; tokens, cost, agents and last activity above include them */
  branches?: SessionBranch[];
  /** the id to continue this conversation from when it is not `id` (the branch with the newest activity) */
  resumeId?: string;
  /** cost inside the requested period (listSessions with from) */
  periodCostUsd?: number;
}

/** One conversation (dashboard chat branches folded in) that was active on a day — GET /api/day. */
export interface DaySession {
  id: string;
  name: string;
  /** the folder's last part (or "Background runs") */
  project: string;
  cwd: string;
  /** first and last activity inside the day */
  firstAt: number;
  lastAt: number;
  /** time worked: the sum of active spans inside the day (activity less than 90 s apart is one span) */
  activeMs: number;
  /** $ of the day's requests: API-equivalent on a plan, spend with an API key */
  costUsd: number;
  /** new tokens (input + output + cache writes) */
  tokens: number;
  cacheReadTokens: number;
  /** sub-agents started that day */
  subAgents: number;
  /** file edits that day — only when the dashboard records file changes */
  edits?: number;
  /** files changed that day — only when the dashboard records file changes */
  files?: number;
}

/** A session left with something open at the end of the day (for today: right now). */
export interface DayUnfinished {
  id: string;
  name: string;
  project: string;
  /** input = waiting for your answer, agents = sub-agents still running, working = the session itself is still working */
  reason: 'input' | 'agents' | 'working';
  /** sub-agents still running / unfinished */
  agents: number;
  /** Claude Code still has the session open */
  open: boolean;
}

export interface DaySummary {
  /** local calendar day, YYYY-MM-DD */
  date: string;
  /** local midnight … next local midnight (ms) */
  from: number;
  to: number;
  today: boolean;
  /** the oldest day the kept history covers (the day picker stops there) */
  oldest: string;
  sessions: DaySession[];
  totals: { sessions: number; activeMs: number; costUsd: number; tokens: number; cacheReadTokens: number; subAgents: number; edits?: number; files?: number };
  unfinished: DayUnfinished[];
  /** the local hour with the most work (0–23), null on a quiet day */
  busiestHour: { hour: number; activeMs: number; costUsd: number } | null;
  /** plan limits that day (only on a plan, only when the statusline helper wrote readings) */
  limits?: { fiveHourMaxPct?: number; sevenDayEndPct?: number };
  /** whether file-change data exists (edits / files are present) */
  hasEdits: boolean;
  /** $ is real spend (API key) rather than API-equivalent */
  perToken: boolean;
  /** $ is shown (an API key, or a plan with Settings → Show API-equivalent cost); absent = shown (older servers) */
  showCost?: boolean;
  /** one line for a notification: "Today: 3 sessions · $4.20 · 1 unfinished" ($ left out when costs are hidden) */
  headline: string;
}

/** What a file-changing tool call (Edit, MultiEdit, Write, NotebookEdit) did: `create` / `overwrite` for a Write whose result says so, `write` when unknown. */
export type FileChangeKind = 'edit' | 'multiedit' | 'create' | 'overwrite' | 'write' | 'notebook';
/** `pending`: no tool result yet (running, or waiting for a permission answer) */
export type FileChangeStatus = 'ok' | 'failed' | 'denied' | 'pending';

/** One file-changing tool call of a session (GET /api/sessions/:id/files?path=…). */
export interface FileChange {
  /** the tool_use id */
  callId: string;
  sessionId: string;
  agentId: string;
  /** "main" or the sub-agent's description / type */
  agentLabel: string;
  ts: number;
  path: string;
  tool: string;
  kind: FileChangeKind;
  status: FileChangeStatus;
  /** why it failed or was denied (redacted, short) */
  reason?: string;
  added: number;
  removed: number;
  /** compact unified diff ("@@ -a,b +c,d @@" hunk headers when line numbers are known; "@@ label @@" otherwise), redacted, capped */
  diff: string;
  /** the diff was cut at the size cap (the counts above are still whole) */
  truncated?: boolean;
}

/** One file in a session's "Files changed" list (GET /api/sessions/:id/files). Counts are of succeeded changes. */
export interface FileSummary {
  path: string;
  /** every change call on the file, failed / denied included */
  edits: number;
  /** failed + denied calls */
  failed: number;
  added: number;
  removed: number;
  agents: string[];
  lastTs: number;
}

export interface FileChangesResponse { files: FileSummary[]; total: number }

/** What git shows as changed in a session's folder right now (through the chat helper; never stored). `added` / `removed`
 *  are null for a binary file and missing for a new file git does not track yet (status '?'). */
export interface GitFile { path: string; status: 'M' | 'A' | 'D' | 'R' | 'U' | '?'; from?: string; staged: boolean; added?: number | null; removed?: number | null }
export interface GitChangesResponse { root: string; branch: string | null; files: GitFile[]; diff: string; truncated: boolean }

/** One session as Claude Code's statusline describes it (whitelisted by the helper and the server). */
export interface SessionStatusline {
  ts: number;
  /** low | medium | high | xhigh | max */
  effort?: string;
  thinking?: boolean;
  fast?: boolean;
  lines?: { added: number; removed: number };
  /** time spent waiting on the API this session */
  apiMs?: number;
  contextLeftPct?: number;
  exceeds200k?: boolean;
  /** prompt cache: warm until expiresAt (ms) */
  cache?: { warm: boolean; expiresAt: number | null; hitRatio: number | null };
  worktree?: { name: string; branch: string; originalBranch: string };
  pr?: { number: number; url: string; reviewState?: string };
}

/** Claude Code's /stats, recomputed from its stats-cache.json (GET /api/analysis/stats?period=all|7|30) */
export type StatsPeriod = 'all' | 7 | 30;

export interface CcStatsDay { date: string; messages: number; sessions: number; tools: number }
export interface CcStats {
  period: StatsPeriod;
  asOf: string | null;
  favoriteModel: string | null;
  totalTokens: number;
  sessions: number;
  longestSessionMs: number | null;
  activeDays: number;
  spanDays: number;
  longestStreak: number;
  currentStreak: number;
  mostActiveDay: string | null;
  /** the split is only kept by Claude Code for all time */
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number } | null;
  days: CcStatsDay[];
}


/** GET /api/update: the installed version and, when the user turned the check on, the newest GitHub release */
/** Where the dashboard runs, so its hints name the right commands. From ~/.agents-view/host.json, which the chat helper's
 *  start script writes on the host (`from: 'helper'`), else guessed from the container's kernel (`from: 'guess'`). */
export interface HostInfo {
  /** the computer Claude Code and the helpers run on */
  os: 'mac' | 'linux' | 'wsl' | 'unknown';
  /** Docker Desktop (a VM: reaches the host's 127.0.0.1) or Docker Engine on Linux itself (only the Docker bridge address) */
  docker: 'desktop' | 'native' | 'unknown';
  from: 'helper' | 'guess';
  /** the address the chat helper listens on (127.0.0.1, or the Docker bridge address on Linux) */
  bridgeAddr?: string;
  bridgePort?: number;
  /** an active host firewall that drops Docker → host (Linux) */
  firewall?: 'ufw' | 'firewalld';
  /** the exact rule for this machine that lets the dashboard reach the helper */
  firewallCmd?: string;
  /** whether the dashboard container reached the helper when it was last started */
  reachable?: boolean;
  at?: number;
}

export interface UpdateStatus {
  installed: string;
  enabled: boolean;
  checkedAt: number | null;
  /** the last check failed (offline, rate limit …); `latest` keeps the last good answer */
  error: string | null;
  latest: { version: string; notes: string; url: string; publishedAt: string } | null;
  /** enabled, and `latest` is newer than `installed` */
  available: boolean;
  /** the shell command that updates this install */
  command: string;
  /** the last "Update now" (helper/update.sh writes ~/.agents-view/update.json) */
  lastRun?: { state: 'running' | 'ok' | 'failed'; at: number; message: string; version: string; step: number; total: number } | null;
}

/** GET /api/update/claude-code: the installed Claude Code (from the newest transcript) and its official changelog (update check on) */
export interface ClaudeCodeNews {
  enabled: boolean;
  /** x.y.z from the newest transcript line; null before any session */
  installed: string | null;
  latest: string | null;
  /** releases newer than `installed` (newest first, at most 5); up to date or unknown: the newest one */
  releases: { version: string; notes: string[] }[];
  behind: number;
  /** the fetched part of the changelog ends before the installed version: `behind` is a lower bound */
  more?: boolean;
  checkedAt: number | null;
  error: string | null;
}

/** Usage credits, from Claude Code's own cache of /usage in ~/.claude.json (amounts in currency units). */
export interface Credits {
  /** when Claude Code last fetched /usage */
  fetchedAt: number;
  /** "extra usage": credits that keep you going past the plan limits */
  extraUsage?: { enabled: boolean; disabledReason?: string; userDisabled?: boolean; spendLimitReached?: boolean; monthlyLimit?: number; used?: number; currency?: string };
  balance?: { amount: number; currency: string };
  autoReload?: boolean;
  /** a free credit grant Claude Code may offer */
  grant?: { available: boolean; eligible: boolean; granted: boolean; amount?: number; currency?: string };
}
