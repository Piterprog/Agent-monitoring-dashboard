# Chats screen — design

## Why

The side panel is good for a quick look at a session from the graph. Working with Claude for an hour wants the whole window: the
projects and their chats on the left, the conversation in the middle, what the session is doing on the right (like Claude Desktop).

## What

- A **Chats** screen (`#/chats`, second in the rail after Agents, key `8`).
- **Left: projects and their chats.** The dashboard's sessions grouped by folder (newest activity first), each with its status dot
  and a "Needs you" / "Approval" label; `+` on a project opens New session in that folder; a search box (`/`) filters by name,
  folder and branch; a long project shows five chats and "Show N more".
- **Middle + right: the selected session**, through the side panel's own component (`AgentDrawer`) in a page layout: the same
  header (name, status, Open in terminal, badges, what needs you), Chat with the docked chat box, Activity. On a wide window Details
  is a column on the right, which can be hidden ("Details" toggle, remembered per browser); on a narrow one it is a tab as in the panel.
- No selection → the newest chat. No sessions → an empty state with a New session button.

## Not now

- Sessions older than the live list (past ~24 h after they close): New session's Continue and the Sessions screen cover them.
- A new look: everything uses the existing tokens and components.

## Constraints

Same hard rules (no bypassPermissions, the browser never reaches the bridge, …). The page layout must not touch the panel
behaviour on the Agents screen (docking, resize, Esc closes).
