# Cloud sessions from the dashboard — design

Date: 2026-12-09 · Status: approved by the owner (approach A)

## Why

People work from the dashboard. Claude Code can run a session in Anthropic's cloud (`claude --cloud "<task>"`), seen at
claude.ai/code and in the Claude app, and pull it back into a terminal (`claude --teleport <id>`). The dashboard should
start one, keep the list of the ones it started, send follow-ups and hand out the teleport command.

## Facts (verified with Claude Code 2.1.340, a throwaway repo, 2026-12-09)

- Creating needs an interactive terminal: `-p` and `--output-format json` are refused. Under a pseudo-terminal
  (`script`) it asks nothing and prints `Created cloud session: <title>`, `View: https://claude.ai/code/session_…?from=cli&m=0`,
  `Resume with: claude --teleport session_…`, then exits 0.
- Follow-up: `claude -p "<message>" --cloud <session id> --output-format json` → `{ok, session_id, url}`; works from any folder.
- Nothing about cloud sessions is written locally (no files, no registry, no transcript): the dashboard keeps its own list
  and knows only the sessions it started. Their replies and status are only at the link.
- The cloud clones the folder's GitHub remote at the current branch (it must be pushed); with no GitHub remote Claude
  Code uploads a bundle of the committed repo. It counts toward plan limits. Teleport is interactive only.

## Approaches

- **A. Start, list, follow up, teleport command** — picked.
- B. Only a "Start in the cloud" button and the link.

## Design

- Bridge: `POST /cloud/start` {cwd, task, model?} — a folder of yours that Claude Code trusts; `claude --cloud <task>
  [--model]` under `script` (argv, never a shell string on macOS; on Linux each argument single-quoted for `script -c`);
  a task never starts with `-`; 120 s. Output read without escapes: title (≤ 200 plain characters), link only in the form
  `https://claude.ai/code/session_<id>`. `POST /cloud/message` {id, message, cwd?} → `claude -p --cloud <id>
  --output-format json -- <message>`.
- Server: table `cloud_sessions` (migration 11: id, title, cwd, task, url, created_at, last_message_at; task and title
  redacted); `GET /api/cloud`, `POST /api/cloud`, `POST /api/cloud/:id/message`, `DELETE /api/cloud/:id` (off the list only).
  Retention never removes them.
- Web: New session "Run on: This computer / Cloud" (Cloud hides mode, effort and Remote; says the branch must be pushed,
  or the committed repo is uploaded, and that it uses plan limits). Chats: a "Cloud" group under the projects; opening one
  shows its title, folder, time, link + QR, a follow-up box, the teleport command (`cd … && claude --teleport <id>`) to copy,
  and Remove from list.
- Not done: the cloud conversation inside the dashboard (not on this computer); a Teleport button (interactive only).
