import type { HabitState, LibraryEntry, LibraryLevel } from '@av/shared';
import type { Repo } from '../db/repo.js';
import type { ToolkitReport } from '../ingest/toolkit.js';
import { cmdHead } from '../ingest/cmdHead.js';

const DAY = 86_400_000;
type Row = Record<string, any>;

/** agent types Claude Code ships: using them is not "your own agent" */
const BUILTIN_AGENTS = new Set(['explore', 'plan', 'general-purpose', 'statusline-setup', 'claude-code-guide', 'output-style-setup', 'web-fetch', 'fork', 'workflow']);
const TEST_RUN = /\b(vitest|jest|pytest|go test|cargo test|npm (run )?test|pnpm (run )?test|yarn test|bun test|mvn test|gradle test|rspec|phpunit|dotnet test|mix test)\b/;

const n = (x: unknown) => Number(x) || 0;
const plural = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;

/** The user's own skills (no plugin prefix) and how many were never used, from the toolkit scan. */
export function ownSkills(tk: ToolkitReport | null): { own: number; ownUnused: number; used: number } | undefined {
  if (!tk) return undefined;
  const used = new Set(tk.skillsUsed.map(s => s.name));
  const own = tk.skillsOwn ?? []; // only skills you wrote: Claude Code's bundled ones have no plugin prefix either
  return { own: own.length, ownUnused: own.filter(s => !used.has(s)).length, used: used.size };
}

/**
 * Every habit the Library can name, as the user's own data shows it over the retention window. Habits that need the
 * toolkit scan are absent until one exists (never guessed). Read-only, indexed queries; run off the snapshot path.
 */
export function habits(repo: Repo, now: number, retentionDays: number, tk: ToolkitReport | null, bgSessions = 0): Record<string, HabitState> {
  const db = repo.raw, from = now - retentionDays * DAY, span = `in the last ${plural(retentionDays, 'day')}`;
  const none = `Not seen ${span}`;
  const tool = (names: string[]) => n((db.prepare(`SELECT COUNT(*) AS c FROM events WHERE ts >= ? AND kind = 'tool_call' AND tool IN (${names.map(() => '?').join(',')})`).get(from, ...names) as Row).c);
  const kind = (k: string, target?: string) => n((db.prepare(`SELECT COUNT(*) AS c FROM events WHERE ts >= ? AND kind = ?${target ? ' AND target = ?' : ''}`).get(from, k, ...(target ? [target] : [])) as Row).c);
  const bash = (re: RegExp) => (db.prepare("SELECT target FROM events WHERE ts >= ? AND kind = 'tool_call' AND tool = 'Bash' AND target IS NOT NULL").all(from) as Row[]).filter(r => re.test(cmdHead(String(r.target)))).length;
  const h: Record<string, HabitState> = {};
  const set = (id: string, count: number, yes: (c: number) => string) => { h[id] = count > 0 ? { doing: true, evidence: yes(count) } : { doing: false, evidence: none }; };

  set('compact-manual', kind('compact', 'manual'), c => `You compacted by hand ${plural(c, 'time')} ${span}`);
  const planModeSessions = n((db.prepare("SELECT COUNT(*) AS c FROM sessions WHERE last_event_at >= ? AND permission_mode = 'plan'").get(from) as Row).c);
  set('plan-mode', tool(['ExitPlanMode', 'EnterPlanMode']) + planModeSessions, c => `Plan mode came up ${plural(c, 'time')} ${span}`);
  const spawns = kind('agent_spawn');
  set('subagents', spawns, c => `${plural(c, 'sub-agent')} ran ${span}`);
  // parallel: one prompt that started two or more sub-agents
  let best = 0;
  { let cur = 0, sid = '';
    for (const r of db.prepare("SELECT session_id, kind FROM events WHERE ts >= ? AND kind IN ('prompt', 'agent_spawn') AND agent_id = 'main' ORDER BY session_id, ts").all(from) as Row[]) {
      if (r.session_id !== sid || r.kind === 'prompt') { sid = String(r.session_id); cur = 0; }
      if (r.kind === 'agent_spawn') best = Math.max(best, ++cur);
    } }
  h['parallel-agents'] = best >= 2 ? { doing: true, evidence: `Up to ${best} sub-agents from one prompt ${span}` } : { doing: false, evidence: spawns ? 'Your sub-agents ran one at a time' : none };
  const custom = (db.prepare('SELECT DISTINCT type FROM agents WHERE started_at >= ?').all(from) as Row[]).map(r => String(r.type)).filter(t => t && !BUILTIN_AGENTS.has(t.toLowerCase()));
  h['custom-agents'] = custom.length ? { doing: true, evidence: `Your own agents ran: ${custom.slice(0, 3).join(', ')}` } : { doing: false, evidence: spawns ? 'Only the built-in agents ran' : none };
  let all = 0, light = 0;
  for (const r of db.prepare('SELECT model, COUNT(*) AS c FROM usage WHERE ts >= ? GROUP BY model').all(from) as Row[]) { all += n(r.c); if (/haiku|sonnet/i.test(String(r.model))) light += n(r.c); }
  h['model-mix'] = all && light / all >= 0.1 ? { doing: true, evidence: `${Math.round(100 * light / all)}% of your requests ran on Sonnet or Haiku` } : { doing: false, evidence: all ? `${Math.round(100 * (1 - light / all))}% of your requests ran on Opus` : none };
  set('skills', tool(['Skill']) + (tk?.skillsUsed.length ?? 0), c => `Skills ran ${plural(c, 'time')} ${span}`);
  set('schedules', kind('schedule'), c => `${plural(c, 'scheduled task')} set up ${span}`);
  // Agent Monitor's own runs (its chats, demos and tests under ~/.agents-view) are not your scripts
  set('headless', n((db.prepare("SELECT COUNT(*) AS c FROM sessions WHERE last_event_at >= ? AND source = 'sdk' AND cwd NOT LIKE '%/.agents-view/%' AND cwd NOT LIKE '%/.agents-view'").get(from) as Row).c), c => `${plural(c, 'scripted or SDK run')} ${span}`);
  set('tests', bash(TEST_RUN), c => `Claude ran your tests ${plural(c, 'time')} ${span}`);
  set('ask-questions', tool(['AskUserQuestion']), c => `Claude asked you ${plural(c, 'question')} before acting ${span}`);
  // the basics: commands you typed (name only), the files Claude edited, the modes your sessions ran in
  const cmds = (names: string[]) => n((db.prepare(`SELECT COUNT(*) AS c FROM events WHERE ts >= ? AND kind = 'command' AND target IN (${names.map(() => '?').join(',')})`).get(from, ...names) as Row).c);
  const typed = (id: string, names: string[]) => set(id, cmds(names), c => `You ran ${names[0]} ${plural(c, 'time')} ${span}`);
  typed('clear', ['/clear', '/reset', '/new']);
  typed('context', ['/context']);
  // no 'rewind': Esc Esc and /rewind leave no trace in the transcript, so the meter cannot see it either way
  { const r = cmds(['/resume', '/continue']), cont = n((db.prepare('SELECT COUNT(*) AS c FROM sessions WHERE last_event_at >= ? AND continues_from IS NOT NULL').get(from) as Row).c);
    set('resume', r + cont, () => r ? `You ran /resume ${plural(r, 'time')} ${span}` : `${plural(cont, 'session')} continued an earlier one ${span}`); }
  typed('usage', ['/usage', '/cost', '/stats']);
  { // a review: the commands, a review skill (code-review, design-critique …) or a review agent
    const c = cmds(['/review', '/code-review', '/security-review', '/ultrareview']);
    const sk = (db.prepare("SELECT target FROM events WHERE ts >= ? AND kind = 'tool_call' AND tool = 'Skill' AND target IS NOT NULL").all(from) as Row[]).filter(r => /review|critique|audit/i.test(String(r.target))).length;
    const ag = (db.prepare('SELECT type FROM agents WHERE started_at >= ?').all(from) as Row[]).filter(r => /review/i.test(String(r.type))).length;
    set('review', c + sk + ag, k => c ? `You ran /review ${plural(c, 'time')} ${span}` : `${plural(k, 'review')} by a skill or agent ${span}`); }
  const mdEdits = n((db.prepare("SELECT COUNT(*) AS c FROM events WHERE ts >= ? AND kind = 'tool_call' AND tool IN ('Edit', 'MultiEdit', 'Write') AND target LIKE '%CLAUDE.md'").get(from) as Row).c);
  set('claude-md', cmds(['/init', '/memory']) + mdEdits, c => `CLAUDE.md came up ${plural(c, 'time')} ${span}`);
  const modeSessions = n((db.prepare("SELECT COUNT(*) AS c FROM sessions WHERE last_event_at >= ? AND permission_mode IN ('acceptEdits', 'plan', 'auto')").get(from) as Row).c);
  set('modes', modeSessions, c => `${plural(c, 'session')} ran in a mode other than ask ${span}`);
  const bgCmds = cmds(['/bg']);
  set('background', bgSessions + bgCmds, c => bgSessions ? `${plural(bgSessions, 'background session')} ${span}` : `You ran /bg ${plural(c, 'time')} ${span}`);
  set('git', bash(/\bgit\s+commit\b/), c => `Claude made ${plural(c, 'commit')} ${span}`);
  set('worktrees', tool(['EnterWorktree']) + bash(/\bgit\s+worktree\s+add\b/) + n((db.prepare("SELECT COUNT(*) AS c FROM sessions WHERE last_event_at >= ? AND cwd LIKE '%/worktrees/%'").get(from) as Row).c), c => `Worktrees came up ${plural(c, 'time')} ${span}`);
  if (tk) {
    const own = ownSkills(tk)!;
    h['own-skill'] = own.own ? { doing: true, evidence: `You have ${plural(own.own, 'skill')} of your own` } : { doing: false, evidence: 'No skills of your own yet' };
    h['plugins'] = tk.plugins.length ? { doing: true, evidence: `${plural(tk.plugins.length, 'plugin')} installed` } : { doing: false, evidence: 'No plugins installed' };
    const up = tk.mcp.filter(m => m.status === 'connected').length;
    h['mcp'] = up ? { doing: true, evidence: `${plural(up, 'MCP server')} connected` } : { doing: false, evidence: 'No MCP server connected' };
    const hk = tk.hooksOwn ?? 0; // Agent Monitor's own hook is not yours
    h['hooks'] = hk ? { doing: true, evidence: `${plural(hk, 'hook')} of yours configured` } : { doing: false, evidence: 'No hooks of your own' };
  }
  return h;
}

/** What makes a not-yet-used habit worth more for this user now. */
export interface NextSignals { opusShare: number; autoCompactions: number; friction: number; edits: number; explore: number; prompts: number; subagents: number;
  /** prompts per session that had any (rounded) */ promptsPerSession: number;
  /** tool runs you stopped (Esc) */ interrupts: number }

export function nextSignals(repo: Repo, now: number, retentionDays: number): NextSignals {
  const db = repo.raw, from = now - retentionDays * DAY;
  const c = (sql: string) => n((db.prepare(sql).get(from) as Row).c);
  let all = 0, opus = 0;
  for (const r of db.prepare('SELECT model, COUNT(*) AS c FROM usage WHERE ts >= ? GROUP BY model').all(from) as Row[]) { all += n(r.c); if (/opus/i.test(String(r.model))) opus += n(r.c); }
  return {
    opusShare: all ? opus / all : 0,
    autoCompactions: c("SELECT COUNT(*) AS c FROM events WHERE ts >= ? AND kind = 'compact' AND target = 'auto'"),
    friction: c("SELECT COUNT(*) AS c FROM events WHERE ts >= ? AND kind = 'permission_denied'"),
    edits: c("SELECT COUNT(*) AS c FROM events WHERE ts >= ? AND kind = 'tool_call' AND tool IN ('Edit', 'MultiEdit', 'Write')"),
    explore: c("SELECT COUNT(*) AS c FROM agents WHERE started_at >= ? AND type = 'Explore'"),
    prompts: c("SELECT COUNT(*) AS c FROM events WHERE ts >= ? AND kind = 'prompt'"),
    subagents: c("SELECT COUNT(*) AS c FROM events WHERE ts >= ? AND kind = 'agent_spawn'"),
    promptsPerSession: Math.round(n((db.prepare("SELECT AVG(c) AS c FROM (SELECT COUNT(*) AS c FROM events WHERE ts >= ? AND kind = 'prompt' GROUP BY session_id)").get(from) as Row).c)),
    interrupts: c("SELECT COUNT(*) AS c FROM events WHERE ts >= ? AND kind = 'tool_result' AND json_extract(extra, '$.interrupted') = 1"),
  };
}

const LEVEL_WEIGHT: Record<LibraryLevel, number> = { basics: 3, daily: 2, power: 1 };
/** why each habit pays off, when the user's data gives no sharper reason (never one sentence for all) */
const WHY: Record<string, string> = {
  'compact-manual': 'Compacting at a clean point, with a focus, keeps the plan and drops the noise',
  clear: 'A fresh context for each new task: fewer mix-ups, and your limits last longer',
  context: '/context shows what fills the window, so you know what to trim before it fills up',
  rewind: 'Every prompt is a checkpoint: a wrong turn costs one key, not a rewrite',
  resume: 'Yesterday\'s session is one command away, with its whole conversation',
  'claude-md': 'A short CLAUDE.md saves you repeating the same rules every session',
  modes: 'Shift+Tab switches how much Claude asks: fewer prompts for safe edits, plan mode for risky ones',
  'plan-mode': 'For fuzzy or risky work, a plan you approve beats undoing changes',
  usage: '/usage shows where your limits went, so you can adjust before you run out',
  review: 'A second look in a fresh context catches what the author missed',
  tests: 'A check Claude can run itself is the biggest quality win',
  'model-mix': 'Sonnet and Haiku do most everyday work for a fraction of your limits',
  'ask-questions': 'Letting Claude ask before it builds avoids building the wrong thing',
  git: 'A commit per verified step makes every change easy to review and undo',
  subagents: 'A sub-agent explores in its own context and hands back only the answer',
  'parallel-agents': 'Independent jobs in parallel finish sooner and keep your context small',
  'custom-agents': 'Your own agent on a lighter model does the routine searching for less',
  skills: 'Skills load know-how only when the task needs it',
  'own-skill': 'Write a procedure down once; Claude follows it the same way every time',
  plugins: 'Plugins add ready skills, agents and language servers in one install',
  mcp: 'MCP connects Claude to the tools you already use',
  hooks: 'A hook runs every time, without Claude having to remember',
  worktrees: 'Parallel sessions in worktrees never edit the same files',
  schedules: 'Recurring checks run by themselves while you work on something else',
  headless: 'claude -p runs Claude from scripts and CI, no chat needed',
};
const DEFAULT_REASON: Record<LibraryLevel, string> = {
  basics: 'A basic most good sessions rely on, and you have not used it yet',
  daily: 'A habit that makes everyday sessions smoother, new for you',
  power: 'The next step up once the basics are in place',
};

/** The user's own data, per habit: a reason it pays off now (in words) and how much it adds to the rank. */
function boost(habit: string, s: NextSignals): [number, string] | null {
  const pct = Math.round(s.opusShare * 100);
  switch (habit) {
    case 'model-mix': return s.opusShare >= 0.8 ? [5, `${pct}% of your requests ran on Opus. Sonnet and Haiku do most everyday work for a fraction of your limits`] : null;
    case 'compact-manual': return s.autoCompactions >= 2 ? [5, `Claude Code compacted on its own ${s.autoCompactions} times, often mid-task. A breakpoint you pick keeps what matters`] : null;
    case 'plan-mode': return s.friction >= 3 ? [4, `${s.friction} denied actions lately: agreeing on a plan first saves the back-and-forth`] : null;
    case 'tests': return s.edits >= 30 ? [4, `Claude made ${s.edits} edits lately without running tests. A check it can run is the biggest quality win`] : null;
    case 'custom-agents': return s.explore >= 5 ? [4, `${s.explore} Explore searches ran on your main model. Your own searcher on Haiku costs far less`] : null;
    case 'parallel-agents': return s.subagents >= 3 ? [3, 'You already use sub-agents, one at a time. Several at once finish sooner and keep your context small'] : null;
    case 'own-skill': return s.prompts >= 50 ? [3, `${s.prompts} prompts lately: instructions you keep repeating belong in a skill`] : null;
    case 'clear': return s.promptsPerSession >= 12 ? [4, `Your sessions run ${s.promptsPerSession} prompts on average: /clear between tasks keeps each one sharp and cheaper`] : null;
    case 'rewind': return s.interrupts >= 3 ? [4, `You stopped Claude ${s.interrupts} times lately: /rewind takes the code and the conversation back to before the wrong turn`] : null;
    case 'context': return s.autoCompactions >= 1 ? [2, 'Your context filled up lately: /context shows what takes the room'] : null;
    case 'hooks': return s.edits >= 30 ? [2, `${s.edits} edits lately: a hook can format or check every one, every time`] : null;
    default: return null;
  }
}

/** The three not-yet-used habits that pay off most: basics before power, the user's own signals first. */
export function nextForYou(entries: LibraryEntry[], h: Record<string, HabitState>, s: NextSignals): { id: string; reason: string }[] {
  const seen = new Set<string>();
  return entries
    .filter(e => e.habit && h[e.habit] && !h[e.habit]!.doing && (e.kind === 'guide' || e.kind === 'skill'))
    .map((e, i) => { const b = boost(e.habit!, s); return { id: e.id, habit: e.habit!, score: LEVEL_WEIGHT[e.level] + (b?.[0] ?? 0), reason: b?.[1] ?? WHY[e.habit!] ?? DEFAULT_REASON[e.level], i }; })
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .filter(x => (seen.has(x.habit) ? false : (seen.add(x.habit), true)))
    .slice(0, 3)
    .map(({ id, reason }) => ({ id, reason }));
}
