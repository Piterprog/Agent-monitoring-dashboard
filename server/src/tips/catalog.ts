import type { LibraryEntry, TipAction, TipLevel, TipTopic } from '@av/shared';

/**
 * The bundled, verified wording of every tip. Commands and facts were checked against the official docs on the
 * `verified` date (code.claude.com/docs, changelog 2.1.335). Never suggest bypassing permissions.
 */
export interface RuleCopy { rule: string; level: TipLevel; topic: TipTopic; title: string; action: TipAction; docUrl: string; verified: string }

const V = '2026-12-03';
const D = 'https://code.claude.com/docs/en/';
const r = (rule: string, level: TipLevel, topic: TipTopic, title: string, action: TipAction, page: string): RuleCopy =>
  ({ rule, level, topic, title, action, docUrl: D + page, verified: V });

export const RULES: Record<string, RuleCopy> = Object.fromEntries([
  // context
  r('ctx-high', 'tip', 'context', 'Compact at this breakpoint',
    { kind: 'command', text: '/compact keep the plan, decisions and open TODOs' }, 'context-window'),
  r('ctx-churn', 'tip', 'context', 'Save progress to a file, then start fresh',
    { kind: 'prompt', text: 'Write the plan, what is done, decisions and next steps to PROGRESS.md. Then I will run /clear and ask you to read PROGRESS.md and continue.' }, 'commands'),
  r('ctx-mcp-weight', 'idea', 'context', 'Turn off MCP servers you never use',
    { kind: 'command', text: '/mcp' }, 'mcp'),
  // models and agents
  r('agents-cheap-search', 'tip', 'agents', 'Search with a cheaper sub-agent',
    { kind: 'prompt', text: 'Create a sub-agent at .claude/agents/searcher.md with model: haiku and read-only tools (Read, Grep, Glob) for finding code and summarising it. From now on, use it for searches instead of Explore on this model.' }, 'sub-agents'),
  r('agents-parallel', 'idea', 'agents', 'Split big investigations across sub-agents',
    { kind: 'prompt', text: 'Use parallel sub-agents to investigate this: give each one a separate area, use Haiku for searching, and summarise back only what matters.' }, 'sub-agents'),
  r('model-limit-pressure', 'urgent', 'models', 'Move routine work to Sonnet',
    { kind: 'command', text: '/model opusplan' }, 'model-config'),
  r('model-mix', 'idea', 'models', 'Pick the model per task',
    { kind: 'command', text: '/model sonnet' }, 'model-config'),
  // workflow
  r('plan-mode', 'tip', 'workflow', 'Plan first with plan mode',
    { kind: 'command', text: 'Shift+Tab until the mode reads "plan"' }, 'permission-modes'),
  r('tool-errors', 'tip', 'workflow', 'Stop the retry loop',
    { kind: 'prompt', text: 'Stop retrying. Explain why this keeps failing and what you will change before the next attempt.' }, 'interactive-mode'),
  // permissions
  r('allow-rule', 'tip', 'permissions', 'Allow a command you always approve',
    { kind: 'command', text: '/permissions' }, 'permissions'),
  // skills, plugins, MCP, hooks
  r('mcp-failing', 'tip', 'plugins', 'Reconnect a failing MCP server',
    { kind: 'command', text: '/mcp' }, 'mcp'),
  r('hook-failing', 'tip', 'workflow', 'Fix a hook that keeps failing',
    { kind: 'command', text: '/hooks' }, 'hooks-guide'),
  r('skills-none', 'idea', 'plugins', 'Browse the official plugins',
    { kind: 'command', text: '/plugin' }, 'plugins/install'),
  r('skills-unused', 'idea', 'skills', 'Remove skills you never use',
    { kind: 'command', text: '/plugin' }, 'skills'),
  r('skill-adopt', 'idea', 'skills', 'Try the plugin you installed',
    { kind: 'command', text: '/plugin' }, 'skills'),
  r('plugin-match', 'tip', 'plugins', 'A plugin that fits your work',
    { kind: 'command', text: '/plugin install <name>@claude-plugins-official' }, 'plugins/anthropic-marketplaces'),
].map(x => [x.rule, x]));

const e = (id: string, topic: TipTopic, title: string, body: string, page: string, action?: TipAction): LibraryEntry =>
  ({ id, topic, title, body, docUrl: page.startsWith('https://') ? page : D + page, verified: V, ...(action ? { action } : {}) });

/** Browse and search: every habit worth knowing, with no trigger. */
export const LIBRARY: LibraryEntry[] = [
  // context
  e('context', 'context', 'See what fills the context', '/context shows a grid of what takes the window (MCP tools, memory files, skills, messages) with suggestions to free it.', 'commands', { kind: 'command', text: '/context' }),
  e('compact', 'context', 'Compact with a focus', '/compact summarises the conversation to free context. Add what to keep, so the summary keeps it. Claude Code also compacts on its own near the limit, often mid-task, so a breakpoint of your choosing is better.', 'context-window', { kind: 'command', text: '/compact keep the plan, decisions and open TODOs' }),
  e('clear', 'context', '/clear vs /compact', '/clear starts an empty context (the old conversation stays in /resume, but files are not undone). Use it between unrelated tasks; use /compact to keep going on the same one.', 'commands', { kind: 'command', text: '/clear' }),
  e('document-clear', 'context', 'Save progress, then clear', 'For long tasks: ask Claude to write the plan and progress to a file, /clear, then ask it to read the file and continue. A clean context with only what matters.', 'commands', RULES['ctx-churn']!.action),
  e('rewind', 'workflow', 'Rewind to a checkpoint', '/rewind (or Esc twice on an empty prompt) restores code, conversation or both to an earlier point. Changes made by Bash commands and sub-agent edits are not restored.', 'checkpointing', { kind: 'command', text: '/rewind' }),
  e('resume', 'workflow', 'Continue where you left off', 'claude --continue reopens the latest conversation; claude --resume picks one by id or name.', 'commands', { kind: 'command', text: 'claude --continue' }),
  // models and agents
  e('model-per-task', 'models', 'The right model for each task', 'Haiku for searching and simple edits, Sonnet for everyday coding, Opus for hard reasoning and planning. /model opusplan plans with Opus and executes with Sonnet.', 'model-config', { kind: 'command', text: '/model opusplan' }),
  e('subagent-model', 'agents', 'Give sub-agents their own model', 'A custom agent in .claude/agents/<name>.md takes model: haiku, sonnet, opus or inherit. Built-in Explore and Plan use the main conversation\'s model, so on Opus they search on Opus.', 'sub-agents', RULES['agents-cheap-search']!.action),
  e('parallel', 'agents', 'Run sub-agents in parallel', 'Ask for separate sub-agents per area ("research A, B and C in parallel"). Each has its own context, so the main one stays small. /tasks lists them with their models.', 'sub-agents', RULES['agents-parallel']!.action),
  e('effort', 'models', 'Thinking and effort', 'ultrathink in a prompt raises that one turn to extra-high effort. /effort sets the level; Option+T (Alt+T) toggles thinking. "think hard" is no longer a keyword.', 'model-config', { kind: 'command', text: '/effort' }),
  // workflow
  e('plan-mode', 'workflow', 'Plan mode', 'Shift+Tab cycles the modes: auto → manual → accept edits → plan. In plan mode Claude reads and proposes a plan before touching files: good for fuzzy or risky changes.', 'permission-modes'),
  e('background', 'workflow', 'Work in the background', 'Ctrl+B sends a running command or agent to the background. claude --bg starts a background session, /bg moves the current one, claude agents shows them all.', 'agent-view', { kind: 'command', text: 'claude agents' }),
  e('loop', 'workflow', 'Repeat on a schedule', '/loop 10m <prompt> runs a prompt on an interval while the session is open (no interval: Claude paces itself). Scheduled tasks show on the Scheduled tasks screen here.', 'scheduled-tasks', { kind: 'open', text: 'Scheduled tasks', route: '#/scheduled' }),
  e('headless', 'workflow', 'Run Claude from scripts', 'claude -p "<prompt>" answers once and exits (--output-format json for scripts). --bare skips hooks, skills, MCP and CLAUDE.md discovery for repeatable runs.', 'headless', { kind: 'command', text: 'claude -p "<prompt>"' }),
  e('usage', 'models', 'What uses your plan limits', '/usage shows the session and weekly limits and what spent them: per skill, sub-agent, plugin and MCP server (d / w switch 24 h and 7 days).', 'costs', { kind: 'command', text: '/usage' }),
  // memory and rules
  e('claude-md', 'workflow', 'CLAUDE.md: rules for every session', '/init writes a starting CLAUDE.md. Say "remember that…" or use /memory to add to it. @path imports are loaded with it every session, so keep them small.', 'memory', { kind: 'command', text: '/init' }),
  e('hooks-vs-md', 'workflow', 'Hooks vs CLAUDE.md', 'CLAUDE.md is context Claude usually follows. A hook always runs (format after edits, block a command). Use a hook for what must happen every time. /hooks shows what is configured.', 'hooks-guide', { kind: 'command', text: '/hooks' }),
  // permissions
  e('allow-rules', 'permissions', 'Allow rules instead of the same approval', '/permissions adds allow, ask and deny rules. Bash(npm test *) allows npm test with any arguments: the space before * matters. "Yes, and don\'t ask again" saves a rule too.', 'permissions', { kind: 'command', text: '/permissions' }),
  // plugins and skills
  e('plugins', 'plugins', 'Plugins from the official marketplace', '/plugin opens the manager to browse and install. The official marketplace (claude-plugins-official) is added on your first interactive start; in a script, add it with claude plugin marketplace add anthropics/claude-plugins-official.', 'plugins/install', { kind: 'command', text: '/plugin' }),
  e('lsp', 'plugins', 'Code intelligence plugins', 'LSP plugins (typescript-lsp, pyright-lsp, gopls-lsp, rust-analyzer-lsp…) give Claude diagnostics after every edit. Install the language server binary first.', 'plugins/code-intelligence', { kind: 'command', text: '/plugin install typescript-lsp@claude-plugins-official' }),
  e('skills', 'skills', 'Skills: reusable know-how', 'A skill is a folder with SKILL.md in ~/.claude/skills/ (yours) or .claude/skills/ (the project). Only its description is always in context; the rest loads when used. Run one with /name or let Claude pick it by its description.', 'skills'),
  e('output-style', 'workflow', 'Output styles', '/output-style switches how Claude answers (for example concise, or explanatory while you learn a codebase).', 'commands', { kind: 'command', text: '/output-style' }),
];
