# Cloud sessions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Start Claude Code cloud sessions from the dashboard, list them, send follow-ups, copy the teleport command.
**Architecture:** bridge runs `claude --cloud` under `script` and `claude -p --cloud <id>`; the server keeps its own list (SQLite); the web adds "Run on: Cloud" and a Cloud group in Chats.
**Spec:** docs/superpowers/specs/2026-12-09-cloud-sessions-design.md

## Global Constraints
- Link only `https://claude.ai/code/session_<8–80 [A-Za-z0-9]>`; id `session_<…>` the same form.
- No shell string with user text on macOS (`script -q /dev/null <argv>`); Linux `script -qec <quoted> /dev/null` with every argument single-quoted.
- Task / message 1–20000 chars; a task never starts with `-`. Task and title redacted before storing.

## Review Focus
- A task starting with `-` → 400, nothing run. (Task 1)
- Output without a View line (not logged in, not a repo) → 502 with Claude's last lines, nothing stored. (Tasks 1, 2)
- A forged link (`https://evil…/session_x`) in the output → refused. (Task 1)
- Follow-up to an id not in the list → 404. (Task 2)
- Untrusted folder → 400 `folder not trusted by Claude Code`, nothing run. (Task 1)

### Task 1: Bridge `cloudStart`, `cloudMessage`, routes — tests in server/test/bridge.test.ts (fake runner)
### Task 2: Server migration 11, repo methods, `/api/cloud*` routes — tests in server/test/cloud.test.ts
### Task 3: Web api + New session "Run on" — NewSession.test.tsx
### Task 4: Web Chats Cloud group + `CloudSession` panel — CloudSession.test.tsx, Chats test
### Task 5: CLAUDE.md, live check with one throwaway cloud session, diff scan
