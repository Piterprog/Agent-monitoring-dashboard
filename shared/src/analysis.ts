/**
 * The Analysis tab (GET /api/analysis/<chart>). Every figure is a share of usage (cost-weighted at API prices)
 * or a % of a plan limit window — never dollars.
 */

export type ModelFamily = 'opus' | 'sonnet' | 'haiku' | 'fable' | 'other';
export const MODEL_FAMILIES: readonly ModelFamily[] = ['opus', 'sonnet', 'haiku', 'fable', 'other'];

/** A reading of a limit window over time (% used). */
export interface PacePoint { ts: number; usedPct: number }

/** 1. Limit pace — one current window (5-hour or weekly). */
export interface PaceWindow {
  window: 'fiveHour' | 'sevenDay';
  /** window start = resetsAt − window length */
  start: number;
  resetsAt: number;
  usedPct: number;
  /** the readings of this window, only rising (stale lower readings from idle sessions dropped), ending at now */
  points: PacePoint[];
  /** the dashboard's forecast (the same one the header and warnings use); null when too early to tell */
  forecast: { ratePctPerHour: number; runsOutAt: number | null; beforeReset: boolean; range?: { early: number; late: number } } | null;
  /** % the forecast reaches at the reset (capped at 100); null without a forecast */
  atResetPct: number | null;
}

/** 1. Limit pace — a finished weekly window. */
export interface PastWeek {
  start: number;
  resetsAt: number;
  /** the highest reading of the window */
  finalPct: number;
  /** the local day that burned most of the window (from reading deltas); null with one reading */
  peakDay: { day: string; pct: number } | null;
  /** the helper started after the window had begun: the early part is missing */
  partial: boolean;
  points: PacePoint[];
}

export interface LimitPaceReport {
  /** first stored limit reading (history exists only since the statusline helper was installed); null = none */
  since: number | null;
  current: { fiveHour?: PaceWindow; sevenDay?: PaceWindow };
  /** newest first, up to 8 */
  past: PastWeek[];
}

/** A row of a share-of-usage ranking: share is 0…1 of the window's usage; pts = share × the window's % used (null without a reading). */
export interface ShareRow { key: string; label: string; share: number; pts: number | null }

/** 2. What ate my weekly limit. */
export interface WeekSplitReport {
  /** weekly windows that can be picked: the current one first */
  windows: { start: number; resetsAt: number; usedPct: number | null; current: boolean }[];
  /** the window shown (null = no limit reading: the last 7 days instead) */
  window: { start: number; resetsAt: number; current: boolean } | null;
  from: number;
  to: number;
  usedPct: number | null;
  /** the kept history reaches back to the window's start (else the split covers only the kept part) */
  covered: boolean;
  byProject: ShareRow[];
  byModel: ShareRow[];
  bySession: (ShareRow & { startedAt?: number })[];
}

/** 3. Model mix vs burn — one local day. */
export interface ModelDay {
  day: string;
  /** the day's share of the period's usage, by model family (0…1 of the period) */
  byFamily: Record<ModelFamily, number>;
  /** weekly limit % points burned that day (from reading deltas); null when no reading covers the day */
  burnPct: number | null;
}
/** Opus usage by who did it: the main conversation or a sub-agent type; `light` = read-only kinds (searching, fetching) a cheaper model usually handles */
export interface OpusWork { type: string; share: number; runs: number; light: boolean }
export interface ModelMixReport { days: ModelDay[]; total: Record<ModelFamily, number>; burnKnown: boolean; /** % of the week used before limit history began (not placed on any day) */ beforeHistory?: { pct: number; since: number };
  /** Opus usage by agent type, share of the period's usage, largest first */
  opusWork: OpusWork[] }

/** 4. When I work. */
export interface RhythmReport {
  /** active minutes per local day (agent or human activity; gaps over 5 min are idle) */
  days: { day: string; activeMin: number }[];
  /** prompts by weekday (0 = Monday) × local hour */
  prompts: number[][];
  /** [weekday, hour] cells in which a limit reading reached 95% or more */
  hot: [number, number][];
  totalPrompts: number;
}

/** 5. Autonomy — one local week (Monday start). */
export interface AutonomyWeek {
  week: string;
  prompts: number;
  /** median tool calls per prompt (sub-agents' calls count toward the prompt that started them) */
  medianTools: number;
  /** the longest run of tool calls with no human turn in between */
  maxRun: number;
}
export interface AutonomyReport { weeks: AutonomyWeek[] }

/** 6. Delegation profile. */
export interface DelegationRow {
  name: string;
  runs: number;
  activeMs: number;
  /** 0…1 of the period's usage (for skills and MCP servers: the turns that used them, so rows can overlap) */
  share: number;
}
export interface DelegationReport { agents: DelegationRow[]; skills: DelegationRow[]; mcp: DelegationRow[] }

/** 7. Where each session got to. */
export type Outcome = 'pr' | 'commit' | 'edited' | 'explored' | 'abandoned';
export interface OutcomesReport {
  counts: Record<Outcome, number>;
  /** durationMs: active time (pauses over 5 min left out), not how long the session stayed open */
  sessions: { id: string; name: string; /** its folder's name (two sessions can share a name) */ project?: string; outcome: Outcome; commits: number; prs: number; edits: number; durationMs: number }[];
}
/** 8. Where time goes to problems. */
export interface FrictionReport { errorsByTool: { tool: string; errors: number; calls: number }[]; denied: number; interrupted: number }
