import type { LibraryEntry, LibraryLevel, TipAction, TipLevel, TipTopic } from '@av/shared';

/**
 * The bundled, verified wording of every tip. Commands and facts were checked against the official docs on the
 * `verified` date (code.claude.com/docs, changelog 2.1.335). Never suggest bypassing permissions.
 */
export interface RuleCopy { rule: string; level: TipLevel; topic: TipTopic; title: string; action: TipAction; docUrl: string; verified: string; /** the Library entry that teaches it */ learn?: string }

const V = '2026-12-03';
const D = 'https://code.claude.com/docs/en/';
const r = (rule: string, level: TipLevel, topic: TipTopic, title: string, action: TipAction, page: string, learn?: string): RuleCopy =>
  ({ rule, level, topic, title, action, docUrl: D + page, verified: V, ...(learn ? { learn } : {}) });

export const RULES: Record<string, RuleCopy> = Object.fromEntries([
  r('cc-update', 'tip', 'workflow', 'A newer Claude Code is out', { kind: 'command', text: 'claude update' }, 'setup'),
  // context
  r('ctx-high', 'tip', 'context', 'Compact at this breakpoint',
    { kind: 'command', text: '/compact keep the plan, decisions and open TODOs' }, 'context-window', 'compact'),
  r('ctx-churn', 'tip', 'context', 'Save progress to a file, then start fresh',
    { kind: 'prompt', text: 'Write the plan, what is done, decisions and next steps to PROGRESS.md. Then I will run /clear and ask you to read PROGRESS.md and continue.' }, 'commands', 'r-progress'),
  r('ctx-mcp-weight', 'idea', 'context', 'Turn off MCP servers you never use',
    { kind: 'command', text: '/mcp' }, 'mcp', 'context'),
  // models and agents
  r('agents-cheap-search', 'tip', 'agents', 'Search with a cheaper sub-agent',
    { kind: 'prompt', text: 'Create a sub-agent at .claude/agents/searcher.md with model: haiku and read-only tools (Read, Grep, Glob) for finding code and summarising it. From now on, use it for searches instead of Explore on this model.' }, 'sub-agents', 'custom-agents'),
  r('agents-parallel', 'idea', 'agents', 'Split big investigations across sub-agents',
    { kind: 'prompt', text: 'Use parallel sub-agents to investigate this: give each one a separate area, use Haiku for searching, and summarise back only what matters.' }, 'sub-agents', 'parallel-agents'),
  r('model-limit-pressure', 'urgent', 'models', 'Move routine work to Sonnet',
    { kind: 'command', text: '/model opusplan' }, 'model-config', 'model-mix'),
  r('model-mix', 'idea', 'models', 'Pick the model per task',
    { kind: 'command', text: '/model sonnet' }, 'model-config', 'model-mix'),
  // workflow
  r('plan-mode', 'tip', 'workflow', 'Plan first with plan mode',
    { kind: 'command', text: '/plan' }, 'permission-modes', 'plan-mode'),
  r('tool-errors', 'tip', 'workflow', 'Stop the retry loop',
    { kind: 'prompt', text: 'Stop retrying. Explain why this keeps failing and what you will change before the next attempt.' }, 'interactive-mode', 'steer'),
  // permissions
  r('allow-rule', 'tip', 'permissions', 'Allow a command you always approve',
    { kind: 'command', text: '/permissions' }, 'permissions', 'permissions'),
  // skills, plugins, MCP, hooks
  r('mcp-failing', 'tip', 'plugins', 'Reconnect a failing MCP server',
    { kind: 'command', text: '/mcp' }, 'mcp', 'mcp'),
  r('hook-failing', 'tip', 'workflow', 'Fix a hook that keeps failing',
    { kind: 'command', text: '/hooks' }, 'hooks-guide', 'hooks'),
  r('skills-none', 'idea', 'plugins', 'Browse the official plugins',
    { kind: 'command', text: '/plugin' }, 'plugins/anthropic-marketplaces', 'plugins'),
  r('skills-unused', 'idea', 'skills', 'Remove skills you never use',
    { kind: 'command', text: '/skills' }, 'skills', 'skills'),
  r('skill-adopt', 'idea', 'skills', 'Try the plugin you installed',
    { kind: 'command', text: '/skills' }, 'skills', 'skills'),
  r('plugin-match', 'tip', 'plugins', 'A plugin that fits your work',
    { kind: 'command', text: '/plugin install <name>@claude-plugins-official' }, 'plugins/anthropic-marketplaces', 'plugins'),
].map(x => [x.rule, x]));

type Extra = { action?: TipAction; example?: string; habit?: string };
const doc = (page: string) => (page.startsWith('https://') ? page : D + page);
/** a guide: what it is (body), how (steps), an example, the habit the dashboard can see */
const g = (id: string, level: LibraryLevel, topic: TipTopic, title: string, body: string, steps: string[], page: string, x: Extra = {}): LibraryEntry =>
  ({ id, kind: 'guide', level, topic, title, body, steps, docUrl: doc(page), verified: V, ...x });
/** a recipe: a ready prompt for a real workflow (Copy / Ask Claude; never sent by itself) */
const rc = (id: string, level: LibraryLevel, topic: TipTopic, title: string, body: string, prompt: string, page: string): LibraryEntry =>
  ({ id, kind: 'recipe', level, topic, title, body, action: { kind: 'prompt', text: prompt }, docUrl: doc(page), verified: V });

export const SKILL_TEMPLATE = `---
name: release-notes
description: Write release notes from the merged pull requests. Use when the user asks for release notes, a changelog or "what shipped".
---

# Release notes

1. List the pull requests merged since the last tag: \`gh pr list --state merged --search "merged:>=<date>"\`.
2. Group them: Features, Fixes, Other. Skip chores and dependency bumps.
3. One line each, in the user's words, with the PR number.
4. Show the draft and wait for an OK before writing CHANGELOG.md.`;

/**
 * The Library: guides on three levels, ready prompts (recipes) and the Write a skill guide. Every command, path and
 * field was checked against code.claude.com/docs on the `verified` date. Habits name what the dashboard can see.
 */
export const LIBRARY: LibraryEntry[] = [
  // ── Basics: keep Claude focused ───────────────────────────────────────────────────────────────
  g('specific', 'basics', 'workflow', 'Write the prompt like a good ticket',
    'Claude does best when it knows the file, the symptom and what "fixed" means. Hand it the evidence instead of describing it.',
    ['Name the file or area: @src/auth/login.ts pulls it into the prompt.', 'Say the symptom exactly: the error, the input, what you expected.', 'Say what done means: "the test passes", "the page shows X".', 'Paste a screenshot (Ctrl+V) or pipe a log: cat error.log | claude -p "why does this fail?"'],
    'best-practices', { example: 'In @src/cart/total.ts the total is off by one cent for 3 × 19.99. Expected 59.97. Fix it and add a test for that case.' }),
  g('context', 'basics', 'context', 'See what fills the context',
    'Everything Claude reads stays in the context window: files, tool output, MCP tool lists, memory files, skills. /context shows it as a grid with suggestions.',
    ['Run /context (or /context all to list the loaded memory files).', 'Look for the biggest blocks: a long session, many MCP tools, big CLAUDE.md files.', 'Turn off MCP servers you do not use with /mcp, keep CLAUDE.md short, /clear between unrelated tasks.'],
    'context-window', { action: { kind: 'command', text: '/context' }, habit: 'context' }),
  g('compact', 'basics', 'context', 'Compact at a breakpoint you choose',
    'Claude Code compacts on its own before the window fills, often in the middle of a task. Compacting yourself, at a clean point and with a focus, keeps what matters.',
    ['Finish a step (tests pass, a commit is made).', 'Run /compact with what to keep: the plan, decisions, open TODOs, the test command.', 'Carry on: the summary replaces the old conversation.'],
    'context-window', { action: { kind: 'command', text: '/compact keep the plan, decisions and open TODOs' }, habit: 'compact-manual' }),
  g('clear', 'basics', 'context', '/clear between unrelated tasks',
    'A new task does not need the old one in context: it only costs limits and distracts. /clear starts empty; the old conversation stays in /resume.',
    ['Finish and commit the current task.', 'Run /clear (or /clear <name> to label the old session in /resume).', 'For a long task you want to continue, save progress to a file first (see the recipe "Save progress, then clear").'],
    'commands', { action: { kind: 'command', text: '/clear' }, habit: 'clear' }),
  g('rewind', 'basics', 'workflow', 'Undo with /rewind',
    'Every prompt makes a checkpoint. /rewind (or Esc twice on an empty prompt) restores the code, the conversation, or both, to that point.',
    ['Press Esc twice on an empty prompt, or run /rewind.', 'Pick the prompt to go back to.', 'Choose: restore code and conversation, only one of them, or summarise from there.', 'Know the limits: changes made by Bash commands and most sub-agent edits are not restored. Commit with git for real safety.'],
    'checkpointing', { action: { kind: 'command', text: '/rewind' } }), // no habit: a rewind leaves no trace to see
  g('claude-md', 'basics', 'workflow', 'CLAUDE.md: only what Claude cannot find',
    'CLAUDE.md is read at the start of every session. Short and specific beats long: it should hold what Claude would not learn from the code.',
    ['Run /init to draft one (or to get suggestions for an existing one).', 'Keep: test and lint commands, misleading spots, decisions not written in the repo, anything you had to correct twice.', 'Drop: architecture tours, style Claude can read from the code, ALL CAPS warnings.', 'Keep each file under ~200 lines; your own rules for every project go in ~/.claude/CLAUDE.md.'],
    'memory', { action: { kind: 'command', text: '/init' }, habit: 'claude-md' }),
  g('modes', 'basics', 'permissions', 'Permission modes in one key',
    'Shift+Tab cycles the modes; the status bar shows the one you are in. Pick the mode for the task instead of approving every step.',
    ['auto: Claude works, a classifier checks each action.', 'manual: Claude asks before edits and commands.', 'accept edits: file edits go through, commands still ask.', 'plan: Claude reads and proposes a plan, nothing is changed until you approve.'],
    'permission-modes', { action: { kind: 'command', text: 'Shift+Tab' }, habit: 'modes' }),
  g('steer', 'basics', 'workflow', 'Steer early',
    'Most wasted turns start in the first minute. Watch the start of a task and correct it while it is cheap.',
    ['Watch what Claude reads and plans first.', 'Press Esc as soon as it drifts, and say what to do instead.', 'Gone wrong? /rewind to before the mistake.', 'After two corrections that did not work: /clear and write one better prompt with what you learned.'],
    'best-practices'),
  g('resume', 'basics', 'workflow', 'Pick up where you left off',
    'Sessions are kept. Come back to one instead of explaining everything again.',
    ['claude --continue reopens the latest session in this folder.', 'claude --resume opens a picker (or takes a name or id); /resume does it from inside.', 'Name sessions with /rename so you find them later; /branch forks one to try another way.'],
    'sessions', { action: { kind: 'command', text: 'claude --continue' }, habit: 'resume' }),

  // ── Daily habits: how good sessions run ───────────────────────────────────────────────────────
  g('verify', 'daily', 'workflow', 'Give Claude a check to run',
    'The biggest quality win: a check that says pass or fail. With one, Claude can see its own mistakes and keep going until the work is really done.',
    ['Name the check in the prompt: "done when npm test passes".', 'Make it stick: /goal <condition> keeps Claude working until the condition holds.', 'Ask for evidence: the test output, a screenshot, the diff.', 'After "done", run /verify, or /code-review for a fresh look.'],
    'best-practices', { example: 'Fix the date parsing in @src/date.ts. Done means: npx vitest run src/date passes and the new test for "2026-02-29" fails before your fix.', habit: 'tests' }),
  g('plan-mode', 'daily', 'workflow', 'Plan first for fuzzy or risky work',
    'In plan mode Claude reads and proposes; nothing changes until you approve. Cheaper than undoing a wrong direction.',
    ['Shift+Tab until the status bar reads plan mode, or /plan <task>.', 'Read the plan; ask for changes until it is right.', 'Approve it (Shift+Tab at the prompt) and let Claude build.', 'For big work: /model opusplan plans with Opus and builds with Sonnet.'],
    'permission-modes', { action: { kind: 'command', text: '/plan' }, habit: 'plan-mode' }),
  g('interview', 'daily', 'workflow', 'Let Claude interview you first',
    'For anything bigger than a fix, the missing requirements are in your head. Let Claude ask, then build from a written spec in a fresh session.',
    ['Ask Claude to interview you until it could write the spec.', 'Answer one question at a time.', 'Have it write SPEC.md; read and correct it.', 'Start a new session: "Build what @SPEC.md describes".'],
    'best-practices', { action: { kind: 'prompt', text: 'Interview me about this until you could write the spec: one question at a time, the hardest first. Then write it to SPEC.md.' }, habit: 'ask-questions' }),
  g('model-mix', 'daily', 'models', 'The right model and effort for each task',
    'Opus for hard reasoning, Sonnet for everyday coding, Haiku for quick searches. Effort sets how long Claude thinks. Both change what a task costs your limits.',
    ['/model switches the model (press s in the picker for this session only).', '/model opusplan: Opus while planning, Sonnet while building.', '/effort low | medium | high | xhigh | max; medium is the default. ultrathink in a prompt goes deeper for that one turn.', '/fast speeds up answers on the models that support it, at a higher price per token.'],
    'model-config', { action: { kind: 'command', text: '/model' }, habit: 'model-mix' }),
  g('review', 'daily', 'workflow', 'Review with fresh eyes',
    'The session that wrote the code is the worst reviewer of it. A fresh context finds what the writer cannot see.',
    ['Run /code-review: it reviews your changes in a fresh sub-agent.', 'Or open a second session and ask it to review @the-file against your spec.', 'Say "skip style" to get bugs and gaps, not taste.'],
    'best-practices', { action: { kind: 'command', text: '/code-review' }, habit: 'review' }),
  g('git', 'daily', 'workflow', 'Let Claude do the git work',
    'Claude writes clear commits and pull requests from what it changed. Small commits make /rewind and review easier.',
    ['Ask for small commits, one logical change each.', 'Have it write the PR description from the diff (with gh installed it opens the PR).', 'Run /security-review before a pull request that touches auth, input or secrets.'],
    'common-workflows', { action: { kind: 'prompt', text: 'Commit this in small commits, one logical change each, with clear messages. Show me the list before pushing.' }, habit: 'git' }),
  g('permissions', 'daily', 'permissions', 'Fewer prompts, safely',
    'Approving the same safe command again and again is friction. Allow it once with a rule; deny what must never run.',
    ['/fewer-permission-prompts proposes an allowlist from what you approve often.', '/permissions adds rules: Bash(npm test *) allows npm test with any arguments (the space before * matters).', '"Yes, and don\'t ask again" saves a rule to .claude/settings.local.json.', 'Deny rules apply in every mode.'],
    'permissions', { action: { kind: 'command', text: '/permissions' } }),
  g('usage', 'daily', 'models', 'See where your limits went',
    '/usage shows the session and weekly limits and what used them: per skill, sub-agent, plugin and MCP server. /cost is the same command.',
    ['Run /usage after a heavy day.', 'Look for one skill, agent or server that takes a big share.', 'Move that work to a cheaper model, or trim it.'],
    'costs', { action: { kind: 'command', text: '/usage' }, habit: 'usage' }),
  g('output-style', 'daily', 'workflow', 'Answers the way you want them',
    'Output styles change how Claude answers: Concise when you know the code, Explanatory or Learning while you get to know a codebase.',
    ['Run /output-style and pick one.', 'Make your own in ~/.claude/output-styles/ (or .claude/output-styles/ for the project).'],
    'output-styles', { action: { kind: 'command', text: '/output-style' } }),

  // ── Power user: sub-agents, skills, hooks, automation ─────────────────────────────────────────
  g('subagents', 'power', 'agents', 'Hand side work to sub-agents',
    'A sub-agent works on its own: its own context, tools and model. Use one for work that can run apart from yours, not just to save context.',
    ['Ask for one: "use a sub-agent to find every caller of X".', 'They run in the background; /tasks lists them, Ctrl+X Ctrl+K stops them all.', 'Give each a clear task and ask for a short report back.'],
    'sub-agents', { habit: 'subagents' }),
  g('parallel-agents', 'power', 'agents', 'Several sub-agents at once',
    'Independent areas can be worked on in parallel: one sub-agent per area, a summary at the end. It finishes sooner than one long thread.',
    ['Split the work into areas that do not depend on each other.', 'Ask for one sub-agent per area, each with a short report.', 'Ask Claude to merge the reports into one answer.'],
    'sub-agents', { action: { kind: 'prompt', text: 'Use parallel sub-agents, one per area: <area A>, <area B>, <area C>. Each reports back the key findings in under 10 lines. Then give me one summary.' }, habit: 'parallel-agents' }),
  g('custom-agents', 'power', 'agents', 'Your own agent on a cheaper model',
    'Built-in Explore uses your main model, so on Opus it searches on Opus. Your own agent can search on Haiku with read-only tools.',
    ['Create .claude/agents/<name>.md (or ~/.claude/agents/ for every project).', 'Frontmatter: name, description (say "use proactively" to have it picked on its own), tools, model.', 'Ask Claude to use it, or mention it with @.'],
    'sub-agents', { example: '---\nname: searcher\ndescription: Finds code and summarises it. Use proactively for searches.\ntools: Read, Grep, Glob\nmodel: haiku\n---\nFind what is asked, read only what you need, and report file:line with a short summary.', habit: 'custom-agents' }),
  g('skills', 'power', 'skills', 'Skills: know-how on demand',
    'A skill is a folder with SKILL.md. Only its description sits in context; the rest loads when it is used, by Claude on its own or by you with /name.',
    ['/skills lists what you have (press t to sort by tokens).', 'Run one with /name, or describe the task and let Claude pick it.', '/skill-doctor shows what each skill costs in context and how often it runs.'],
    'skills', { action: { kind: 'command', text: '/skills' }, habit: 'skills' }),
  g('hooks', 'power', 'workflow', 'Hooks: what must happen every time',
    'CLAUDE.md is guidance Claude weighs; a hook always runs. Use hooks for what can have no exceptions: format after every edit, run the type check before stopping.',
    ['Add a PostToolUse hook with matcher Edit|Write to format the file that changed.', 'Add a Stop hook that runs your check; exit code 2 sends the reason back and Claude keeps working.', '/hooks shows what is configured.'],
    'hooks-guide', { example: '"PostToolUse": [{ "matcher": "Edit|Write", "hooks": [{ "type": "command",\n  "command": "f=$(jq -r \'.tool_input.file_path\') && npx prettier --write --ignore-unknown \\"$f\\"" }] }]', habit: 'hooks' }),
  g('plugins', 'power', 'plugins', 'Plugins from the official marketplace',
    'Plugins bundle skills, agents, hooks and MCP servers. The official marketplace is added on your first start; Extensions → Recommended shows the ones that fit your work.',
    ['/plugin opens the manager to browse and install.', 'Or: /plugin install <name>@claude-plugins-official.', 'Language-server plugins (for example pyright-lsp, gopls-lsp) give Claude diagnostics after every edit; install the server binary too.'],
    'plugins/anthropic-marketplaces', { action: { kind: 'command', text: '/plugin' }, habit: 'plugins' }),
  g('mcp', 'power', 'plugins', 'Connect your tools',
    'Claude works best with the tools you use. A CLI it can call (gh, aws, kubectl) is the simplest; MCP servers add the rest.',
    ['Install and log in to the CLI first; Claude uses it through Bash.', 'Otherwise add a server: claude mcp add --transport http <name> <url>.', '/mcp shows status, reconnects, and turns off servers you do not need.'],
    'mcp', { action: { kind: 'command', text: '/mcp' }, habit: 'mcp' }),
  g('worktrees', 'power', 'workflow', 'Parallel sessions in worktrees',
    'Two sessions in one folder edit the same files. A worktree gives each session its own copy on its own branch.',
    ['claude -w <name> starts a session in .claude/worktrees/<name> on branch worktree-<name>.', 'List gitignored files it needs (.env.example, local config) in .worktreeinclude.', '/batch splits a big change into units, each in its own worktree.'],
    'worktrees', { action: { kind: 'command', text: 'claude -w <name>' }, habit: 'worktrees' }),
  g('background', 'power', 'workflow', 'Work in the background',
    'Long work does not need your terminal. Send it to the background and keep going; the Agents tab here shows it live.',
    ['Ctrl+B sends a running command or agent to the background.', 'claude --bg "<task>" starts a background session; /bg moves the current one.', 'claude agents lists them; claude attach <id> brings one back.'],
    'agent-view', { action: { kind: 'command', text: 'claude --bg "<task>"' }, habit: 'background' }),
  g('schedules', 'power', 'workflow', 'Repeat on a schedule',
    '/loop runs a prompt on an interval while the session is open; "remind me at 3pm to …" makes a one-off. The Scheduled tasks screen here shows each with its next run.',
    ['/loop 10m <prompt> for a fixed interval; /loop <prompt> lets Claude pace itself.', 'Stop a loop by asking Claude to cancel it (Esc stops a self-paced one).', 'Recurring tasks end after 30 days; /schedule makes cloud tasks that run without your computer.'],
    'scheduled-tasks', { action: { kind: 'open', text: 'Scheduled tasks', route: '#/scheduled' }, habit: 'schedules' }),
  g('headless', 'power', 'workflow', 'Run Claude from scripts',
    'claude -p answers once and exits: for scripts, CI and pipes. Set limits so an unattended run cannot run away.',
    ['claude -p "<prompt>" prints the answer; --output-format json adds the cost and more.', 'Pipe input in: git diff | claude -p "review this".', 'Bound it: --max-turns, --max-budget-usd, --allowedTools.'],
    'headless', { action: { kind: 'command', text: 'claude -p "<prompt>" --output-format json' }, habit: 'headless' }),

  // ── Write a skill ─────────────────────────────────────────────────────────────────────────────
  { id: 'write-skill', kind: 'skill', level: 'power', topic: 'skills', title: 'Write your own skill',
    body: 'When you explain the same procedure again and again (how to release, how to review, how this repo does migrations), write it down once as a skill. Claude loads it when the task comes up, or you run it with /name.',
    steps: [
      'Pick a procedure you repeat. One skill, one job.',
      'Create ~/.claude/skills/<name>/SKILL.md (for every project) or .claude/skills/<name>/SKILL.md (this project, shared with the team).',
      'Write the description first: what it does and when to use it, in the words you would say. Put the key use case first; it is what makes Claude pick it.',
      'Write the steps as instructions, with the exact commands. Keep SKILL.md under 500 lines; put long reference in other files next to it (they load only when needed).',
      'Only you should start it (deploy, commit)? Add disable-model-invocation: true.',
      'Check it: ask "What skills are available?", run /name, and try a prompt that should trigger it. /skill-doctor shows its cost and use.',
    ],
    example: SKILL_TEMPLATE, action: { kind: 'prompt', text: 'Turn what we just did into a skill: write .claude/skills/<name>/SKILL.md with a description that says when to use it in the words I would use, and the steps with exact commands. Keep it short and show it to me before saving.' },
    habit: 'own-skill', docUrl: doc('skills'), verified: V },
  { id: 'skill-triggers', kind: 'skill', level: 'power', topic: 'skills', title: 'Make a skill fire when it should',
    body: 'Claude picks a skill by its description. A skill that never runs usually has a vague one; one that runs too often has a broad one.',
    steps: [
      'Start the description with the job and the trigger: "Write release notes. Use when the user asks for release notes or a changelog."',
      'Use the words people actually type, not internal names.',
      'Keep description plus when_to_use short: they are capped at 1,536 characters and sit in every session.',
      'Still silent? Run it with /name to check it works, and claude --debug to see YAML errors.',
      'For real measurements, the skill-creator plugin runs evals: /plugin install skill-creator@claude-plugins-official.',
    ],
    action: { kind: 'command', text: '/plugin install skill-creator@claude-plugins-official' }, docUrl: doc('skills'), verified: V },

  // ── Recipes: ready prompts ────────────────────────────────────────────────────────────────────
  rc('r-explore', 'basics', 'workflow', 'Understand before changing',
    'Ask for the map before the change: Claude reads the code and tells you what a change would touch.',
    'Before changing anything, read the code involved in <feature> and explain how it works now, which files a change would touch, and what could break. Do not edit yet.', 'common-workflows'),
  rc('r-tour', 'basics', 'workflow', 'A tour of a new codebase',
    'New repo: get the lay of the land with file references, in minutes.',
    'I am new to this repo. Give me a tour: entry points, main modules, how data flows, where tests live and how to run them. Point to files.', 'common-workflows'),
  rc('r-progress', 'basics', 'context', 'Save progress, then clear',
    'For long tasks: write the state down, start clean, read it back. Nothing important is lost to a summary.',
    'Write the plan, what is done, decisions and next steps to PROGRESS.md. Then I will run /clear and ask you to read PROGRESS.md and continue.', 'best-practices'),
  rc('r-done-when', 'daily', 'workflow', 'Done means the check passes',
    'Give the finish line and let Claude prove it got there.',
    'Done means: <the check, e.g. npm test> passes. Run it yourself, keep going until it passes, and show me the output at the end.', 'best-practices'),
  rc('r-tdd', 'daily', 'workflow', 'Test first',
    'A test written first proves the bug and proves the fix.',
    'Write a failing test for <behaviour> first and show me it fails. Then make it pass with the smallest change, and run the whole suite.', 'common-workflows'),
  rc('r-debug', 'daily', 'workflow', 'Debug to the root cause',
    'Stop symptom patches: reproduce, find the cause, fix it with a test.',
    'This fails: <symptom>. Reproduce it first, then find the root cause before changing anything. Fix it with a test that fails before the fix and passes after. Do not patch the symptom.', 'common-workflows'),
  rc('r-plan-file', 'daily', 'workflow', 'A plan you can check',
    'A written plan with how to verify each step: easy to review, easy to resume.',
    'Write the plan as numbered steps to PLAN.md: the files each step touches and how to verify it. Wait for my OK before editing anything.', 'common-workflows'),
  rc('r-review', 'daily', 'workflow', 'Review my changes like a senior',
    'Bugs and gaps before style, with places to look.',
    'Review my uncommitted changes like a strict senior reviewer: bugs, edge cases, missing tests, risky assumptions. Skip style. List findings by severity with file:line.', 'best-practices'),
  rc('r-security', 'daily', 'workflow', 'A quick security pass',
    'Before merging code that touches input, auth or secrets.',
    'Check this change for security issues: input validation, injection, auth and access checks, secrets in code or logs. Only real issues, each with file:line and a fix.', 'common-workflows'),
  rc('r-refactor', 'daily', 'workflow', 'Refactor without breaking',
    'Small steps, tests green after each one.',
    'Refactor <x> without changing behaviour. Run the tests first, then change it in small steps and run them after each step. Stop and tell me if a test fails.', 'common-workflows'),
  rc('r-claude-md', 'daily', 'workflow', 'Teach CLAUDE.md what you learned',
    'Turn this session\'s hard-won lessons into rules for the next one.',
    'Add to CLAUDE.md what you had to learn the hard way in this session: commands, gotchas, decisions. Only what is not obvious from the code. Keep it short and show me the diff.', 'memory'),
  rc('r-fan-out', 'power', 'agents', 'Research in parallel',
    'Several independent questions, one sub-agent each, one summary.',
    'Use parallel sub-agents, one per question: <question A>, <question B>, <question C>. Each reports back in under 10 lines with file:line references. Then give me one summary with a recommendation.', 'sub-agents'),
  rc('r-searcher', 'power', 'agents', 'Make a cheap searcher agent',
    'A read-only Haiku agent for searches, so your main model does not do the digging.',
    'Create a sub-agent at .claude/agents/searcher.md with model: haiku and read-only tools (Read, Grep, Glob) for finding code and summarising it. From now on, use it for searches.', 'sub-agents'),
  rc('r-skill', 'power', 'skills', 'Turn this session into a skill',
    'You just walked Claude through a procedure: keep it.',
    'Turn what we just did into a skill: write .claude/skills/<name>/SKILL.md with a description that says when to use it in the words I would use, and the steps with exact commands. Keep it short and show it to me before saving.', 'skills'),
  rc('r-hook', 'power', 'workflow', 'Set up a format-on-edit hook',
    'Let Claude write the hook for your formatter and show you before saving.',
    'Add a PostToolUse hook for Edit|Write that formats the changed file with our formatter. Put it in .claude/settings.json, show me the change, and test it on one file.', 'hooks-guide'),
];
