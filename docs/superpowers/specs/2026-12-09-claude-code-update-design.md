# Update Claude Code from the dashboard — design

Date: 2026-12-09 · Status: approved by the owner

## Why

Claude Code updates itself (native installs) or through a package manager, but a running session keeps the version it
started with until it is restarted. The dashboard already knows the installed and the latest version (Tips → What's new,
with `claude update` to copy). People work from the dashboard: update from here, and see which sessions still run an
older version, restarting the ones it can.

## Facts (verified with Claude Code 2.1.341, 2026-12-09)

- `claude update` checks and installs (native, npm or Homebrew: it picks); `claude --version` → `2.1.341 (Claude Code)`.
- The registry `~/.claude/sessions/<pid>.json` has `version` per live process (seen: 2.1.337 … 2.1.341 side by side).
- `claude respawn <id>` restarts a background session on the current binary: same session id, a new pid, the
  conversation kept. On a busy session it restarts at once, cutting the running step — so only idle ones are offered.
- A terminal session cannot be restarted from outside: `/exit`, then `claude --resume <id>`.

## Design

- Bridge: `POST /claude/update` → `claude update` (execFile, 10 min, one at a time) → `{ok, output (last 30 lines, no
  escapes), version}`; `POST /claude/version` → `claude --version`; `POST /session/respawn` {sessionId} → only a live
  `bg` registry entry whose status is `idle` → `claude respawn <first 8 of the id>`.
- Server: registry keeps `version` (only `N.N.N`) → `LiveSession.ccVersion`; the Claude Code checker takes the version
  the helper reports over the newest transcript's; `POST /api/claude/update`, `POST /api/claude/version` (POST: each runs a command),
  `POST /api/sessions/:id/respawn`.
- Web: `ClaudeCodeUpdate` in Settings → About and in Tips → What's new (in place of the copy line): installed / latest,
  **Update Claude Code** (its output, then the new version), and the open sessions on an older version — a background
  one idle: **Restart** (confirm); busy: wait; a terminal one: `/exit`, then `claude --resume <id>` to copy. The side
  panel header shows "Claude Code <v>" (an amber badge) for such a session; in Tips the block shows only when behind or a session is older. Without the chat helper: the command to copy, as today.
- Not done: restarting terminal sessions; updating while the version check is off still works (it is your command).
