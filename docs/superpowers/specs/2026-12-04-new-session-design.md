# Start a new session from the dashboard — design

## Why

Approving terminal sessions from the dashboard was dropped: it would let the dashboard act inside sessions it only watches, for one
click of convenience. Instead, work can **start** in the dashboard: you launch a session there and work with it in the side panel's
Chat, where Allow / Deny, modes and the live graph already work.

## Goals

- A **+ New** button in the header (key `N`) opens a small dialog: folder, model, mode, first message, and recipe chips from the Tips
  library that fill the message.
- **Start** launches `claude` on this computer through the bridge, in that folder, with a fresh session id. The side panel opens on the
  new session's Chat tab at once; the card appears on the graph as soon as Claude Code writes the transcript.
- From the second message on, it is an ordinary dashboard chat (`--resume`), with nothing new.

## Non-goals

- A full Workspace screen (approach B) and parallel tasks / worktrees (approach C). Later, if the side panel proves too tight.
- Browsing the file system from the browser. Folders come from known sessions or are typed; the bridge decides.
- Interactive-only Claude Code features (`/rewind`, menus): the chat runs `claude -p`, as today.

## Anti-goals

- `bypassPermissions`, ever. Modes stay ask / edits / auto / plan.
- A browser that can reach the bridge, or a bridge that starts `claude` anywhere outside your home folder.

## Approaches

- **A. New-session dialog over the existing chat (picked).** Reuses chat, modes, approvals, graph; new code is the launch path.
- B. A Workspace screen: wider chat with a live "what it is doing" column. Repeats much of the side panel.
- C. Mission control: several tasks at once, each in its own worktree. Most processes, fastest limit burn, needs conflict handling.

The user picked A: it is the foundation B and C would build on.

## Design

**Bridge (`helper/bridge.mjs`).** `POST /chat` accepts `new: true`:
- the server-made `sessionId` must not have a transcript yet in any project folder;
- `cwd` must be absolute, exist, be a directory, and its real path must be inside the home folder and outside `~/.claude` and
  `~/.agents-view`;
- the arguments use `--session-id <id>` instead of `--resume <id>` (never `--fork-session`); everything else as today.

**Server.** `POST /api/sessions/new {cwd, message, model?, mode}`: makes the id (`crypto.randomUUID()`), marks the session Working
like any dashboard chat, proxies to the bridge with `new: true` and streams back exactly as `/api/chat` does (same watcher, so a question
makes it "Approval needed"). The first response line tells the browser the id. Errors from the bridge (bad folder, bridge off) come back
as they are. `GET /api/sessions/folders`: the recent project folders from the DB (newest use first, up to 30, retention window), each with
its name and last use.

**Web.** `NewSessionDialog` (aria-modal, Esc closes, focus trapped):
- Folder: a combobox of recent folders plus a typed path.
- Model: the models the dashboard knows; default the one used most lately. Mode: ask / edits / auto / plan, default **ask** (like the
  terminal).
- Message: a textarea; Ctrl/⌘ Enter starts. Recipe chips (3–4 prompt recipes from the Tips library) fill it.
- Start opens the side panel on the new session's Chat with the streaming turn; until the card exists the panel shows the folder and
  "Starting…". The bridge being off shows the same notice the chat shows today, with the command to start it.

## Constraints

- Hard rules in CLAUDE.md stand: localhost only, the container never writes `~/.claude`, no outbound requests, the browser never reaches
  the bridge, no bypassPermissions.
- TDD; tests in `helper/test`, server and web suites. QA with throwaway Haiku sessions in `~/.agents-view/<dir>`, removed afterwards.

## Left to the builder

Exact copy, the dialog's layout, which recipes show, and how the pending panel looks until the card arrives.
