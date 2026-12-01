# Installed version and opt-in update check — design

## Intent

Users cannot tell which version of Agent Monitor they run, and do not learn about new releases. Show the installed
version, and — only if the user opts in — check GitHub for a newer release and offer it with its release notes.

## Goals

- Settings → **About** always shows the installed version (from `package.json`, served in `/api/health`).
- An **opt-in** update check, off by default: a checkbox on the onboarding name step and a switch in Settings → About
  (with "Check now" and the last check time).
- When a newer release exists, a **button appears in the header** ("Update to vX.Y.Z"); clicking it opens a dialog
  with the release notes, the command `cd '<repo>' && git pull && sh start.sh` (Copy), a GitHub link, and "Later"
  (hides the button until the next version).

## Non-goals

- No one-click install through the bridge (deferred), no auto-update, no checks more often than daily.

## Anti-goals

- Nothing leaves the machine unless the user turned the check on. README → Privacy must stay true.

## Constraints

- Localhost-only rules unchanged; the container stays read-only on `~/.claude`.
- The request carries no user or session data: one GET to
  `https://api.github.com/repos/Piterprog/Agent-monitoring-dashboard/releases/latest`, a generic User-Agent,
  10 s timeout, failures ignored. At start-up (when on) and every 24 h.
- Release notes are capped in length before they are stored or sent to the browser.

## Approaches

1. **Opt-in check (chosen).** Off by default; the privacy promise stays literal.
2. On by default with a switch — common in self-hosted apps, but weakens "nothing is sent anywhere".
3. No network at all, only a link to Releases — most private, but not automatic.

Install: **copy a command** (chosen) over a bridge "Update now" button, which would run host commands from a
browser click, restart the bridge mid-run and fail on local changes or another branch.

## Left to the builder

Where the checker lives on the server, the settings key name, how "Later" is stored, dialog styling (follow the
existing modal and Markdown components), and the onboarding layout.
