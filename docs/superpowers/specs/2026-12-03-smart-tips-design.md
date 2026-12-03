# Smart tips — design

Status: draft for approval · 2026-12-03

## Intent

People run Claude Code all day, and most of them never learn the dozen habits that make it faster, cheaper and
calmer: picking a model for each piece of work, handing searches to cheap sub-agents, compacting at a good moment,
plan mode for fuzzy tasks, skills and plugins, allow rules instead of the same approval fifty times. The docs have
all of this, but nobody reads docs in the middle of work.

Agent Monitor already sees what each session does. It can notice **the moment a habit would have helped** and
say so in one line, with the user's own numbers as the reason and a prompt or command ready to copy. That is the
feature: not "tip of the day", but **a coach that only speaks when your own data says it is worth it.**

Success looks like this: a user acts on a tip (copies the prompt, runs the command, installs the plugin) and the
same tip stops firing, because the dashboard sees that the habit has stuck.

## Goals

- Every tip is **triggered by the user's own data** and shows that data as its reason ("3 sub-agents on Opus read
  412 files in this session").
- Every tip has **one concrete action**: a prompt to paste into Claude, a command to run, or a screen to open.
- Every fact and command in a tip is **verified against the official Claude Code docs** at build time and links
  to its doc page.
- Tips appear **where the problem is**: on the session card, in the side panel, and in a Tips screen. A pop-up only
  for the few urgent ones.
- The user is in control: hide one tip, snooze it, mute its kind, or turn tips off entirely.

## Non-goals

- Not a tutorial or onboarding course. The Library holds the catalog for browsing, but nothing walks you through it.
- No AI-generated tips at runtime. The dashboard never calls a model to write advice.
- No tips about the user's code, only about how they use Claude Code.

## Anti-goals (a failure even if it works)

- **Nagging.** A tip the user has seen and ignored must not keep coming back. Hard caps are listed below.
- **Generic or random tips.** If no rule fires, the dashboard shows nothing. An empty Tips list is a good state.
- **Advice that costs the user.** Never suggest `bypassPermissions` / `--dangerously-skip-permissions`, never
  suggest a more expensive model to someone near a limit, and never show $ when cost is hidden (`costVisible`).
- **Interrupting attention.** No tip on a card that is `Approval needed` or `Needs you`, and no pop-up while a
  dialog is open.
- **Outbound requests.** The catalog ships inside the build. The only "network" thing is a plain docs link that the
  user clicks.

## Constraints (from the project's hard rules)

- Localhost only. The engine runs in the existing server process; there is no new service or port.
- Reads only from the existing read-only `~/.claude` mount, the dashboard DB and the helper files. The one new file is
  the local official plugin catalog (four whitelisted fields, see below). No env, headers or tokens.
- User text in a tip (a repeated prompt, a command prefix, the detected steps) comes only from what the DB already
  holds, which is redacted (`redact.ts`) and capped at 200 chars per item. It travels only in the localhost snapshot
  and is never written to the tip tables (they keep keys, rules and times).
- The schema changes by a new migration appended to `MIGRATIONS` (v5).
- English in the product; TDD; both suites green.

## Approaches

**A. Browser-side rules.** The web app evaluates rules over the live snapshot.
Cheap to build, but it sees only the live snapshot (no history, toolkit or prompt repetition). Each open tab would
decide and pop up on its own, and dismissals would live in localStorage per browser. Rejected.

**B. Server-side tip engine (chosen).** A module in the server evaluates rules over live sessions, limits and
forecast, the toolkit scan and cheap DB aggregates. It puts the active tips into the live snapshot, and stores
dismissals and snoozes in the DB.
One decision for every tab, so a pop-up fires once. It can use history ("you typed this prompt 6 times this week")
and can learn that a habit stuck. The cost is a migration and a small API.

**C. Static tip of the day.** A rotating tip from the catalog. Rejected: it is exactly the "random tip" anti-goal.
Its useful part survives as the browsable **Library**.

## Design

### Model

```ts
// shared/src/tips.ts
type TipLevel = 'urgent' | 'tip' | 'idea';          // urgent: may pop up · tip: card + list · idea: list only
type TipTopic = 'context' | 'models' | 'agents' | 'skills' | 'workflow' | 'limits' | 'permissions';
interface TipAction { kind: 'prompt' | 'command' | 'open'; text: string; /** 'open': a dashboard route */ route?: string }
interface Tip {
  key: string;            // rule id + subject + episode, e.g. "ctx-high:<sid>:<compactions>"
  rule: string;           // catalog id, e.g. "ctx-high"
  level: TipLevel; topic: TipTopic;
  sessionId?: string;     // absent = account-wide
  title: string;          // the habit, imperative: "Compact at this breakpoint"
  why: string;            // the evidence, from the user's data: "Context 88% full; the last turn just finished"
  action: TipAction;
  docUrl: string;         // official docs page (opened by the user's click only)
  firedAt: number;
}
// LiveSnapshot gains: tips?: Tip[]
```

The **catalog** (`server/src/tips/catalog.ts`) holds the wording: `title`, a `why` template, the action and
`docUrl` per rule. The **rules** (`server/src/tips/rules.ts`) are pure functions
`(ctx: TipContext, now) => TipHit[]`, tested one by one.

### Engine

- **Live rules** run on every snapshot. They are cheap: they only read `LiveSession` fields.
- **History rules** run at most every 10 minutes, over the last toolkit scan (the existing `swrCache`, never forcing
  a rescan) and a few indexed DB queries. Their hits are cached between runs.
- The engine then applies the user's state and the caps (below) and returns the active tips in the snapshot.
- **Learned habits.** Each rule has an optional `adopted(ctx)` check. When it holds, the rule rests for 30 days.
  Examples: the user ran `/compact` by hand; their sub-agents now run on Haiku or Sonnet; an allow rule removed the
  repeated approval.

### State and caps

Migration v5 adds:
- `tip_state(key TEXT PRIMARY KEY, rule TEXT, state TEXT, until INTEGER, first_at INTEGER, shown_at INTEGER, acted_at INTEGER)`: one tip;
- `tip_rest(rule TEXT, subject TEXT, until INTEGER, reason TEXT, PRIMARY KEY (rule, subject))`: a rule resting for one
  subject (`*` = account-wide) after **acted** (7 days) or **adopted** (30 days), and for `*` with no `until` when
  muted.

These tables are the user's choices, not transcript data, so the retention purge leaves them alone (rows older than
90 days with no `until` in the future are dropped).

| User action | Effect |
|---|---|
| **Got it** | This tip (key) never comes back. |
| **Not now** | Snoozed for 24 h. |
| **Copy** (the action) | Counted as acted. The tip closes, and its rule rests for 7 days. |
| **Don't show tips like this** | Mutes the rule (undo in Settings → Tips). |
| Settings → Tips: off / no pop-ups | Turns everything off, or keeps tips but never pops up. |

Caps, enforced by the server:
- At most **one tip per card**, the highest level.
- At most **one pop-up per 30 minutes** and **3 per day**. A pop-up fires once per key, across all tabs (POST shown,
  like limit warnings).
- A rule fires again for the same subject only on a **new episode**, for example a new compaction or a new day.
- At most **5 new non-urgent tips a day**. The rest wait in the list without a badge.

### Where tips appear (UX)

1. **Session card**: one quiet line under the current-action row, with a 💡 mark and the title only, for example
   `💡 Compact at this breakpoint`. Hovering shows `why`; clicking opens the side panel on the tip. It is hidden
   while the card needs you, and on collapsed or closed cards.
2. **Side panel → Details**: a "Tip" block at the top with the title, why, the action (with Copy) and three links:
   Docs · Not now · Got it.
3. **Tips screen** (`#/tips`, in the rail after Scheduled tasks, key `7`, badge = new tips):
   - **For you now**: the active tips as cards, grouped by session or account-wide, urgent first. Each card has the
     why, the action with Copy, the docs link, and the menu (Not now / Got it / Don't show tips like this).
   - **Library**: every catalog entry by topic, each with what it does, when to use it, a copyable prompt or command
     and its docs link. A search box. This is where "how do I…" questions land.
   - Empty state: "Nothing to fix right now. Tips appear here when your sessions show a habit worth changing."
4. **Pop-up**: urgent only. It is a toast in the corner with the same content as the panel block, closed with Esc.
   It also uses a desktop notification when the tab is hidden and notifications are on, like the limit warnings.
5. The **Command palette** (Ctrl K) also searches the Library.

Visual: it reuses the brand color at low weight (the 💡 line in `--dim`, the title in `--brand-ink`). Motion is the
existing entrance `m-pop`. AA contrast in both themes, keyboard reachable, `aria-live="polite"` for the toast.

### "Ask Claude": your own Claude carries out the tip

The dashboard already chats with sessions through the local bridge. So a tip whose action is a **prompt** gets a
second button next to Copy: **Ask Claude**.

- **On a session tip** (card line, side panel, toast), it opens that session's Chat tab with the prompt **already
  typed into the message box**, the same way the box is pre-filled with Claude Code's suggested reply today. The
  user reads it, edits it if they want, and presses Send. **Nothing is ever sent automatically.**
- **On an account-wide tip** (create a skill, set up a searcher agent, `claude-code-setup`), a small picker asks
  which session to use: open sessions first, newest first, with the session's folder shown. It then does the same:
  Chat tab, prompt in the box.
- A **command** (`/compact`, `/model sonnet`, `/plugin install …`) is not a prompt. It is written for the terminal
  or the TUI, and the dashboard chat runs in its own mode, so it stays **Copy** with "Run this in the session's
  terminal" (the panel's Open in terminal button is next to it). Pre-filling a slash command into the chat is only
  for commands the bridge chat supports; the builder checks which ones (e.g. `/compact`) and lists them.
- Sending counts as **acted** (the rule rests for that subject). The chat's normal rules stay: its permission mode
  and Allow / Deny, never `bypassPermissions`.
- This keeps the non-goal intact: the dashboard itself never calls a model. The user's own session does the work,
  only after the user presses Send.

### Rule catalog (v1)

Every rule shows its evidence in `why`. The thresholds are starting values for the builder to tune with the demo data.

| id | level | trigger (data) | action |
|---|---|---|---|
| **Context** |||
| `ctx-high` | tip; urgent at ≤10% when the turn just finished | main `contextLeftPct ≤ 25`, session open | prompt `/compact keep the plan, decisions and open TODOs` |
| `ctx-churn` | tip | ≥ 2 auto compactions in one session | prompt: "Write the plan, progress and next steps to `PROGRESS.md`" then `/clear`, then "Read PROGRESS.md and continue" |
| `ctx-mcp-weight` | idea | ≥ 3 connected MCP servers with 0 calls in 30 days | command `/mcp` to disable them; `/context` to see what fills the window |
| **Models and agents** |||
| `agents-cheap-search` | tip | a session's search-kind sub-agents (Explore, or any agent doing only Read / Grep / Glob) ran on Opus ≥ 3 times. Explore inherits the parent's model, so on Opus it searches on Opus | create `.claude/agents/searcher.md` with `model: haiku` (template to copy), or ask "use a Haiku sub-agent to search" (the Agent tool takes a `model` alias) |
| `agents-parallel` | idea | the main conversation made ≥ 60 Read / Grep / Glob calls in one turn, with no sub-agents | prompt: "Use parallel sub-agents to investigate A, B and C; use Haiku for searching and summarise back" |
| `model-limit-pressure` | urgent | the 5h or weekly forecast says it runs out before the reset, and Opus is ≥ 50% of recent usage | command `/model sonnet` for routine work, or `/model opusplan` (Opus plans, Sonnet executes); `/usage` shows what spends the limit |
| `model-mix` | idea | 7 days at ≥ 90% Opus with many short sessions | the per-difficulty guide: Haiku search, Sonnet code, Opus hard reasoning |
| **Workflow** |||
| `plan-mode` | tip | in one session ≥ 2 interrupts or denials and ≥ 10 edits | `Shift+Tab` to plan mode before the next big change |
| `repeat-prompt` | tip | a prompt (normalised, redacted) typed ≥ 4 times in 7 days | turn it into a skill: a prompt to ask Claude to create `.claude/skills/<name>/SKILL.md` |
| `tool-errors` | tip | the same tool failed ≥ 3 times in a session | open the session's Activity → Errors; prompt "Stop and explain why <tool> keeps failing before retrying" |
| **Permissions** |||
| `allow-rule` | tip | the same Bash command prefix asked for approval ≥ 5 times in 7 days (hook asks) | `/permissions` → allow `Bash(<prefix> *)` (the space form; the space matters). Never suggests bypass or `dontAsk`. |
| **Skills, plugins, MCP** |||
| `mcp-failing` | urgent if a live session uses it, else tip | an MCP server is failed or needs auth | command `/mcp` (reconnect / authenticate) |
| `hook-failing` | tip | a hook failed ≥ 3 runs in 24 h | command `/hooks` to see which one (it only views; the fix is in the settings file's `hooks` key) |
| `skills-none` | idea | no plugins installed and no skills used in 30 days | command `/plugin` to browse the official marketplace (examples: the skill-creator plugin) |
| `skills-unused` | idea | ≥ 5 installed skills never used in 30 days | remove the unused ones; each skill description costs a little context every session |
| `plugin-match` | tip | the user's work matches a curated plugin they do not have (see "Recommended for your work") | command `/plugin install <name>@claude-plugins-official` (in a session it opens the plugin's panel to pick a scope; in a shell: `claude plugin install …`). The official marketplace is added automatically on the first interactive start. |
| `skill-adopt` | idea | a plugin was installed ≥ 7 days ago and its skills or commands were never used | how to call it: `/name`, or ask Claude by the skill's purpose |
| **Limits** |||

### Recommended for your work (the heart of the feature)

The user's main wish: the dashboard should help people **get better at Claude Code and find the plugins and skills
they actually need**. So plugin and skill advice is matched to the work the user really does, not to a popularity list.

- **The official catalog is already on disk.** Claude Code keeps a local copy of the official marketplace at
  `~/.claude/plugins/marketplaces/claude-plugins-official/.claude-plugin/marketplace.json` (316 plugins on 2026-12-03,
  each with `name`, `description`, `category`, `author`). The server reads only those four fields, read-only, from the
  existing mount; it never reads `source` or `homepage`, and nothing is fetched. A recommendation is shown only when
  its plugin **exists in that local catalog**, and the card uses the catalog's own description. Without the catalog
  (marketplace never added), the tip says: `claude plugin marketplace add anthropics/claude-plugins-official`.
- **Curated map** (`server/src/tips/plugins.ts`, bundled): which plugin fits which **work signals**. The catalog
  says what a plugin is; the map says when it is worth it. Signals come from data the server already has (edited
  file paths, Bash commands, MCP and sub-agent use), never from file contents. v1 map (every plugin checked in the
  local catalog):

  | signal (last 14 days) | plugin |
  |---|---|
  | ≥ 20 `git commit` / `git push` / `gh pr create` runs | `commit-commands` |
  | ≥ 3 PRs opened, or review prompts | `code-review`, `pr-review-toolkit` |
  | ≥ 50 edits to `.ts/.tsx/.js` | `typescript-lsp` |
  | ≥ 50 edits to `.py` / `.go` / `.rs` … | `pyright-lsp` / `gopls-lsp` / `rust-analyzer-lsp` … |
  | ≥ 50 edits to `.tsx/.jsx/.css/.html` | `frontend-design` |
  | Playwright / browser-test commands | `playwright` |
  | security prompts, or edits to auth / crypto code | `security-guidance` |
  | long feature sessions (≥ 30 edits across ≥ 10 files) | `feature-dev` |
  | `repeat-prompt` / `repeat-steps` fired | `skill-creator` |
  | the same correction typed again and again | `claude-md-management`, `hookify` |
  | a new user (< 10 sessions) with no plugins | `claude-code-setup` (it recommends automations for the repo) |

  LSP plugins need the language-server binary installed first; the card says so.
- **Never suggested**: a plugin already installed (`toolkit.plugins`), one muted, or one missing from the local official
  catalog. Only `claude-plugins-official` is used; the community marketplace and mirrors are never recommended
  (security).
- **Where it appears**: the `plugin-match` tip, and a **"Recommended for your work"** block at the top of
  **Extensions** with up to 3 cards. Each card has the name, the why ("you edited 140 .tsx files this week"), what
  it adds, the install command with Copy, and the docs link. Plus a **"Getting more from what you have"** block:
  installed skills and plugins that were never used, with how to call them (`skill-adopt`).
- **Closing the loop**: when the toolkit scan sees the plugin installed and then used, the card disappears and the
  Tips screen shows it once under "Habits picked up" (a quiet positive note, not a celebration).
- The map is verified like the catalog: each entry has `source`, `docUrl` and `verified`; a test refuses an entry
  without them.

### Write your own skills (turn repeated work into one command)

The second half of "get better at Claude Code": the dashboard notices work the user **does by hand again and
again**, and offers to turn it into a skill. It hands over a ready prompt, so Claude writes the skill.

Triggers (all from data already in the DB, evaluated locally):

| id | trigger | what the tip says |
|---|---|---|
| `repeat-prompt` | the same prompt (normalised) typed ≥ 4 times in 7 days | "You asked for this 6 times this week. Make it a skill." |
| `repeat-steps` | the same chain of ≥ 3 Bash commands (e.g. build → test → lint, deploy steps) in ≥ 3 sessions | "This 4-step routine ran in 5 sessions. A skill with a script runs it the same way every time." |
| `long-brief` | long prompts (> 800 chars) that open the same way, ≥ 3 times | "You re-type the same brief. Put it in a skill once." |
| `skill-never-fires` | a skill the user wrote (`.claude/skills` or `~/.claude/skills`) was never invoked in 30 days | "Its description probably doesn't say when to use it. Rewrite it with a clear when-to-use." |

The action is a **prefilled prompt** built from the user's own data, which is shown and copied locally only:
> Create a skill at `.claude/skills/<suggested-name>/SKILL.md` for this routine: <the detected steps>. Keep SKILL.md
> short; put fixed steps in a script; write a description that says when to use it.

If the official skill-creator is available, the tip offers it instead, with its exact verified command.

**"Where does this belong?"** Every such tip carries one line from a small guide, so people learn the difference:
- a **rule** you repeat ("use pnpm", "don't touch generated files") → CLAUDE.md (`/memory`);
- a **procedure** you repeat → a skill;
- something that must **always** happen (format on save, block a command) → a hook.

A correction typed again and again therefore gets a CLAUDE.md tip, not a skill tip.

The official `skill-creator` plugin (in the local catalog) is offered when it is not installed:
`/plugin install skill-creator@claude-plugins-official`. Without it, asking Claude to write the SKILL.md works too.

The Library gets a **"Write a skill"** page (verified 2026-12-03, code.claude.com/docs/en/skills and the platform's
skill-authoring best practices):
- where skills live: `~/.claude/skills/<name>/SKILL.md` (yours), `.claude/skills/<name>/SKILL.md` (the project's).
  Old `.claude/commands/*.md` still work and are now skills;
- the frontmatter that matters: `description` (what it does and **when to use it**, the key use first, since the
  listing is cut at 1,536 chars), `when_to_use`, `argument-hint`, `disable-model-invocation: true` (only `/name`
  runs it), `allowed-tools`, `model`, `context: fork`;
- running it: Claude picks it by its description, or you type `/name args` (`$ARGUMENTS`, `$0`, `$1`);
- progressive disclosure: only the description is always in context. SKILL.md loads on use, and extra files only when
  SKILL.md links them. Scripts run without being loaded (only their output costs tokens);
- best practices: a specific description in the third person with trigger words; SKILL.md under 500 lines; scripts
  for fixed, fragile steps; test it on a few real cases (and on each model you use); one default, not many options;
- a copyable starter SKILL.md.

**Library-only entries** (no trigger, browse and search): `/context` (what fills the window), `/usage` (plan limits
broken down by skill, sub-agent, plugin and MCP; `d` / `w` for 24 h / 7 days), `/tasks` (running sub-agents and their
models), `/rewind` or Esc Esc (checkpoints; Bash-side changes are not restored), `/clear` vs `/compact` (`/clear`
keeps the old conversation in `/resume` but does not undo files), `claude --continue` / `--resume`, background work
(Ctrl+B, `claude --bg`, `/bg`, `claude agents`) and `/loop` (with a link to the Scheduled tasks screen), CLAUDE.md with
`/init`, "remember that…" and `/memory`, and what `@imports` cost, hooks vs CLAUDE.md, `/output-style`, headless
`claude -p` (`--bare` for scripts), thinking and effort (`ultrathink` for one turn, Option+T / Alt+T, `/effort`),
Shift+Tab mode cycle (auto → manual → accept edits → plan).

Verified against code.claude.com/docs on 2026-12-03 (changelog 2.1.335). Dropped as outdated: the `#` memory
shortcut, "think / think hard" keywords, `Bash(cmd:*)` rule syntax, "Explore runs on Haiku", `/cost` as its own
command (now an alias of `/usage`). Not used: `/skill-doctor` (behind a feature flag, so not on every install).

Every command above is checked against the official docs before release. Each catalog entry carries its `docUrl`
and a `verified: '2026-12-03'` date, and a unit test fails when an entry has neither.

### API

- `GET /api/tips/library` returns the catalog for the Library (static).
- `POST /api/tips/:key/{dismiss|snooze|acted|shown}` and `POST /api/tips/rules/:rule/mute|unmute`.
- `settings.tips: 'on' | 'quiet' | 'off'` (quiet = no pop-ups), default `on`.

## Decisions after the builder check

1. **Retention shorter than a rule's window.** A history rule looks back `min(its window, retention)` and scales its
   count threshold by the same ratio (rounded up, never below 2). With 1-day retention, the 7- and 14-day rules run
   on one day of data. No separate counters are kept, since that would store user data beyond the user's own
   retention choice.
2. **Rests are per subject.** The subject is the session for session rules; the plugin, Bash prefix, prompt
   fingerprint or MCP server for the others; `*` for account-wide rules. An acted or adopted rest silences only
   that subject. **Urgent tips ignore rests and the daily cap**, but never ignore "Got it", a mute, or the
   30-minute pop-up spacing.
3. **User text in tips** is allowed as described in Constraints (redacted, from the DB, snapshot only, never stored
   in the tip tables).
4. **Limits keep their own warnings.** The existing limit-warning pipeline is unchanged, and `settings.tips` does
   not touch it. There is no `limit-early` tip. `model-limit-pressure` is the tips side: it says what to change
   (model), and shows on Tips → For you now and in the panel, not as a second pop-up when a limit warning popped in
   the last 30 minutes.
5. **Project skills** are seen by name only, from the `skill_listing` lines Claude Code writes into transcripts
   (`toolkit.skillsAvailable`). That list includes project and plugin skills. "Yours" = a name without a
   `plugin:` prefix that is not a built-in. There is no new mount of project folders: that would break the
   read-only, `~/.claude`-only posture. "Getting more from what you have" and `skill-never-fires` work from those
   names and their use counts.
6. **Scope: two PRs, built in this order.**
   - **PR 1, core:** engine, migration, snapshot, card line, side-panel block, Tips screen (For you now + Library),
     urgent toast, Settings → Tips, **Ask Claude** (pre-filled chat); rules `ctx-high`, `ctx-churn`, `ctx-mcp-weight`, `agents-cheap-search`,
     `agents-parallel`, `model-limit-pressure`, `model-mix`, `plan-mode`, `tool-errors`, `allow-rule`,
     `mcp-failing`, `hook-failing`; Extensions "Recommended for your work" with `plugin-match`, `skills-none`,
     `skills-unused`, `skill-adopt`; demo data.
   - **PR 2, skills:** `repeat-prompt`, `repeat-steps`, `long-brief`, `skill-never-fires`, the "Where does this
     belong?" line, the "Write a skill" Library page, and Ctrl K search over the Library.
   - Signals with no measurable definition are **cut from v1**: "the same correction typed again and again", "review
     prompts" and "security prompts". The map uses measurable signals only: PRs opened (`gh pr create`) for
     review plugins; edits to paths matching `auth|crypto|security|session|token` for `security-guidance`. The
     CLAUDE.md / `hookify` advice stays in the Library and the "Where does this belong?" line.

## Left to the builder

- Exact thresholds, tuned against the demo home and real data.
- How a "search kind" sub-agent and a "breakpoint" (turn just finished) are detected from existing fields.
- Normalising prompts for `repeat-prompt` (lower-case, numbers and paths stripped, prefix of 80 chars).
- Where hook asks are counted for `allow-rule` (in memory with a small persisted counter is fine).
- The final copy of each tip, written in the product's voice: short, imperative, no exclamation marks.
- Demo data in `scripts/demo` so screenshots show a card line, the Tips screen and the Library.

## Library v2 (after the first preview: "the Library is weak")

The first Library was 22 one-line reference cards: what exists, not how to work better, and blind to the user.
v2 teaches, and knows the user.

- **Three levels** for guides: Basics, Daily habits, Power user. Each entry: a one-line summary, then a "How" disclosure
  with steps and an example; an action (Copy / Ask Claude / open a screen) and its docs link.
- **Recipes**: ready prompts for real workflows (interview me first, explore → plan → code → commit, fan out sub-agents,
  review my diff, debug with a failing test, turn this session into a skill…). Copy or Ask Claude (pre-fills, never sends).
- **Write a skill**: its own guide: when a skill pays off, where it lives, a SKILL.md template, what makes a description
  trigger, how to check it fires, skill-creator; plus the user's own skill numbers from the toolkit scan.
- **Habits (the brain)**: each guide may name a habit the dashboard can see in the user's own data (manual compaction,
  plan mode, sub-agents, parallel sub-agents, custom agents, model mix, skills, own skills, plugins, MCP, hooks, scheduled
  tasks, scripted runs, tests as a check, Claude asking questions, git through Claude). The server computes
  `doing` + evidence over the retention window; nothing is guessed for what cannot be seen (no badge).
- **Next for you**: the three not-yet-used habits that pay off most for this user (ranked by level and by the user's own
  signals, with the reason in words). **Progress**: habits in use per level.
- **Tips link to the Library**: a live tip names the entry that teaches it ("Learn how →" opens and expands it).
- Same rules as before: bundled, verified against code.claude.com/docs, no outbound requests, nothing sent by itself.
