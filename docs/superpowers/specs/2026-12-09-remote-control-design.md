# Remote Control from the dashboard — design

Date: 2026-12-09 · Status: approved by the owner (A + B)

## Why

People work from the dashboard instead of the terminal. Claude Code's Remote Control lets a session that runs on this
computer be continued from claude.ai/code or the Claude app (phone). Today it needs a flag or `/remote-control` typed in
a terminal; the dashboard should turn it on, show the link and a QR code to open it on a phone.

## Facts (verified with Claude Code 2.1.340, throwaway Haiku sessions, 2026-12-09)

- `claude --bg --remote-control -- "<task>"` works: the background session connects ("/rc active").
- `claude --resume <id> --bg --remote-control` with no message works too: the session waits idle, connected.
- Where the link is: the registry entry (`~/.claude/sessions/<pid>.json`) gets `bridgeSessionId: "session_…"`; the
  transcript gets a `system/bridge_status` line with `url: https://claude.ai/code/session_…`. The link is
  `https://claude.ai/code/<bridgeSessionId>`.
- Once connected, the session remembers it: every later resume connects again with the same link, flag or not. Claude Code
  turns it off only in the Claude app or with `/remote-control` inside the session; there is no flag for it.
- The job record (`~/.claude/jobs/<id>/state.json`) also holds account and organization ids next to the bridge id — never read.
- Needs a claude.ai login (not an API key); on Team / Enterprise an owner must allow it. While connected the conversation
  goes through Anthropic's servers; prompts and permission questions reach the phone; this computer must stay on.

## Approaches

- **A. One switch for every session** — `remoteControlAtStartup` in Claude Code → Settings (User only; Claude Code ignores
  it in project files). Documented, cheap; no per-session link.
- **B. Per session** — New session checkbox + "Remote Control…" on a session: connect, then link + QR.
- **C. Server mode** (`claude remote-control`) — a separate long-running process that can start new sessions from the
  phone; not tied to the dashboard's sessions. Not done.

Picked: **A + B**.

## Design

### Data
- `registry.ts` reads `bridgeSessionId` only when it matches `^session_[A-Za-z0-9]{8,80}$`; nothing else new.
- `LiveSession.remoteUrl` = `https://claude.ai/code/<bridgeSessionId>` while the session is in the registry. No transcript
  parsing, no `PARSER_VERSION` bump (a closed session cannot be reached from the phone anyway).

### Bridge (`helper/bridge.mjs`)
- `bgStart`: `remote: true` adds `--remote-control`.
- New `POST /bg/remote` (`bgRemote`) {sessionId, cwd, takeOver?}: already connected (registry `bridgeSessionId`) → 200 as
  it is. Otherwise the same path as `bgMessage` without a message: busy → 409; open in a terminal → 409 `terminal: true`
  unless `takeOver` (then that one idle terminal is closed, as today); idle background → stop, `rm`, then
  `claude --resume <id> --bg --remote-control [--name]`; closed → resume the same way. Only in folders Claude Code trusts.
  `bgMessage` gets an optional `remote` and an empty message only with it (shared code, not a copy).

### Server
- `POST /api/sessions/new` passes `remote` (background path only).
- `POST /api/sessions/:id/remote` {takeOver?} → bridge `/bg/remote` (targets the conversation's root like a message).
- `/api/chat/status` keeps telling whether the helper is current; a helper without `/bg/remote` answers 404 → the UI says
  to restart the chat helper.

### Web
- **New session**: a "Remote Control" checkbox (background sessions only) with one line: open it from the Claude app or
  claude.ai/code.
- **`RemoteControl` dialog** (`components/RemoteControl.tsx`), opened from the Chats side panel menu (row "Remote
  Control", summary "On · open on your phone" / "Off") and the chat's ⋯ menu ("Remote Control…"):
  - connected → QR code (drawn locally, no request leaves the machine) + the link + Copy + Open; how to turn it off
    ("in the Claude app, or `claude attach <id>` and type `/remote-control`");
  - not connected → what it does and the privacy note (conversation goes through Anthropic's servers while connected,
    permission prompts reach your phone, keep this computer on) → **Connect**; in a terminal → "type `/remote-control`
    there" (copy) or **Write into this session** (takeOver); waits for the link (≤ 30 s), else says why it may fail
    (claude.ai login needed; Team / Enterprise owner must allow it).
- Cards (graph) and the Chats header show a small "Remote" badge with the link in its tooltip.
- **Claude Code → Settings** (User scope only): "Remote Control for every session" → `remoteControlAtStartup`.

### Hard rules kept
- No outbound request from the dashboard (QR drawn in the browser; the link is only shown).
- Only `bridgeSessionId` is read from the registry; never the job's account / organization ids.
- No disconnect button (Claude Code has no way to do it from outside); Stop session still ends it.

## Left to the builder
- QR library choice (small, MIT, no network); badge look; exact copy.
