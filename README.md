<div align="center">

<img src="docs/assets/logo-spawn-tree.svg" width="88" alt="Agent Monitor logo" />

# Agent Monitor

**A live dashboard for every Claude Code session on your machine — its agents, who needs you, and how much of your plan is left.**

[Quick start](#quick-start) · [Features](#features) · [Screenshots](#screenshots) · [Privacy](#privacy) · [FAQ](#troubleshooting--faq) · [Contributing](CONTRIBUTING.md)

[![CI](https://github.com/Piterprog/Agent-monitoring-dashboard/actions/workflows/ci.yml/badge.svg)](https://github.com/Piterprog/Agent-monitoring-dashboard/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Piterprog/Agent-monitoring-dashboard?sort=semver)](https://github.com/Piterprog/Agent-monitoring-dashboard/releases)
[![Docker image](https://img.shields.io/badge/ghcr.io-amd64%20%7C%20arm64-2496ED?logo=docker&logoColor=white)](https://github.com/Piterprog/Agent-monitoring-dashboard/pkgs/container/agent-monitoring-dashboard)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)
[![Made for Claude Code](https://img.shields.io/badge/made%20for-Claude%20Code-D77757)](https://docs.claude.com/en/docs/claude-code/overview)

🔒 **Localhost only** &nbsp;·&nbsp; 📖 **`~/.claude` read-only, changed only when you confirm** &nbsp;·&nbsp; 🧹 **Secrets redacted before storage** &nbsp;·&nbsp; 🐳 **One command to run**

<img src="docs/screenshots/agents.png" alt="Agents tab: three working sessions; one waits for four sub-agents (one of those runs its own sub-agent), one runs a Workflow" width="100%" />

</div>

Agent Monitor shows every Claude Code session on your computer, the agents and sub-agents each one starts, what each
of them is doing right now and which session is **waiting for you** — with tokens and plan limits — on a screen you
can leave open on a second monitor. You can also answer a session from the dashboard. Everything runs in Docker on
**http://localhost:7420**; your data is never sent anywhere — the only requests that go online are version checks (on by default, one switch turns them off).

## Features

- 🕸 **Live agents graph** — one card per session: status in Claude Code's own words, permission mode, model, git branch, what it is doing right now, context left; its sub-agents hang off it as tiles.
- 🧭 **Workflow runs** — Claude Code's multi-agent `Workflow` tool, like its own progress view: the run on the session's card (`◇ name · 2/3 Verify · 5/7`), and in its panel every phase with done / total and each agent with its model, tokens, time and current step.
- ⏰ **Scheduled tasks** — every `CronCreate` job and `/loop` in your open sessions, with a countdown to the next run, how often it ran, its session and the model each run uses; **Stop** ends one at its next run.
- 🔔 **Who needs you** — questions and permission prompts stand out, with a bell, browser notifications and optional desktop alerts.
- 💬 **Chats** — every session as a chat list grouped by folder, "Needs you" first; the page is the conversation, a side panel has Details, Activity, Changes, Tasks, Plan, Workflow, Pull requests (every PR the session opened or touched, with its state), Links and Terminal.
- 💬 **Chat with any session** — reply from the dashboard, approve or deny actions with Allow / Deny, continue closed sessions; `/` lists Claude Code's commands and your skills, and `/clear`, `/export` and `/fork` work here too (Fork starts a new session from the conversation so far); bypass-permissions is never offered.
- 🖥️ **Terminal sessions too** — on by default once the helpers are installed (Settings → Connections turns it off): answer a terminal session's permission prompts and Claude's questions from its panel, stop a session (like Ctrl+C), add an allow rule a tip suggests with one click, and ask Claude to commit or open a PR from Changes.
- ➕ **Start a session from the dashboard** — **New session** in Chats (or `N`, Ctrl K → New session, or **+** next to a project on the graph or in the chat list): pick a recent project or browse to a folder, describe the task (or start from a recipe), choose model and permissions, and follow it in its Chat. It runs as a Claude Code background session, so `/resume` and `claude attach` find it too. It remembers your last folder, model and permissions, and keeps an unsent task. Under the folder you see its sessions: open a live one, or continue an older one with your next message.
- 📱 **Remote Control** — continue a session on your phone or at claude.ai/code: **Remote Control…** connects it with Claude Code's own `--remote-control` and shows its link with a QR code (drawn in your browser); a **Remote** checkbox in New session starts one connected, and Claude Code → Settings turns it on for every session.
- ☁️ **Cloud sessions** — New session → **Run on: Cloud** starts `claude --cloud` on the folder's GitHub branch; Chats lists the ones you started, with their link and QR code, a box for follow-ups and the `claude --teleport` command to pull one into your terminal.
- 💡 **Tips** — picked from how you actually use Claude Code: your level, habits it has picked up, what to try next, a searchable Library, and what's new in Claude Code.
- ⏱ **Plan limits like `/usage`** — the 5-hour session and weekly limits straight from Claude Code, a forecast of whether you run out before the reset, warnings at 80 % and 95 %.
- 📊 **Usage** — tokens by day (coloured by model), task, project and session; API-equivalent $ only when you turn it on.
- 🧠 **Analysis** — where the week went, Opus share, your rhythm, how much you delegate, which sessions ended in a commit or PR, and your `/stats`.
- 🗂 **Sessions** — history with filters and search, replay of a session, CSV export, archive from the dashboard.
- 🧩 **Extensions** — MCP servers with status and errors, skills, plugins, hooks, agent types and models.
- ⚙️ **Claude Code's own config** — what `/config`, `/memory`, `/agents`, `/hooks`, `/mcp` and `/plugin` change, on one screen: settings and permission rules per User / Project / Local, CLAUDE.md and rules, your agents, skills, commands and output styles, hooks and the statusline, MCP servers, plugins and marketplaces. Each change is shown before it is written, by the chat helper on your computer, and the old file is kept as a backup.
- 🔎 **Search everything** — `Ctrl K` jumps to any session, agent or line of any conversation.
- 🖥 **Installable app** — its own window with a launcher icon, light and dim themes, kiosk mode, keyboard shortcuts.
- 🔒 **Private by design** — `127.0.0.1` only, a Host / Origin guard, `~/.claude` mounted read-only (Claude Code's files change only when you confirm a change, with a backup), secrets redacted before anything is stored.
- ⬆️ **Updates in one click** — a check for new releases (Agent Monitor and Claude Code), release notes, and **Update now** with live progress (Settings → About shows your version).
- 🔄 **Update Claude Code from here** — **Update Claude Code** runs Claude Code's own `claude update` and shows what it printed; the open sessions still on an older version are listed, and a background one restarts on the new version in the same conversation (`claude respawn`).
- 🐳 **One command** — `sh start.sh` builds and starts it, or `npx @piterprog/agents-view` without git; prebuilt images for amd64 and arm64 on ghcr.io.

## Quick start

```sh
git clone https://github.com/Piterprog/Agent-monitoring-dashboard.git && cd Agent-monitoring-dashboard
sh start.sh    # checks what it needs, builds and starts (the first build takes a few minutes)
```

Then open **http://localhost:7420**. Works on macOS and Linux (Windows: inside WSL, see below).

Or **with npm**, no git and nothing to build (needs Node.js 18+): it puts `start.sh` and the helpers in
`~/.agents-view/app` and runs the released image.

```sh
npx @piterprog/agents-view            # install or start · npx @piterprog/agents-view@latest updates · npx @piterprog/agents-view stop
```

Both ways run the same dashboard in the same container; use one at a time.

> [!NOTE]
> Needs **Claude Code** (run at least once) and **Docker** with Compose v2. The dashboard listens on `127.0.0.1`
> only. The container never writes to your Claude Code files; the chat helper on your computer changes them only when
> you confirm a change, and keeps the old file.

`start.sh` tells you what is missing (Docker not installed or not running, no `~/.claude`, port 7420 taken …), then
builds and starts the container, offers the optional helpers once and starts the chat helper. The first visit asks
for your name and how long to keep history (1 / 7 / 14 / 30 days); both can be changed in ⚙ Settings.
⚙ Settings → **Connections** shows what is connected (chat helper, limits, live permission mode, desktop alerts) and
the one command that turns on each of the rest.

Stop: `docker compose down` · Start again: `sh start.sh` (or `docker compose up -d`) · More: [install options](#install-options), [update](#update), [uninstall](#uninstall).

## Screenshots

| **Session panel** — details, token mix, scheduled tasks, running sub-agents | **Dim theme** — a session waiting for approval |
|---|---|
| ![Session panel](docs/screenshots/panel.png) | ![Agents in the dim theme](docs/screenshots/agents-dim.png) |
| **Usage** — tokens by day, task, project and session | **Analysis** — will you run out before the reset, where the week went |
| ![Usage](docs/screenshots/usage.png) | ![Analysis](docs/screenshots/analysis.png) |
| **Scheduled tasks** — `CronCreate` jobs and `/loop`, each with its next run and Stop | **Extensions** — MCP servers, models, skills and plugins |
| ![Scheduled tasks](docs/screenshots/scheduled.png) | ![Extensions](docs/screenshots/extensions.png) |
| **Sessions** — the day in review, history, replay | **First start** |
| ![Sessions](docs/screenshots/sessions.png) | ![Welcome](docs/screenshots/welcome.jpg) |
| **Chats** — every session as a chat, grouped by folder | **Tips** — your level, habits and what to try next |
| ![Chats](docs/screenshots/chats.png) | ![Tips](docs/screenshots/tips.png) |
| **Workflow** — a multi-agent run: phases, agents, model, tokens, time | **Claude Code** — its own settings and permission rules, per User / Project / Local |
| ![Workflow run in the Chats side panel](docs/screenshots/workflow.png) | ![Claude Code settings](docs/screenshots/claude-code.png) |
| **Hooks** — every hook and the statusline, each change shown and confirmed | **Remote Control** — the session's link and QR code, to continue it on your phone |
| ![Claude Code hooks](docs/screenshots/claude-hooks.png) | ![Remote Control](docs/screenshots/remote.png) |
| **Cloud sessions** — started from New session, followed from Chats: link, follow-ups, teleport | |
| ![A cloud session in Chats](docs/screenshots/cloud.png) | |

<sub>Made-up demo data (`sh scripts/demo/screenshots.sh` re-takes every picture; it never reads your own `~/.claude`).</sub>

## What you see

The views live in a narrow icon rail on the left; the header keeps the live numbers (sessions working, your plan limits, and on a wider screen sub-agents and tokens per
minute) and a bell.

| View | What it shows |
|---|---|
| **Agents** (`1`) | One card per session: title, status and for how long, permission mode (auto, plan, accept edits …), model, git branch, what it is doing right now, skills and MCP servers used, tokens and how much context is left, and a running `Workflow` with its phase. Sub-agents hang off their session — as small tiles, each with its own line from the session, when a session runs several at once. Filters **Needs input / Working / Completed / All**; `/` searches. Several busy sessions sit side by side. |
| **Chats** (`2`) | Every session as a chat list, grouped by folder, "Needs you" first; open one to read and write in it. The page is the conversation; the panel button opens a side panel with the rest: Details, Activity (every step), Changes, Tasks, Plan, Workflow (each run's phases and agents), Pull requests (GitHub PRs and GitLab MRs the session opened, merged or named, with their state — also the ones Claude never mentioned), Links (the other pages) and the Terminal command. |
| **Scheduled tasks** (`3`) | What Claude Code runs on its own (`CronCreate` jobs, `/loop`): a clock counting down to each next run, how often and how many times it ran, its session and model, the prompt it sends, and **Stop** (it ends at its next run). A card on the graph shows ⏱ with the next run; each run shows in the session's chat as "⏱ Scheduled". |
| **Tips** (`4`) | Tips picked from how you actually use Claude Code: your level, habits picked up, next for you, tips for the sessions open now (each names its session), a searchable Library, and what's new in Claude Code (with the version check on). |
| **Usage** (`5`) | Tokens (and, if you want, API-equivalent $) by day (coloured by model), task, project and session; most used tools; one plan line with the session and week limits; token mix. |
| **Analysis** (`6`) | Your plan's limits the way `/usage` shows them, will you run out before the reset, where the week went, Opus share, your rhythm, how much you delegate, which sessions ended in a commit or PR, where time goes to errors and denials — and **Your Claude Code stats**, the same numbers as `/stats`. |
| **Extensions** (`7`) | MCP servers (connected, failed, needs auth), skills, plugins, hooks, agent types, models. |
| **Sessions** (`8`) | Every session in your retention window: filters, search, CSV export, replay of a session, archive from the dashboard. |
| **Claude Code** (`9`) | Claude Code's own config, through the chat helper: **Settings** (model, effort, thinking, output style, language, auto memory, transcript retention, default mode, allow / ask / deny rules, extra folders — for you, a project shared with your team, or only you in it), **Memory** (CLAUDE.md, rules, Claude's auto memory), **Agents & skills** (with a form for what Claude Code reads), **Hooks** (and the statusline), **MCP servers**, **Plugins** (and marketplaces). Extensions and `Ctrl K` link straight to each part. |

Click a card to open the **session panel** (the graph makes room for it beside the panel): the conversation, each
agent's details and activity, files changed, the command to reopen the session in a terminal (`claude --resume …`, or
`claude attach …` for background sessions), **Stop session**, and **Open in Chats** to write to it (chatting happens
in Chats).

Statuses follow Claude Code's own words: **Working** · **Needs you** (a question from a background job) or
**Approval needed** (a permission prompt) · **Completed** (the turn is finished, the session is open, less than 2 h
ago) · **Idle** (open, 2 h or more) · **Closed** (the Claude Code process has exited). A working session with no new
output for a while shows **No output · 12m**; one that is compacting shows **Compacting…** with a running bar.

The **bell** counts what is new since you last opened it — green for finished turns, amber when someone needs you —
and the browser can notify you. Keyboard: `1`–`9` views (in the rail's order), `/` search, `Ctrl K` jump anywhere, `T` theme,
`F` kiosk mode, `Esc` close; the full list is in ⚙ Settings → Keyboard shortcuts (or press `?`).

## Privacy

What is read (all **read-only**: `~/.claude` and `~/.claude.json` are mounted read-only into the container, and the
container never writes to them). Claude Code's own files change only when you confirm a change on the **Claude Code**
screen (or a tip's **Add rule**): the chat helper on your computer writes that one change and keeps the old file in
`~/.agents-view/backups/`; MCP servers and plugins are changed by Claude Code's own `claude mcp` / `claude plugin`.
Env and MCP header values are never shown, and a hook command, permission rule or marketplace URL that looks like it
holds a secret is shown masked:

| Source | Used for |
|---|---|
| `~/.claude/sessions/*.json` | which Claude Code processes are running, and their status |
| `~/.claude/projects/**/*.jsonl` (+ sub-agent transcripts) | events, tool calls, token usage, titles, permission mode |
| `~/.claude/jobs/*/state.json` | background jobs (`claude agents`): state and the question they are waiting on |
| `~/.claude.json` | **only**: plan tier and seat, model price and model-list caches, MCP server names and types |
| `~/.claude/stats-cache.json` | numbers and dates only, for Analysis → Your Claude Code stats |
| `~/.agents-view/` | limits, modes, live hook signals and statusline facts from the helpers; the bridge token |

**Never read or stored:** email, organization or account ids, OAuth / API tokens, environment variables, MCP
headers, file contents, full tool output.

**Stored** in the app's own SQLite database (Docker volume `agents-view-data`) for the retention you chose
(1–30 days; older data is deleted every hour): tool names with their target (file path, command, URL path, search
pattern — shortened), the start of your prompts (200 chars), sub-agent tasks, agent answers (up to 8,000 chars),
token usage and cost. Before anything is stored, secrets are **redacted**: `Authorization` / `Cookie` / API-key
headers, passwords in URLs and command lines, `KEY=` / `TOKEN=` / `SECRET=` / `PASSWORD=` values, known token
formats (`sk-…`, `ghp_…`, `xox…-`, `AKIA…`) and long random strings. URL query strings are dropped.

**On by default, one switch turns it off — the version check.** Settings → About (or the first-start screen) has a
**Check for new versions** switch. While it is on, every 6 hours (at most once an hour while the dashboard is open) the
server makes two GET requests with a generic user agent and nothing about you or your sessions: `api.github.com` for the
latest Agent Monitor release, and the top of Claude Code's official changelog (`raw.githubusercontent.com/anthropics/claude-code`).
The installed Claude Code version is read locally from your newest transcript and never sent. Tips then shows
**What's new in Claude Code** (your version, how many releases behind, the new features) and a tip with `claude update`
when a newer one is out. With the switch off, nothing leaves the computer. When a newer version exists, an **Update** button in the header shows its notes and
the command that updates this install. With the chat bridge running, **Update now** does it for you: the bridge runs
`helper/update.sh`, which needs a folder without local changes (from another branch it switches to `main` by itself),
fast-forwards `main` to the newest release tag (if the project's history was rewritten on GitHub, your old `main` is kept
as a `backup/main-before-history-rewrite-…` branch and `main` starts at the release),
rebuilds with `sh start.sh` and shows its progress and console in the dialog. Settings → About always shows the
installed version.

**Remote Control and cloud sessions go through Anthropic, only when you ask.** The dashboard itself sends nothing:
**Remote Control…** and **Run on: Cloud** run Claude Code's own `--remote-control` / `--cloud` on your computer, and from
then on that session's conversation passes through (or runs on) Anthropic's servers, as it would from the terminal. The
QR code is drawn in your browser. The dashboard keeps only a cloud session's id, title, folder and task (redacted).

**Local only:** the port is published on `127.0.0.1` only. The server also rejects requests whose `Host` or
`Origin` is not local (protection against DNS rebinding and cross-site requests). Settings → **Open it by name**
can add a local-only name such as `agents.localhost`; public domain names are refused.

## Optional helpers

### Plan limits and live permission mode

Claude Code gives its 5-hour and weekly limits only to its **statusline**, and writes the permission mode to the
transcript only once per turn. Two small scripts make both visible in the dashboard:

- a **statusline helper** saves the limits to `~/.agents-view/limits.json` and then runs your own statusline, if you
  had one, with the same input (with no statusline of your own it prints `⚡ 5h 42% · wk 12%`);
- a **hook** saves each session's permission mode to `~/.agents-view/modes/<session>.json` (`PreToolUse`,
  `UserPromptSubmit`, `SessionStart`) and a few live signals to `~/.agents-view/hooks/<session>.json`: what a
  permission prompt asks for (`PermissionRequest`), a failed turn (`StopFailure`), compaction start / end
  (`PreCompact`, `PostCompact`) and how a session ended (`SessionEnd`). It keeps only those fields (never tool output
  or messages), writes files only you can read and always succeeds. It prints nothing and never blocks, with one
  exception: while **Settings → Connections → Answer terminal prompts and questions here** is on, a short
  one-line prompt of a terminal session (a command, a URL, a file to read) waits up to about 10 minutes for Allow /
  Deny from the dashboard while the terminal asks as usual; whichever answers first counts. On by default (the chat
  helper turns it on when it starts, unless you turned it off there). It also lets you stop a scheduled task from the
  dashboard: the task's next run deletes it instead of running it.
  After updating, `start.sh` refreshes the hook script (restart the chat helper too) so the newest hook is used.
- the statusline helper also saves a few per-session facts Claude Code gives the statusline (effort, context left,
  worktree, PR) to `~/.agents-view/status/<session>.json`.

```sh
sh helper/install.sh               # shows the exact change to ~/.claude/settings.json and asks first
sh helper/install.sh --uninstall   # removes both; your settings.json is restored
```

**Check it works:** do anything in Claude Code, then ⚙ Settings → Connections → *2 · Limits, live permission
mode and prompts* shows *last report …* for both parts, and the header shows `5h · wk`.

The installer keeps your own hooks and statusline, backs up `settings.json` first
(`settings.json.agents-view-backup-<time>`), keeps a symlinked `settings.json` a symlink, and honours
`CLAUDE_CONFIG_DIR`. If nothing else changed in `settings.json` meanwhile, `--uninstall` puts back the exact original
file (byte for byte); otherwise it removes only the Agent Monitor entries. `start.sh` offers the install once; if you
answer no, it does not ask again. When an older install misses something newer (a hook event, the permission-prompt
timeout), `start.sh` shows the change and asks again; `sh helper/install.sh --check` tells you without changing anything.

### Chat helper (the bridge)

**The dashboard and Claude Code share one set of sessions.** What you start or continue here is Claude Code's own
background session (`claude --bg`), so `claude agents`, `/resume` and `claude attach <name>` show it by its name, and
what you do in the terminal shows here. **Chat with this session** continues it with your own `claude` CLI
(`claude --resume <session> --bg`); an idle background session is paused for a moment and continued under the same id.
The reply shows in the panel's Chat as Claude writes it. If the session is open in a terminal, Claude Code continues it in
a copy, shown with a "⑂ fork" badge, so the terminal is not disturbed; or pick **Write into this session** over the box:
the dashboard closes that idle terminal (like Ctrl+C) and continues the same session, which `claude --resume` opens again.
**Fork** (`/fork` in the chat, or ⋯ → Fork… in Chats) starts a new background session from the conversation so far,
with its own card; the original is left alone. Questions and Allow / Deny reach the dashboard
with **Settings → Connections → Answer terminal prompts and questions here** on; otherwise answer them with `claude attach`.
A message with pictures still goes as a dashboard chat (`claude -p`), which Claude Code's lists do not show.

**New session** (in Chats, or key `N` anywhere) starts a new background session the same way (`claude --bg`) in a folder you pick: one
of your recent project folders, a path you type, or **Browse**: walk the folders of your home (git repositories and
folders with past sessions are marked), listed by the bridge. The bridge starts it only in an existing folder inside your home
folder, never in `~/.claude` or `~/.agents-view`, and only where Claude Code itself was trusted once (a background session
cannot ask): the dialog shows the `cd <folder> && claude` to run once, or **Start here only** (a dashboard chat Claude Code
does not list). The side panel opens on its Chat.

The container cannot start programs on your computer, so a tiny **chat helper** (`helper/bridge.mjs`) does it:

```sh
sh helper/bridge.sh          # start or restart (refuses while a chat is running; --force to cut it off)
sh helper/bridge.sh stop
```

- It listens on `127.0.0.1:7421` only and needs the secret in `~/.agents-view/bridge.token` (created on first start,
  readable only by you). The dashboard server reads that token and talks to the bridge for the browser; a browser
  can never call the bridge itself (any request with an `Origin` header is refused).
- Permission modes: **Ask me** (every action that needs approval shows up as Allow / Deny in the panel),
  **Allow edits**, **Auto mode**, **Plan only**. The session's own mode is used by default. Bypass-permissions mode is
  never offered.
- A closed tab never stops a reply: the run goes on and the dashboard follows it. Only an Allow / Deny question
  left unanswered for 4 hours stops the run (the chat then says so).
- Log: `~/.agents-view/bridge.log`. The helper does not survive a reboot; `sh start.sh` (or `sh helper/bridge.sh`)
  starts it again.
- It also reads and writes Claude Code's own config for the **Claude Code** screen — only its settings, memory,
  agent / skill / command / output-style files, hooks and statusline, always after you confirm and never through a
  link out of those folders; Agent Monitor's own hook and statusline are left to `helper/install.sh`.
- **Check it works:** ⚙ Settings → Connections → *1 · Chat helper* says *Running*; or
  `curl -H "Authorization: Bearer $(cat ~/.agents-view/bridge.token)" localhost:7421/health`.

## What the numbers mean

- **Tokens** (cards, panel, Sessions, Usage, Tokens / min) = **input + output + cache writes**. Cache reads — the
  context re-read on every turn, usually 97–99 % of the raw volume — are counted apart and shown in tooltips and in
  Usage → Token mix.
- **$** is computed from Anthropic's per-token prices for each model.
  - On a **subscription** (Pro, Max, Ultra, Team, Enterprise) it is the **API-equivalent** value of what you used,
    not a bill. What actually limits you are the 5-hour and weekly limits.
  - With an **API key** it is your real spend.
  - On a plan, $ is hidden by default (⚙ Settings → Plan → *Show API-equivalent cost*).
  - Your plan is detected from Claude Code's account info; you can change it in Settings.
- **Limits** come **only from Claude Code**, through the statusline helper — the same numbers as `/usage`. They are
  never estimated from tokens. Without the helper the dashboard shows an **Enable** button instead. With an API key
  there are no plan limits.
- Warnings at 80 % and 95 %, and "runs out before the reset" from 50 %, use a trend over the last 30 minutes of the
  current window. Nothing is predicted from old readings.
- **Shares of usage** (rankings, the day chart, Analysis) are weighted by cost, shown as % on a plan.

## Troubleshooting / FAQ

**No limits are shown.** Install the helper (`sh helper/install.sh`) and do anything in Claude Code — limits arrive
with the next statusline update. With an API key there are no plan limits. If the readings are old, the header marks
them as not updated for a while.

**Numbers differ from `/cost` by about 5–15 %.** `/cost` also counts Claude Code's background calls (titles,
summaries …), which are not in the transcripts. It is also carried over to forks and resumed sessions, so it is not
comparable per session. On a subscription, neither number is a bill.

**A session is missing.**
- The dashboard reads `~/.claude` (or `CLAUDE_CONFIG_DIR`, if it was set when you ran `start.sh`).
- Claude Desktop chats and claude.ai conversations live on Anthropic's servers and are not here. Code sessions
  started from Claude Desktop are.
- Sessions hides sessions shorter than 1 minute by default; untick *Hide sessions under 1 min* to see them.
- Sessions older than your retention are deleted; archived sessions come back only when they get new activity.

**"Reconnecting…" in the header.** The page lost its live connection to the server — usually the container is
restarting or stopped. Check `docker compose ps` and `docker compose logs --tail=50 agents-view`.

**Chat says the chat helper is not running.** Run `sh helper/bridge.sh` and read its message (missing `node` or
`claude`, port 7421 taken — it names the program holding it). Look in `~/.agents-view/bridge.log`. After a restart of
the computer it has to be started again. The chat itself names the fix for the usual failures (not signed in, an
old Claude Code, a folder Claude Code was never trusted in).

**Chat says the helper is from another version.** You updated the dashboard but not the running helper:
`sh helper/bridge.sh` restarts it (it waits until no chat is running).

**Limits were reset early.** Anthropic sometimes resets a limit before its time. The dashboard notices the drop,
shows *"… was reset early — now N% used"* in Analysis → Plan & limits and notifies you once. A limit cannot be
reset from the dashboard (or from Claude Code); usage credits, when your plan or organization has them, are shown on
the same card.

**Plan, prices or MCP names look outdated.** `~/.claude.json` is mounted as a single file and Claude Code replaces
it on save; run `docker compose restart`.

**Port 7420 is taken.** `start.sh` tells you. Find the program with `lsof -nP -iTCP:7420 -sTCP:LISTEN` (Linux:
`ss -ltnp 'sport = :7420'`), or use another port: `sh start.sh --port 7430`.

**Uninstall the helpers.** `sh helper/install.sh --uninstall`, `sh helper/bridge.sh stop` and `sh helper/notify.sh stop`.
Everything else: [Uninstall](#uninstall).

**Wipe all dashboard data.** `docker compose down -v` deletes the container and its volume `agents-view-data`
(history, settings, your name). Your Claude Code files are not touched. Smaller steps: lower the retention in
Settings, or archive single sessions in Sessions (they are only hidden in the dashboard; the transcripts stay).

**Remove everything.** See [Uninstall](#uninstall).

## Requirements

- **Claude Code**, run at least once (so `~/.claude` and `~/.claude.json` exist).
- **Docker** Engine with the Compose v2 plugin (`docker compose …`). See [Linux](#linux) and
  [Windows (WSL)](#windows-wsl) for the details.
- Optional, on your computer (not in Docker):
  - **python3** — for the limits / permission-mode helpers (`install.sh`); Debian/Ubuntu: `sudo apt install python3`.
  - **Node.js 18+** and the `claude` CLI in your `PATH` — for chatting with sessions from the dashboard.

macOS (tested on Docker Desktop; OrbStack and Colima are not tested) and Linux (any distribution with Docker). See
[Linux](#linux) for user ids, SELinux and the firewall.

## Install options

```sh
sh start.sh --help              # all options
sh start.sh --port 7430         # another port if 7420 is taken (remembered in .env for later runs)
sh start.sh --no-helpers        # do not offer the Claude Code helpers (you can run sh helper/install.sh later)
sh start.sh --no-bridge         # dashboard only, no chat from the dashboard
sh start.sh --notify            # also turn on native desktop notifications
```

| You want | Do this |
|---|---|
| **Just look** at your sessions, nothing installed into Claude Code | `sh start.sh --no-helpers --no-bridge` |
| **Everything**: live limits and permission modes, chat, desktop alerts | `sh start.sh --notify` and answer *yes* to the helpers |
| Only the **Docker** part, by hand | `mkdir -p ~/.agents-view && docker compose up -d --build` (port: `AV_PORT=7430 docker compose up -d`) |
| A **prebuilt image** instead of building | in `docker-compose.yml` replace the two lines `build: .` and `image: agents-view:local` with `image: ghcr.io/piterprog/agent-monitoring-dashboard:latest` (newest release) or `:edge` (newest `main`), then `docker compose up -d` |
| **Installed with npm** | the same options: `npx @piterprog/agents-view --port 7430 --no-bridge` … |
| **Develop** on it | see [Development](#development-without-docker) |

The helpers can be added or removed at any time: `sh helper/install.sh` / `sh helper/install.sh --uninstall`.

## Update

The easiest: press **Update** in the header (with the version check on and the chat helper running) — it does all
of the below and shows its progress. By hand:

```sh
git pull && sh start.sh         # rebuilds, refreshes the helper copies and restarts the chat helper; history is kept
npx @piterprog/agents-view@latest          # installed with npm: the newest release, the same way
```

## Uninstall

Everything Agent Monitor added can be taken back; your Claude Code sessions and transcripts are never touched.

```sh
sh helper/install.sh --uninstall   # puts your ~/.claude/settings.json back (byte for byte if nothing else changed)
sh helper/bridge.sh stop --force   # the chat bridge
sh helper/notify.sh stop           # desktop notifications, if you started them
docker compose down -v             # the container and its data volume (history, settings, your name)
docker image rm agents-view:local
rm -rf ~/.agents-view              # helper copies, limits / modes files, bridge token, logs
cd .. && rm -rf Agent-monitoring-dashboard   # this folder
```

Installed with npm: the same, from its folder — `sh ~/.agents-view/app/helper/install.sh --uninstall`,
`npx @piterprog/agents-view stop`, `docker volume rm agents-view-data`,
`docker image rm ghcr.io/piterprog/agent-monitoring-dashboard:<version>`, then `rm -rf ~/.agents-view`.

`install.sh` also left a backup next to your settings (`~/.claude/settings.json.agents-view-backup-<time>`); delete it
when you no longer need it.

## Linux

The dashboard works the same. Differences:

- `start.sh` uses only POSIX `sh`, `curl` (or `nc`) for the port check, and Docker Compose v2.
- Run Docker without `sudo` (`sudo usermod -aG docker $USER`, then log in again). With `sudo`, `~` would be root's
  home and the dashboard would see no sessions; `start.sh` refuses that.
- The container runs as user id **1000**. If your user id is different (`id -u`) and your `~/.claude` files are not
  readable by others, the dashboard sees nothing and the chat cannot read the bridge token. Add
  `user: "<your uid>:<your gid>"` to the service in `docker-compose.yml`. Its database volume belongs to user 1000, so
  hand it over once: `docker run --rm -v agents-view-data:/data alpine chown -R <your uid>:<your gid> /data`.
- SELinux (Fedora, RHEL): the container cannot read the bind mounts until they are labelled: in each
  `bind: { … }` of `docker-compose.yml` add `selinux: z` (for example `bind: { create_host_path: false, selinux: z }`).
- **Installed with npm** (`npx @piterprog/agents-view`): every start and update writes `~/.agents-view/app/docker-compose.yml`
  anew, so put the `user:` / `selinux: z` changes above in `~/.agents-view/app/docker-compose.override.yml` instead —
  Compose merges it by itself and the npm install never touches it (nor `.env`, the remembered port). For example:
  `services: { agents-view: { user: "1001:1001" } }`. The npm path needs Node.js 18 or newer: Ubuntu 22.04's own
  `nodejs` package is too old — use NodeSource or nvm. Everything below (chat helper, firewall) works the same; the
  helpers run from `~/.agents-view/app/helper/`.
- **Chat:** on Linux the container cannot reach the host's `127.0.0.1`, so `sh helper/bridge.sh` listens on the
  Docker bridge address (`docker0`, usually `172.17.0.1`) by itself and says so. It is still reachable only from this
  computer and its containers and still needs the token; the helper refuses `0.0.0.0`. Another address:
  `AV_BRIDGE_HOST=<ip> sh helper/bridge.sh`. It finds that address with `ip` (iproute2); without `ip` or a `docker0`
  interface it stays on `127.0.0.1`, which the container cannot reach: set `AV_BRIDGE_HOST` then.
- **Firewall (ufw on Ubuntu, firewalld on Fedora):** it drops connections from Docker to the host by default, so the
  chat says *"The chat helper does not answer"*. The dashboard's container sits on its own Compose network (usually
  `172.18.0.0/16`), not on `docker0`. `sh helper/bridge.sh` checks this from inside the container and prints the exact
  rule for your machine, for example:
  `sudo ufw allow from 172.18.0.0/16 to 172.17.0.1 port 7421 proto tcp`
  (or for any Docker network: `sudo ufw allow from 172.16.0.0/12 to any port 7421 proto tcp`).
- The dashboard knows where it runs: `sh helper/bridge.sh` writes `~/.agents-view/host.json` (OS, Docker Desktop or
  Docker on Linux, an active firewall and its exact rule; no personal data), so the chat, Settings → Connections and
  **Update now** show the command for your machine. **Update now** needs the chat helper too: with the firewall closed
  it says so and shows the rule instead of "not running".
- **Stop session** works the same: on Linux Claude Code records a process's start as clock ticks since boot
  (`/proc/<pid>/stat`) instead of a date; the chat helper compares it that way.
- **Development:** use Node 24 (`.nvmrc`). Older Node 22 builds (e.g. 22.14) have `node:sqlite` without FTS5 and the
  server tests fail with `no such module: fts5`. Without a local Node 24, run the tests in Docker:
  `docker run --rm -u $(id -u):$(id -g) -e HOME=/tmp -v "$PWD":/app -w /app/server node:24-bookworm-slim npx vitest run`
  (a few tests also need `git` and `ps` in the image).
- `CLAUDE_CONFIG_DIR`: Claude Code then keeps `.claude.json` inside that folder, but `docker-compose.yml` mounts
  `~/.claude.json`. `start.sh` explains how to link it.

## Windows (WSL)

Not tested. Expected to work when Claude Code runs **inside WSL** and Docker Desktop has WSL integration turned on
for that distro: run `sh start.sh` inside WSL. Claude Code installed natively on Windows (outside WSL) is not
supported by the scripts. Whether the chat bridge (listening on WSL's `127.0.0.1`) is reachable from the container
depends on Docker Desktop's networking; if the chat says the chat helper is not running, try `AV_BRIDGE_HOST=<the address Docker reaches> sh helper/bridge.sh`.

## More

<details>
<summary><b>How it runs — the parts, where they live, what happens after a reboot</b></summary>

| Part | Where | Runs as | After a reboot |
|---|---|---|---|
| **Dashboard** (server + UI) | Docker container `agents-view`, port `127.0.0.1:7420` | a background service: `restart: unless-stopped` | starts again by itself as soon as Docker starts (turn on *Start Docker Desktop when you sign in*) |
| **Database** | inside the container, file `/data/agents-view.db` on the Docker volume `agents-view-data` | part of the dashboard — no separate database server | kept: the volume survives restarts, updates and rebuilds |
| **Chat helper** (optional) | your computer, `127.0.0.1:7421` | a background process started by `start.sh` / `sh helper/bridge.sh` | not started by itself — run `sh start.sh` (or `sh helper/bridge.sh`) again |
| **Hook + statusline helpers** (optional) | your computer | small scripts that Claude Code itself runs on its events | nothing to start — they run whenever Claude Code does |
| **Desktop notifications** (optional) | your computer | a background process, `sh helper/notify.sh start` | start it again after a reboot |

**Storage.** The dashboard keeps its own data in **SQLite** — the database built into Node.js (`node:sqlite`), one
file, no server to install or run. It uses WAL mode (fast writes while the UI reads), versioned schema migrations
(a backup copy `agents-view.db.bak-v<from>-<time>` is written before every upgrade, the last 3 are kept), and a
full-text index for search (Ctrl K). It holds sessions, events, token usage, limit readings, your settings and name —
only for the retention you chose (1–30 days; older rows are deleted every hour). Your Claude Code files stay where
they are and are only read. To start from scratch: `docker compose down -v` (deletes the volume).

</details>

<details>
<summary><b>Open it as an app (no browser tab)</b></summary>

Agent Monitor can be installed as its own app window with a launcher icon:

- **Chrome / Edge:** open http://localhost:7420, then the install icon at the right of the address bar
  (or ⋮ → *Cast, save and share* → *Install page as app…*; Edge: ⋯ → *Apps* → *Install this site as an app*).

The app opens on the Agents tab. Its title bar follows the app theme (light / dim).

**When the server is not running** (Docker stopped), the app window shows *"Agent Monitor server is not running —
start it with `sh start.sh`"* and reloads by itself once the server answers. The UI code and icons are cached for a
fast start; live data (`/api`, the WebSocket) is never cached, so nothing you see is old data.

**Updates.** After `git pull` + `sh start.sh` an open window shows a small *"New version of Agent Monitor — Reload"*
banner at the bottom left. Pages always load the newest build from the server, so a reload is all it takes.

**With a custom name** (⚙ Settings → *Open it by name*): a `.localhost` name such as `http://agents.localhost:7420`
is a secure context like `localhost`, so everything above works there (Chrome / Edge; an app installed on one name
does not carry over to another). Names under `.test`, `.local`, `.internal`, `.lan` or `.home.arpa` over plain
http are **not** secure contexts: browsers refuse the offline worker there, so there is no offline page (the
dashboard and the update banner still work, and Chrome may offer only a plain shortcut instead of an app). Use
`localhost` or a `.localhost` name for the app.

The icons in `web/public/icons/` are drawn from the shapes of `web/public/favicon.svg` by `node web/scripts/gen-icons.mjs`
(no dependencies); update the shapes there and re-run it after changing the logo.

</details>

## Development (without Docker)

```sh
npm install
npm run build              # shared + server + web
npm -w server run dev      # http://127.0.0.1:7420 (serves web/dist)
npm -w web run dev         # optional: Vite dev server with hot reload
cd server && npx vitest run ; cd ../web && npx vitest run
node --test helper/test/*.test.mjs   # the helper scripts and start.sh, in throw-away home folders
```

Needs Node 24 (`.nvmrc`; the server uses the built-in `node:sqlite` with FTS5 — Node 22.5+ works only if its `node:sqlite` has FTS5, see [Linux](#linux)). The Docker image brings its own Node, so this is only for development. Project notes for contributors: [CONTRIBUTING.md](CONTRIBUTING.md) and `CLAUDE.md` (the project guide Claude Code reads).

## Contributing

Issues and pull requests are welcome — read [CONTRIBUTING.md](CONTRIBUTING.md) first (tests first, Conventional Commit titles). Security problems: [SECURITY.md](SECURITY.md). Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

Apache License 2.0 — see [LICENSE](LICENSE) and [NOTICE](NOTICE). Agent Monitor is an independent project and is
not made by or affiliated with Anthropic. "Claude" and "Claude Code" are trademarks of Anthropic.
