# Security

Agent Monitor runs only on your own computer: the dashboard listens on `127.0.0.1:7420`, the optional chat bridge on
`127.0.0.1:7421` (token required, browsers refused), and the container reads `~/.claude` read-only. Claude Code's
own files (settings, memory, agents and skills, hooks, MCP servers, plugins) are changed only by the bridge on your
computer, one change at a time after you confirm it in the UI: a file it writes itself is kept in
`~/.agents-view/backups/` first; MCP servers and plugins are changed by Claude Code's own `claude mcp` / `claude plugin`.
See README → Privacy for exactly what is read, stored and written.

## Reporting a vulnerability

Please **do not open a public issue**. Report it privately through
[GitHub Security Advisories](https://github.com/Piterprog/Agent-monitoring-dashboard/security/advisories/new).
Include what an attacker could do, how to reproduce it, and the version (git commit) you tested. You will get an
answer within a week.

Especially welcome: anything that lets a web page or another machine reach the dashboard or the bridge, anything that
writes to `~/.claude` without your confirmation (or writes more than you confirmed), and any secret that survives redaction into the dashboard's database or UI.
