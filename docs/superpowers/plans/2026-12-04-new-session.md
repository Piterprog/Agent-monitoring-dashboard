# New Session from the Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a **+ New** dialog starts a Claude Code session in a chosen folder through the bridge and opens it in the side panel's Chat.

**Architecture:** the bridge's `POST /chat` learns `new: true` (`--session-id` instead of `--resume`, a safe-folder check). The server's
`POST /api/sessions/new` makes the id, starts the run, keeps reading the stream itself (same watcher as `/api/chat`) and answers
`{sessionId}` at once; the browser opens the panel on that id and the existing ChatBox attaches (`/api/chat/attach/:id`) when the card appears.

**Tech Stack:** Node bridge (plain ESM), Fastify 5, React 19, vitest.

**Spec:** `docs/superpowers/specs/2026-12-04-new-session-design.md`

## Global Constraints

- Modes are only `ask | edits | auto | plan`; never `bypassPermissions`.
- The browser never reaches the bridge; the token stays on the server.
- The bridge starts `claude` only in an existing directory whose real path is inside the home folder and outside `~/.claude` and `~/.agents-view`.
- The container never writes `~/.claude`. No new outbound requests.
- UI copy, code and comments in English. Conventional commits ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A typed folder that is a symlink pointing outside home (or into `~/.claude`) — refused by real path, not by the typed string.
2. Start pressed twice / a reused id — the second is refused (`409`), no second process.
3. The bridge is off or answers an error — the dialog shows the reason and keeps the typed message.
4. The card never appears (Claude fails at once, e.g. bad model) — the pending panel shows the bridge's error instead of "Starting…" forever.
5. A path with spaces or non-ASCII letters — accepted, and `encodeCwd` finds its transcript for the next `--resume`.

---

### Task 1: Bridge starts a new session

**Files:** Modify `helper/bridge.mjs` (`validate`, `claudeArgs`, `createBridge` opts). Test: `server/test/bridge.test.ts`.

**Interfaces — Produces:** `validate(b, claudeDir, home = os.homedir())`; body `{ new: true, sessionId, cwd, message, model?, mode }`;
`createBridge({ token, claudeDir, bin, home? })`; `claudeArgs(b)` with `b.new` → `['-p', '--session-id', id, …same tail]`.

- [ ] **Step 1: failing tests** in a `describe('new session')` (home = the test's tmp `dir`):
  - `validate({...ok(), new: true, sessionId: NEW})` → `null` when no transcript exists; `'session already exists'` when `NEW.jsonl` exists in any `projects/*` folder.
  - `new: true` with `cwd` = a file → `'not a folder'`; missing → `'session folder no longer exists'`; outside home (`os.tmpdir()` sibling) → `'folder outside your home'`; `<home>/.claude/x` and `<home>/.agents-view` → `'not a project folder'`; a symlink inside home pointing outside → `'folder outside your home'`.
  - `new` not boolean → `'bad new'`; `new: true` with `fork: true` → `'bad fork'`.
  - `claudeArgs({...ok(), new: true})` starts `['-p', '--session-id', SID]` and has no `--resume` / `--fork-session`.
  - HTTP: `POST /chat` with `new: true` streams the fake claude's `system` line whose `args` contain `--session-id` and whose `pwd` is the folder; a second identical POST while running → 409.
- [ ] **Step 2:** `cd server && npx vitest run test/bridge.test.ts` → the new tests FAIL.
- [ ] **Step 3:** implement. Real path via `fs.realpathSync`; inside = `rel = path.relative(realHome, real)` not starting with `..` and not absolute; home itself is allowed. Existing-transcript check scans `projects/*/<id>.jsonl`.
- [ ] **Step 4:** same command → PASS; `node --test helper/test/helpers.test.mjs helper/test/update.test.mjs` → PASS.
- [ ] **Step 5:** commit `feat(bridge): start a new session in a folder inside your home`.

### Task 2: Server endpoints

**Files:** Modify `server/src/api/chat.ts` (extract the stream watcher), `server/src/db/repo.ts` (`recentFolders`). Test: `server/test/chat.test.ts`, `server/test/repo.test.ts` (or the repo test file in use).

**Interfaces — Produces:**
- `POST /api/sessions/new {cwd, message, model?, mode}` → `200 {sessionId}`; errors `400 {error}` (bad body), bridge status + `{error}` passed through, `503 {error:'chat helper is not running'}`.
- `GET /api/sessions/folders` → `{ folders: { cwd: string; name: string; lastUsed: number; sessions: number }[] }`, newest first, ≤ 30, sessions started inside retention, archived ones included (they are still your folders).
- `repo.recentFolders(fromMs: number, limit = 30)`.
- shared helper inside chat.ts: `watch(r: Response, t: {root; resume; fork}): Transform` used by both endpoints (marks chat running, Allow / Deny → waiting, fork ids, `untilDone`).

- [ ] **Step 1: failing tests** (fake bridge as in the existing chat tests):
  - new: the bridge receives `{new: true, sessionId: <uuid v4>, key: same, cwd, message, mode}`; reply `{sessionId}` equals it; `live` marks it a running chat; the server drains the stream (a `can_use_tool` line makes it waiting).
  - new: `mode: 'bypassPermissions'` → 400 without calling the bridge; empty message → 400; relative cwd → 400.
  - new: bridge 400 `{error:'folder outside your home'}` → 400 with that error; bridge down → 503.
  - folders: three sessions in two cwds → two entries, newest first, with counts and `name` = last path part.
  - `/api/chat` tests stay green unchanged.
- [ ] **Step 2:** `cd server && npx vitest run test/chat.test.ts` → new tests FAIL.
- [ ] **Step 3:** implement; `sessionId = crypto.randomUUID()`.
- [ ] **Step 4:** full server suite + `npx tsc --noEmit -p .` → PASS.
- [ ] **Step 5:** commit `feat: POST /api/sessions/new and the recent folders list`.

### Task 3: The New session dialog

**Files:** Create `web/src/components/NewSession.tsx`, `web/src/styles/newsession.css` (or rules in an existing sheet, prefixed `ns-`). Modify `web/src/api.ts`, the header component (button), `web/src/App.tsx` (key `N`, open the panel on the new id), test files next to them.

**Interfaces — Consumes:** Task 2 endpoints. **Produces:** `api.newSession(b) → Promise<{sessionId}>`, `api.folders()`; `<NewSession open onClose onStarted(id) />`.

- [ ] **Step 1: failing tests** (`NewSession.test.tsx`, App/header test):
  - opens on the header **+ New** button and on `N` (not while typing in an input, not under another aria-modal); Esc closes; dialog is `aria-modal` with label "New session".
  - folder combobox lists `api.folders()`; typing a path works; Start is disabled until folder and message are set.
  - mode select offers exactly Ask / Edits / Auto / Plan, default Ask; model select defaults to the most used model lately.
  - a recipe chip fills the message (does not send); Ctrl/⌘ Enter starts.
  - Start calls `api.newSession({cwd, message, model, mode})`, then `onStarted(id)`; an error shows its text and keeps the message.
  - bridge unavailable (`chatStatus` false) → the dialog shows the start-the-bridge notice and Start is disabled.
  - App: `onStarted(id)` selects that session; until the card exists the panel shows the folder and "Starting…", then the normal panel on Chat.
- [ ] **Step 2:** `cd web && npx vitest run src/components/NewSession.test.tsx` → FAIL.
- [ ] **Step 3:** implement.
- [ ] **Step 4:** full web suite + tsc → PASS.
- [ ] **Step 5:** commit `feat: start a new session from the dashboard (+ New, key N)`.

### Task 4: Real run, docs

- [ ] Start a second bridge from the worktree on another port (`AV_BRIDGE_PORT=7431`, its own token file under the scratchpad) and point the preview at it; start a Haiku session in `~/.agents-view/qa-new-session` with "Say hi in one word"; see the card appear, the reply in Chat, a second message resume it. Then remove the folder's transcripts from the dashboard (Archive) and delete `~/.agents-view/qa-new-session` after asking nothing else uses it.
- [ ] Screenshot light and dark; check the dialog at a narrow width.
- [ ] README (Chat section), CLAUDE.md "What is built" + hard rule line for the folder check; commit `docs: starting a session from the dashboard`.
