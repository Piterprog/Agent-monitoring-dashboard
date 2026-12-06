# Agent Monitor (repo: agents-view)

A local dashboard for Claude Code. It shows every session, its agents and sub-agents live, who needs you, what each agent is doing, cost and limits, history, and the toolkit (MCP, skills, plugins, models). You can also chat with a session from the dashboard. It runs in Docker on **http://localhost:7420** and is localhost only.

The product UI, code and comments are in **English**.

## Layout

```
shared/   TypeScript types shared by server and web (build: npm -w shared run build — server/web import dist/)
server/   Fastify 5 + node:sqlite. Reads ~/.claude read-only, keeps its own SQLite in /data
web/      React 19 + Vite 6 (the UI)
helper/   Runs on the host, outside Docker:
          bridge.mjs + bridge.sh   chat bridge, 127.0.0.1:7421, token in ~/.agents-view/bridge.token (also read-only git for Changes → Uncommitted)
          update.sh                 "Update now": no local changes, Docker answers → switches to main by itself → fast-forward to the newest vX.Y.Z tag → start.sh; lock + ~/.agents-view/update.json/log
          install.sh + av_install.py   adds the statusline helper + permission-mode hook to ~/.claude/settings.json (asks first)
          agents-view-hook.sh       hook: writes ~/.agents-view/modes/<session>.json; holds a terminal's permission prompt for the dashboard's Allow / Deny (see below)
          agents-view-statusline.sh statusline: writes ~/.agents-view/limits.json
docs/     research, spec, plan, build ledger, QA notes
```

## Commands

```sh
sh start.sh                                  # build + start Docker, start the chat bridge, offer the helpers once
docker compose up -d --build                 # rebuild after code changes (UI and server are inside the image)
sh helper/bridge.sh                          # (re)start the chat bridge (refuses while a chat runs; --force); `sh helper/bridge.sh stop`
node --test helper/test/helpers.test.mjs     # helper scripts (temp HOME each)
sh helper/install.sh [--uninstall] [--yes]   # limits + live permission mode helpers
cd server && npx vitest run                  # ~550 tests
cd web && npx vitest run                     # ~870 tests
cd server && npx tsc --noEmit -p . ; cd web && npx tsc --noEmit -p .
```

After a change to `shared/src/types.ts`, run `npm -w shared run build` before type-checking server or web. Restart the bridge only when no chat is running: check with `curl -H "Authorization: Bearer $(cat ~/.agents-view/bridge.token)" localhost:7421/health`, where `running` must be `[]`.

## Hard rules (do not break)

- **Localhost only.** `http.ts` has a Host and Origin guard (DNS-rebinding and CSRF). Custom names go only through the `customHost` setting, and only local-only names are allowed: one word, or `.localhost`, `.test`, `.local`, `.internal`, `.lan`, `.home.arpa`.
- **The container never writes to `~/.claude`.** It is mounted read-only. "Archive" (Claude Code's word; formerly "Remove from dashboard") only hides the session in the dashboard DB; transcripts stay and the cost stays in Usage.
- **Redact secrets before storing** (`server/src/ingest/redact.ts`). Readable resource names, such as `gke_acme-prod_us-east1_…`, are kept.
- **Never read or store** email, org ids, tokens, env or headers from Claude files. `jobs.ts` whitelists fields and never reads `providerEnv` or `output`. `~/.claude.json` is read through a sanitized extract.
- **The chat never offers `bypassPermissions`.** Bridge modes are `ask→manual`, `edits→acceptEdits`, `auto`, `plan`. Approvals go through `--permission-prompt-tool stdio` (control_request `can_use_tool`), shown as Allow / Deny in the UI.
- **No outbound requests except the version checks.** The only requests that leave the machine are behind `settings.checkUpdates` (on by default since the owner decided so on 2026-12-03; one switch in Settings → About and the first-start screen turns them off), every 6 hours (an open page may ask again when the last answer is over an hour old), generic User-Agent, no user data: (1) `server/src/update/updateCheck.ts`, one GET to GitHub's `releases/latest` for Agent Monitor; (2) `server/src/update/claudeCode.ts`, one GET of the top 256 KB (Range) of `raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md`. The installed Claude Code version is read locally (newest transcript) and never sent. Do not add others.
- **Answering a terminal's permission prompt from the dashboard** is one allow or deny for that one prompt, never `updatedPermissions`, a rule or a mode. **Off by default**: the hook waits only while `~/.agents-view/approvals.on` exists (Settings → Connections → "Answer terminal permission prompts here", via bridge `POST /approvals`; `/api/chat/status` says `approvals: true`). Flow: the hook (PermissionRequest, only for sessions whose registry `kind` is `interactive` or `bg` **and** whose registry pid is an ancestor of the hook — never headless `-p` runs, the bridge's own chats or a stale entry — and only for a whole one-line action: Bash `command`, WebFetch `url`, WebSearch `query`, Read `file_path`, Glob / Grep `pattern`, ≤ 200 chars, no control characters) writes `ask.id` (random 32 hex) + `ask.until` to `hooks/<sid>.json` and waits (`AV_APPROVE_WAIT_S`, 570 s) for `~/.agents-view/decisions/<sid>.json` with that id; `POST /api/sessions/:id/permission` → bridge `POST /permission` writes it only while that id is the waiting one. Claude Code shows its terminal prompt at the same time (tested: the hook runs alongside it; whichever answers first wins, a late hook answer is ignored). The hook stops when a `tool_result` reaches the transcript after it started (answered in the terminal; the `tool_use` line can land just after the hook starts, so plain growth does not count), at the time limit, or when Claude Code exits, and then prints nothing. The server offers the id only when the stored target is the whole action (≤ 200 chars, unchanged by `redact`), so you always approve what you can read. The modes file carries `hv: 2`; `/api/health` `helpers.hookAnswers` is false for an older installed hook (Settings says to reinstall). UI: `components/PromptAnswer.tsx` in the panel's permbox and in the attention panel (not on graph cards), with the whole action shown, only while the chat helper runs, is current and has it on (one shared status poll), buttons armed 700 ms after a new prompt.
- **The browser can never reach the bridge.** It refuses any request with an Origin header and requires a bearer token; the server proxies.
- **A new session starts only in a folder of yours.** `POST /chat` with `new: true` (`--session-id`): the bridge checks the real path (symlinks resolved) is an existing folder inside the home folder and outside `~/.claude` and `~/.agents-view`, and that no transcript has that id. The server makes the id; the browser never picks it. Not your whole home, a hidden folder or `~/Library`. **And only in a folder you trust:** headless `claude -p` shows no trust dialog and runs the folder's own hooks and MCP servers at once (verified 2026-12-04), so the bridge refuses (`folder not trusted`) unless Claude Code's dialog was accepted in exactly that folder (`~/.claude.json` → `projects[folder].hasTrustDialogAccepted`, the only field read) or you trusted it in the New session dialog (`trust: true` → remembered in `~/.agents-view/trusted-folders.json`; `~/.claude.json` is never written). Claude starts in the checked real path (`realCwd`), not in the name that was sent.
- Never approve OS or browser permission prompts for the user. `install.sh` must show the diff and ask; `--yes` is for scripts and tests only.

## Data sources (server/src/ingest)

- `~/.claude/sessions/<pid>.json`, via `registry.ts`: live processes, with status busy, waiting, idle or shell; kind bg; pid; name.
- `~/.claude/projects/<dir>/<sid>.jsonl`, via `transcript.ts` and `ingester.ts`. The ingester tails files with offsets committed in the same transaction. It extracts:
  - events and usage (deduped by `message.id:requestId`); only newly inserted events are emitted to the live model;
  - `custom-title` and `agent-name` (renames);
  - `permission-mode`;
  - `requestSessionId` (continuation detection).
- `<sid>/subagents/agent-*.jsonl` and `.meta.json`: the sub-agent tree.
- `~/.claude/jobs/<id>/state.json` (`jobs.ts`): background jobs from `claude agents`, with state, tempo, detail and needs. A job's state only counts while the session is in the registry; old closed jobs are history. `tempo: active` means working.
- Scheduled jobs (`transcript.ts` → `schedule` / `schedule_fire` events, folded in `liveState.applySchedule`): CronCreate (call: cron, recurring, prompt; result: id, `humanSchedule`, `nextFireAt`, `maxAgeMs`), CronDelete (stop), ScheduleWakeup = `/loop` (id `loop`; result `scheduledFor`, or `stopped`); a run is a user line with `scheduledTaskId` (`wakeupSource: loop_wakeup` for /loop). `LiveSession.schedules` lists only jobs of an open session that are not stopped, expired or (one-shot) done; `hydrate` seeds them from the whole DB. The browser computes the next run (`web/src/schedule.ts`: local-time cron + the fixed offset of Claude Code's first run).
- `~/.agents-view/modes/*.json` (`modes.ts`, from the hook): a live permission mode that is newer than the transcript wins.
- `~/.agents-view/limits.json`: 5-hour and weekly limits from the statusline helper.
- **DB schema:** `PRAGMA user_version` + `MIGRATIONS` in `server/src/db/db.ts`. Add a new migration at the end; never edit a released one. A backup (`.bak-v<from>-<ms>`, last 3) is written before upgrading; a DB from a newer build is refused.
- **Re-index:** `PARSER_VERSION` in `ingester.ts`. Bump it when `transcript.ts` extracts something new: every transcript is read once more (inserts are idempotent; removed sessions' journals stay removed).
- **Session start** = first real exchange (prompt or model reply). A start from housekeeping lines only (hooks, a `/resume` stub) is provisional (`started_provisional`) and gives way to the first real one.

## Tokens

"Tokens" everywhere (cards, panel, History, Usage totals, Tokens/min) = **input + output + cache writes**. Cache reads are the context re-read on every turn (97–99% of raw volume); they are kept apart as `cacheReadTokens`, shown in tooltips and in Usage → Token mix. Who spends = share of **cost**. Tool-call counts are seeded from the whole DB on startup (`hydrate`), not from the replayed event tail.

## Plan and limits

- Plan = `settings.plan` (null → `detectPlan(tier, seat)` from the account; a Team / Enterprise seat wins). Plans and prices: `shared/src/plan.ts` (Anthropic pricing, 2026-11-30). A Team seat prices itself from the account (`detectSeat`: Max usage on the seat → Premium $125, else Standard $25, monthly list price); a typed seat price wins (annual, discounts); Enterprise is typed. `plan === 'api'` → $ is real spend; otherwise $ is API-equivalent and the header shows plan limits instead of $.
- **$ is hidden on a plan by default.** `settings.showCost` (default false, Settings → Plan → "Show API-equivalent cost") turns it on; with `plan === 'api'` $ is always shown and the switch is not offered. One rule: `costVisible(plan, settings)` in `web/src/plan.ts` (`planDisplay().showCost`, `CostVisibleContext` / `useCostVisible()` for cards, panel, History, chat). An unknown account counts as a plan (hidden). When hidden: cards, tiles and the panel drop the $ stat (tokens stay, the row reflows); Usage shows tokens in the tiles and **share of usage** (the same cost-weighted share, as %, never $) in the day chart, rankings, By task and the planner; no value line, no "$ per 1%", no daily budget (in Usage and Settings); the day summary (card, copy text, evening headline via `/api/day` `showCost`) leaves $ out. CSV / JSON exports keep their $ columns (raw data).
- Limits only from Claude Code via the statusline helper (`limits.json`, `resets_at` seconds → ms on read). Never estimated, never from tokens. The helper saves `fiveHour`, `sevenDay` and, when present, `sevenDaySonnet`, `sevenDayOpus` and `modelScoped: [{name, usedPct, resetsAt}]` (from `used_percentage` or `utilization`); the extra ones are shown only (no samples, forecast or warnings).
- Limits read like Claude Code's `/usage` (`limitRows` in `LimitsBar.tsx`): "Current session", "Current week (all models)", "Current week (Sonnet only)", "Current week (<model>)"; only rows with data; `N% used` (floored); "Resets 13:30" for the session, "Resets Dec 4, 3:00" for week rows. Analysis → Plan & limits (its first card, `PlanLimitsCard`) shows a bar per row with the warnings and no forecast (the pace chart has it); Usage keeps one plan line (`.plansum`: plan, Session / Week %, a link to Analysis, the daily budget when $ is shown); the header chip stays `5h · wk` with every row in its tooltip.
- Pipeline: `readLimits` → `trackLimits` (stores changed readings in `limit_samples`, forecast = least-squares over the last 30 min of the current window, ≥ 2 samples spanning ≥ 5 min) → `dueWarnings` (80%, 95%, "runs out before reset" from 50%; none on stale data) → `limit_warnings` (key `window:resetsAt:kind`) → snapshot `limits.warnings` with `shownAt` → the browser notifies once and POSTs `/api/limits/warnings/:key/shown`.
- **Early reset:** Anthropic sometimes resets a window before its time (seen 2026-12-06: week 99 % → 0 % at 06:29 UTC, scheduled 16:00). `earlyReset` / `sinceReset` in `live/forecast.ts`: a drop from ≥ 20 % to ≤ 5 % inside one window, confirmed by a second low reading; readings before it (and idle sessions still reporting the old value) no longer count. `Limits.earlyReset` + a one-time `reset` warning ("… was reset early — now N% used"); the old p80 / p95 of that window are hidden.
- **Usage credits** (`Credits`, `sanitizeCredits` in `ingest/claudeJson.ts`): from Claude Code's own `/usage` cache in `~/.claude.json` (`cachedUsageUtilization.utilization.extra_usage` / `spend`, `cachedExtraUsageDisabledReason`, `overageCreditGrantCache` values — those caches are keyed by account / org ids, which are never read). `/api/account` `credits`; Analysis → Plan & limits shows on / off (and who turned them off), used of the monthly limit, balance, an available free grant. Real money: shown on every plan.
- The install command shown in the UI comes from `/api/health` `installCmd` (docker-compose passes `AV_HOST_REPO=$PWD`).

## Status model (web/src/sessionStatus.ts)

Card states:
- `Working`
- `Needs you` (a job question; Claude Code's row word) or `Approval needed` (permission prompt). "Needs input" is only the group / tab name.
- `Completed` (turn finished, open, less than 2 h)
- `Idle` (open, 2 h or more)
- `Closed` (no process; shows the closing time, not a ticking timer)

Filter tabs: **Needs input → Working → Completed → All**, in `claude agents` order; tooltips and the you / work group hints are its own subtitles (`CC_HINT`).

Graph groups (`GROUPS`): Needs input, Working, Completed · open, Idle · open 2h+, Closed.

Live-state rules (`server/src/live/liveState.ts`):
- Dashboard chats make a session Working, then Completed.
- Forks made by the chat get `forkOf` and a "⑂ fork" badge.
- A session continued under a new id is shown once: the old entry is hidden only when the continuation is a background move, never for a plain terminal copy.
- Removed sessions come back only on real transcript activity, not on registry heartbeats.

## What is built

- **Onboarding:** a start page (PRESS START on a quiet dot grid) → step 1 "You" (name, retention 1/7/14/30 days, the update check) → step 2 "Plan" (focus on Let's go). It scrolls on a short window; the choices are radiogroups with one tab stop and arrow keys. It can be replayed with `#/welcome` or Settings → Show intro again ("Your saved plan").
- **Agents tab** (the live graph; route `#/graph`, an old `#/wall` opens it too):
  - big session cards: title up to 65 chars on 2 lines, status with time, permission-mode badge, model badge, branch, current action, every skill and MCP used (human names), stats with a context bar;
  - compact agentlets joined by thin orange arrows;
  - idle and closed cards laid out in a grid;
  - stable order when a session starts agents;
  - search (`/`);
  - sessions below the visible part: a pill at the bottom, "↓ N more below · N working · N needs you" (`belowFold`), scrolls to the next card with its folder label;
  - groups with divider lines.
  - a session with scheduled jobs (CronCreate, /loop) shows `⏱ <next run>` on its card (every job, its prompt and runs in the tooltip); the side panel lists them under **Scheduled tasks**, the **Scheduled tasks** screen (`#/scheduled`, third in the rail with a count badge, key 3; `screens/Scheduled.tsx`) shows every task of every open session as a card with a countdown clock to its next run ("due now" while a late run waits for the session, for one gap), oldest first (a steady order), and opens its session; each run shows in the chat as a `⏱ Scheduled` message.
- **Side panel:**
  - opens at about 42% of the window (520–760 px), resizable by dragging its edge (double-click resets); the Agents graph re-flows into the width left of it (never under it), and the selected card scrolls into view;
  - Open in terminal: `claude --resume`, or `claude attach <id>` for background sessions;
  - journal with full agent answers (up to 8000 chars, markdown and tables, Show full answer);
  - a fixed header (name, status, Open in terminal / Chat, badges, what needs you) over tabs **Chat · Details · Activity**, each its own scroll (`.dscroll.dpane`, hidden panes stay mounted): a conversation opens on Chat (at its newest message), a sub-agent on Details (its task), an exact event on Activity; Details = stats, context, token mix, recap, Working with, last prompt, files, sub-agents; Activity = the journal (All / Errors / Edits / Narration);
  - the Chat tab has the message box under the conversation (`ChatBox docked`, portaled into `.dcompose`, outside the scroll; a finished turn the transcript already shows is not repeated); the header's Chat button goes there; a chat open in its own window keeps the box there ("Show it"); the chat stays pinned to the newest message while its history loads, until you scroll it;
  - the Chat tab's history: your prompts on the right (whole text up to 8000 chars, kept as `snippet` of long `prompt` events), Claude's answers on the left, oldest first, the tool calls between two messages folded into one "∴ Thought · N steps · tools · k failed" line (opens to the list, as Claude Code's terminal reads: each step with the first line of what it printed under ⎿ — `output`, redacted, first 6 lines, a Read only "Read N lines" — opened to the rest; Claude's thinking (`thinking` events, redacted, ≤ 4000 chars) as "∴ Thought for Ns" with its first line, opened to the whole; a compaction is a "⇣ Conversation compacted" line); while Claude works the chat ends with a status line ("Thinking… (1m 12s)" since your message, under it ⎿ the running step and its seconds or the newest line of its thinking) (the steps stay folded until you open them); the Activity tab keeps to the work (no thoughts), in the panel's one scroll (no scroll of its own) with a sticky "↓ Newest" jump; every new message, step or answer takes you back down (even after you scrolled up); reading at the end, anything that grows the chat keeps you there. until you pick a tab the choice follows events loaded later;
  - a search hit or notification can open one exact event, scrolled to and highlighted;
  - wrapped in an error boundary.
- **Chats** (`#/chats`, second in the rail, key 2; `screens/Chats.tsx`): the sessions grouped by folder on the left (newest first, status dot, "Approval" / "Needs you", `+` = New session in that folder, search, five per project then "Show N more"); the open one (focus, else the one this tab had open — `av.chats.open` in sessionStorage, so a reload keeps it — else the newest) is the side panel in `layout="page"` (no Close / resize / docking; Esc only steps back from a sub-agent) with a **side panel** like Claude Desktop's (`components/SidePanel.tsx`; the panel button in the header, ✕ in its corner; off by default, `av.chats.side`): on Chats the conversation is the page itself (no tabs, no Terminal button in the header: only the panel button); the panel is a menu (Details · Activity · Changes · Tasks · Plan · Links · Terminal, each with a one-line summary; a sub-agent opened here keeps its Details / Activity tabs; key **P** toggles it through its button; Esc steps back from a section, then closes it; focus goes to the section's heading, back to the card, and to the toggle on close; the Terminal card has its own copy button) whose sections open in place with a back arrow (the last one is remembered, `av.chats.sideView`). It runs the full height beside the header and the chat (grid; its header shares the first row through `subgrid`, so both bottom lines are level); a column from 1320 px wide (drag its left edge to resize, arrow keys on the edge too, double-click resets; 320 px to 70% of the window, the chat keeps ≥ 420 px; `av.chats.sideW`), narrower it slides out over the chat; it slides in only when you open it (`opening`: not on a reload or a chat switch) and out on close (`leaving` keeps it mounted for `SIDE_OUT_MS`), sections slide sideways; its header stays and the menu / section scrolls (Activity's filters stick); the slide-over (narrow) sits over the whole page area and closes on a click outside. Each row is a card with a preview (file names, task progress, plan title, first PR, the command); empty sections are chips under "Nothing yet". Tasks = the latest TodoWrite list (an emptied one too), else TaskCreate tasks numbered per session in creation order, failed creates skipped, with their latest TaskUpdate status (keyed session:id); Plan = ExitPlanMode plans; Links = http(s) links in answers, prompts, command output and WebFetch (GitHub PRs / GitLab MRs first). Changes counts what `/api/sessions/:id/files` lists (the same as its section). Empty sections say "Loading…" until the data is in. The journal holds only the newest 500 events, so these come from `GET /api/sessions/:id/side` (`repo.sideEvents`: the whole conversation, chat branches and the `continuesFrom` id too) merged with the live events. Changes has two views (main conversation only; a sub-agent shows its own edits): **Uncommitted** = what git shows as changed in the session's folder now, whoever changed it (`components/GitChanges.tsx`, `POST /api/sessions/:id/git` (POST: it runs git, never from a plain link) → the bridge's `POST /git/changes`: read-only git through `execFile`, folders inside home only (not home itself, not a repo whose top is home; `GIT_CEILING_DIRECTORIES` = home), no fsmonitor / external diff / textconv / filters / pager / index lock / submodules, 8 s timeout, diff cut at the last line before 400 KB; the server masks the diff and never stores it; asked again every 15 s while open, ↻ asks now; untracked files listed without content, untracked folders as one entry; the Changes row's count follows the view); **By Claude** = the edits from the transcript (FileChanges). It opens on Uncommitted when git has something or Claude edited nothing. The rest is transcript only: no file contents; the chat list folds to a thin strip (« / », `av.chats.list`) that keeps New session, the needs-you count and the working chats (up to 6, first letter + dot, the open one outlined). Chatting happens here: the Agents side panel only reads the conversation (quiet Terminal button + "Open in Chats" in its header; on the page the header is one row: name · status · badges · the panel button, the message box starts at one line and grows up to 240 px, "Reply in Chats →" under the Chat tab); New session, Ask Claude drafts and Reply all open Chats. A session started from this screen opens here. **Folders**: your own (name + one of 9 colors, `CHAT_FOLDER_COLORS`) above the projects; a chat goes in by drag and drop or its ⋯ menu, a folder's ⋯ renames / recolors / deletes it (its chats go back to their projects); a folder's ⋯ is always shown. A chat's ⋯ (always on the open one, on hover elsewhere, or right-click the row) also has **Archive chat**: confirm, then `DELETE /api/sessions/:id` (hidden from the dashboard; transcript and Usage cost stay); a working chat cannot be archived. Stored in the dashboard DB (`chat_folders`, `chat_folder_items`, migration v7; `/api/chat-folders`), never in `~/.claude`; the retention purge leaves them alone.
- **Chat with a session** (in the side panel's Chat tab, or popped out to a window / `#/chat/<id>`):
  - `/` at the start of the message lists Claude Code's commands and your skills (`web/src/slash.ts`): the names Claude Code reports in a chat's `system/init` (`slash_commands` minus `terminal_slash_commands`, read on every run, copy or not; kept in memory by `server/src/api/chat.ts`, `GET /api/chat/commands`), or before any chat the built-ins that run in a chat + Extensions skills (with `skillInfo` descriptions). A letter narrows it (name or a skill's own name after `:` starts with it; contains only when nothing starts, from 3 letters); ↑↓ pick, Enter / Tab put it in, Enter on a command typed in full sends it, Esc closes;
  - a slash command runs inside Claude Code: the transcript has `<command-name>` (→ `command` event, name only, shown as your message) and `system/local_command` stdout (→ `command_output`, shown as the answer). Claude Code may write an alias under its own name (`/cost` → `/usage`), so a sent `/command` counts as shown once any command follows (`seenIn`). On Chats the main conversation always has its Chat tab and box;
  - the Chats rail button (`web/src/chatBadge.ts`): a yellow count of the sessions waiting for you (the Needs you group, any session, shown on every screen, Chats included); otherwise, while you are elsewhere, a live count of the chats running from the dashboard, or a green dot for one that finished while you were away (until you open Chats);
  - the box works like Claude Code's prompt: Enter sends, Shift+Enter is a new line; while Claude works (here or in its terminal) you can still write: messages wait in a queue over the box (× drops one, ↑ in an empty box takes the last back) and go as one message when it finishes; a queue found on a chat that is free by now goes back into the box instead of sending by itself (queues live per tab in memory);
  - pictures: paste a screenshot (Ctrl V), drop it, or the picture button — png / jpeg / gif / webp, ≤ 5 per message, ≤ 5 MB each; sent as image blocks before the text (`images` in `/api/chat` and `/api/sessions/new`, bodyLimit 40 MB there; the bridge checks the same and reads bodies up to 40 MB); the DB never keeps them — the prompt reads `[Image] …` / `[Image ×2] …`;
  - Claude asks you in the chat: a plan (ExitPlanMode) shows in full with Approve plan / Keep planning; a question (AskUserQuestion) shows its choices (radio, or checkboxes for "pick any", plus Other) and Answer sends `answers` ({question: label(s)}) — the bridge puts them in the tool's `updatedInput` (`answerOf`); Allow all is for permission questions only. While such a run waits, the panel says "Claude asks you in the chat" (Chats shows no box at all), never "switch to the terminal";
  - each message has a hover toolbar (Copy; on yours also Use again = back into the box), code blocks have Copy; Claude's answers fold only past 3000 chars / 60 lines; the box shows "N% context left" (warns when low);
  - model, mode and **effort** (Default = the session's own, Low … Max → `claude --effort`, validated in the server and the bridge); chat runs add `--thinking-display summarized` so their thinking is readable (headless runs leave it out otherwise);
  - uses the session's own mode by default;
  - questions show as compact Allow / Deny, with Allow all;
  - what Claude Code's own commands print (`/usage`, `/context` …) is drawn, not shown as raw text: `components/CommandReport.tsx` reads limit lines (`X: N% used · resets …`) into bars, share lines (`81%  text · run /clear`) into bars with the command as code, `Top …:` lines into chips; a markdown table cell that is only a percentage gets a small bar (`Md`). Ordinary answers stay text;
  - survives dropped connections (bridge buffers, `/attach`); a closed tab never stops a run: the server reads it to the end (cards stay right), and only an Allow / Deny question unanswered for 4 h (`AV_BRIDGE_ORPHAN_MS`) stops it, with the reason in the chat;
  - a session open elsewhere is continued in a fork;
  - closed sessions are continued directly, including old ones from History.
- **New session** (the **New session** button in Chats — the header has none — key `N`, Ctrl K, or `+` next to a folder label on the graph → `NEW_SESSION_EVENT` with `{cwd}`; remembers folder / model / mode and an unsent draft in `localStorage` `av.newSession`; the dialog stays with "Starting Claude in …" until the card exists, Hide hands it to `PendingStart`; under the folder it lists that folder's sessions (live ones → Open their Chat; older ones from History → Continue: the task is sent as that session's next message through `/api/chat`); `components/NewSession.tsx`): folder (recent folders from `GET /api/sessions/folders`, typed, or **Browse**: `GET /api/folders?path=` → bridge `GET /folders`, folder names only, inside home, hidden folders and links that lead out left out), message (recipe chips from the Tips library), model, mode (default Ask me). `POST /api/sessions/new` answers the id at once and reads the run itself; `PendingStart` shows "Starting Claude in …" (or the bridge's error) until the card exists, then opens it on Chat.
- **Usage** (consumption): tokens / $ by day (full width, empty days shown), by task, project and session, tools and token mix; one plan line; the window follows retention. Limits, models and agent types are in **Analysis** (behaviour).
- **Extensions** (internal name toolkit, `#/extensions`): MCP servers with status, skills, plugins, models and access.
- **Sessions** (internal name history, `#/sessions`):
  - filters and search; a hint when short sessions are hidden;
  - multi-select with a floating bottom bar to remove from the dashboard (confirm, errors shown);
  - replay of a session.
- **Updates:** Settings → About shows the version; the version check (on by default) (`server/src/update/updateCheck.ts`) shows an Update button and dialog (release notes, Update now via the bridge's `POST /update` with progress and console from `/api/update` + `/api/update/log`, or the copy command).
- **Settings:** name, retention and storage info, notifications, "Open it by name" (`agents.localhost` with a live check), Connections (chat helper with the opt-in prompt-answering switch, helpers status with an outdated-hook note), Tips, daily budget, About.
- **Header:** tabs, theme button (moon / sun, also `T`), a "needs input / completed" chip with an attention panel, KPIs, name. A Reconnecting badge shows only when the connection drops.

## Gotchas learned the hard way

- Fastify rejects `content-type: application/json` with an empty body. The client sends that header only with a body, and the server parser accepts an empty body. Verify through the **browser**, not only curl.
- `stream.pipe` does not forward errors. Use `pipeline` for proxied streams, or a bridge drop crashes the server.
- Old CSS uses `!important` (for example `.view{display:block!important}`). Check computed styles in the browser when a rule "does not apply".
- `.sfilt` and `.sbar` float over the canvas. Anything new near the top of a view must avoid them.
- zsh globs `?` in URLs: quote curl URLs.
- Claude Code writes the permission mode to the transcript only per turn. The hook makes it live within the next action; there is no instant source.
- Esc goes through `web/src/escStack.ts` (`useEscape`): only the top layer closes (dialog → side panel → replay). Global shortcuts are off while an `aria-modal` dialog is open.
- `body` has `overflow:clip`: otherwise focus or scrollIntoView scrolls the whole app up under the header. (There is no bottom Activity log any more: the side panel journal and Ctrl K search cover it.)
- Settings are shared by every open tab; a tab re-reads them on focus.
- Whatever opens a session (attention panel, notification, Ctrl K) switches the filter so its card is visible (`revealFilter`).
- Toolkit hooks count only runs (records with an exit code or duration); `hook_additional_context` / `hook_system_message` are hook output.
- Re-parsed events update the stored row (`insertEvents` returns only new ones), so a `PARSER_VERSION` bump also fixes old data.
- Registry names with `nameSource: derived` (e.g. `qa-chat-1e`) only stand in until the transcript names a session; a user-picked name always wins.
- A collapsed graph card keeps a `+N` button (`collapsedCount`) and its done count; a finished sub-agent leaves the graph at once (it is counted in DONE and listed in the session panel).
- Usage $: there is no API-key switch — a plan account shows API-equivalent $, an API-key account shows spend. On a plan they are not a bill (real use = 5-hour / weekly limits via the statusline helper). Claude Code's `/cost` is ~5–15% higher (background calls are not in transcripts) and is inherited by forks/resumes, so it is not comparable per session.
- Test UI changes in the real browser with the Chrome tools and check scroll reachability, not just overlaps. Restore the user's filter (`sessionFilter`) after QA.

## Workflow

- Write tests first (TDD). Watch the new test fail, then pass. Run both suites before committing.
- Rebuild Docker after every change and verify in the browser. Close the tabs you open.
- Small commits, one verified step each, as Conventional Commits (`feat:` / `fix:` start a release, others do not); open a pull request against `main` (see CONTRIBUTING.md).
- Releases: release-please keeps a `chore: release X.Y.Z` PR open; merging it tags, releases and publishes the image (`.github/workflows/ci.yml`). Never tag by hand.
- When testing chat or deletion, use throwaway sessions (Haiku, in `~/.agents-view/<dir>`) never your real work sessions. Remove them afterwards.
