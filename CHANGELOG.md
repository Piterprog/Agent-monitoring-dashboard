# Changelog

All notable changes to Agent Monitor. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/);
versions follow [Semantic Versioning](https://semver.org/). New entries are written by release-please from the
conventional commits (`feat:`, `fix:`) when a release pull request is merged.

## [0.1.1](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.1.0...v0.1.1) (2026-12-01)


### Fixed

* Extensions no longer waits seconds for the toolkit scan ([#9](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/9)) ([9175117](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/917511725fd61b93860a174c1d9c6c8c0fbeb8b8))

## [0.1.0] — first public release

### Added
- **Agents:** every Claude Code session as a live card (status in Claude Code's own words, permission mode, model,
  branch, what it is doing now, context left) with its sub-agents as tiles, each joined by its own line; several busy
  sessions side by side; compaction, permission prompts and failed turns shown live (optional hook).
- **Usage:** tokens by day, project, session, agent type and model; plan limits exactly like `/usage`
  (optional statusline helper); API-equivalent $ only when you ask for it.
- **Analysis:** run-out forecast, where the week went, model mix, rhythm, delegation, outcomes, friction and
  **Your Claude Code stats** (`/stats`).
- **Sessions:** history with filters and search, replay, archive; **Extensions:** MCP servers, skills, plugins, hooks.
- Chat with a session from the dashboard through a local, token-protected bridge (never bypass-permissions).
- Bell with what is new since you last looked, browser and optional desktop notifications, ⌘K command palette,
  light and dim themes, installable app window.
- Local only: `127.0.0.1`, Host / Origin guard, `~/.claude` read-only, secrets redacted before anything is stored.
