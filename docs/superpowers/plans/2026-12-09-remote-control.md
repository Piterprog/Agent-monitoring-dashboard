# Remote Control Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn Claude Code's Remote Control on from the dashboard (new session, existing session, every session) and show the link + QR code.

**Architecture:** The bridge adds `--remote-control` to `claude --bg` runs (new / resume). The server reads `bridgeSessionId` from the registry into `LiveSession.remoteUrl`. The web shows a Remote Control dialog with a locally drawn QR code.

**Tech Stack:** Node (bridge.mjs), Fastify + vitest (server), React 19 + vitest (web), one small MIT QR library.

**Spec:** docs/superpowers/specs/2026-12-09-remote-control-design.md

## Global Constraints

- Link form only: `https://claude.ai/code/session_<8–80 [A-Za-z0-9]>`; anything else is dropped.
- Never read the job record's account / organization ids; from the registry only `bridgeSessionId`.
- No outbound request from the dashboard; the QR code is drawn in the browser.
- No disconnect button; the dialog says how (Claude app, or `claude attach <id>` + `/remote-control`).
- UI, code and comments in English.

## Review Focus

- A registry `bridgeSessionId` with an odd value (`cse_…`, a URL, `../`) → no `remoteUrl`. (Task 2 test)
- Connect on a busy session → 409, nothing stopped. (Task 1 test)
- Connect on a session open in a terminal without takeOver → 409 `terminal: true`, the terminal untouched. (Task 1 test)
- Connect on an already connected session → 200, no stop / rm / resume run. (Task 1 test)
- A message sent to a connected session keeps it connected (Claude Code reconnects on resume — verified; no flag needed). (no code)

---

### Task 1: Bridge — `remote` on start, `bgRemote`

**Files:** Modify `helper/bridge.mjs` (bgStart, bgMessage, routes); Test `server/test/bridge.test.ts`

**Interfaces — Produces:** `bgStart(b)` accepts `b.remote: boolean` → adds `--remote-control` before `--`. `bgMessage(b)` accepts `b.remote: true` → adds `--remote-control`; with it `b.message` may be absent (no `--` then). `bgRemote(b, deps)` = {sessionId, cwd, takeOver?}: connected (registry entry alive with `bridgeSessionId`) → `{code:200, sessionId, already:true}`; else folder must be trusted by Claude Code (else 400 `folder not trusted by Claude Code`); interactive open without takeOver → `{code:409, terminal:true}`; else `bgMessage({...b, remote:true})`. Route `POST /bg/remote`.

- [ ] Tests: bgStart run args contain `--remote-control` with remote; bgRemote already connected → no `run` call; busy → 409; terminal → 409 terminal; idle bg → run calls `stop`, `rm`, `--resume <id> --bg --remote-control` with no `--`.
- [ ] Run `cd server && npx vitest run test/bridge.test.ts` → FAIL; implement; → PASS. Commit `feat(bridge): start or continue a background session with Remote Control`.

### Task 2: Server — `remoteUrl` on the live session

**Files:** `server/src/ingest/registry.ts`, `server/src/live/liveState.ts`, `shared/src/types.ts`; tests `server/test/registry.test.ts`, `server/test/liveState.test.ts`

**Interfaces — Produces:** `SessionRegistryEntry.bridgeSessionId?: string` (validated `^session_[A-Za-z0-9]{8,80}$`); `LiveSession.remoteUrl?: string` while in the registry.

- [ ] Tests: valid id read; `cse_x`, `session_../x`, number → absent; live snapshot has `remoteUrl` and loses it once the process ends.
- [ ] Implement, `npm -w shared run build`, run tests, commit `feat: show a session's Remote Control link`.

### Task 3: Server routes

**Files:** `server/src/api/chat.ts`; test the existing chat route test file.

**Interfaces — Produces:** `POST /api/sessions/new` passes `remote: true` to `/bg/start` when `b.remote === true` (400 on a non-boolean). `POST /api/sessions/:id/remote` {takeOver?} → `/bg/remote` with `{sessionId: takeOver && inTerminal ? root : resume, cwd, takeOver?}` → `{sessionId, already?}`; 409 terminal passes `terminal, resume, cwd`; a bridge 404 `not found` → 409 "Restart the chat helper…"; not `bgAnswerable` → 409 same message as fork.

- [ ] Tests, implement, commit `feat: connect a session to Remote Control from the dashboard`.

### Task 4: Every session — `remoteControlAtStartup`

**Files:** `helper/claudeconfig.mjs` (SETTINGS_KEYS boolean), the Claude Code settings screen (`web/src/screens/ClaudeConfig.tsx` or its settings form) — a switch shown for User scope only; tests beside them.

- [ ] Tests, implement, commit `feat(config): Remote Control for every session`.

### Task 5: Web — dialog, QR, entry points, badge

**Files:** Create `web/src/components/RemoteControl.tsx` (+ test), `web/src/remote.ts` (event `REMOTE_CONTROL_EVENT` = `'av:remote-control'` with `{sessionId}`); modify `SidePanel.tsx` (menu row), the Chats ⋯ menu, graph card + Chats header badge; add QR dependency.

**Interfaces — Consumes:** `LiveSession.remoteUrl`, `POST /api/sessions/:id/remote`.

- [ ] Tests: connected → link, Copy, QR svg rendered; not connected → privacy note + Connect posts; 409 terminal → `/remote-control` hint + Write into this session (posts takeOver); waits for `remoteUrl`, after 30 s shows the login / owner note.
- [ ] Implement, commit `feat(web): Remote Control dialog with a QR code`.

### Task 6: New session checkbox

**Files:** `web/src/components/NewSession.tsx` (+ test). Checkbox "Remote Control", remembered in `av.newSession`, sends `remote: true`.

- [ ] Test, implement, commit `feat(web): start a session with Remote Control`.

### Task 7: Docs + browser check

- [ ] CLAUDE.md: Remote Control paragraph (hard rules + What is built). Rebuild, verify on :5174 with a throwaway Haiku session, remove it. Scan diff for private data / Russian. Commit `docs: Remote Control`.
