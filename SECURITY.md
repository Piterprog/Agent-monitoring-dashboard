# Security

Agent Monitor runs only on your own computer: the dashboard listens on `127.0.0.1:7420`, the optional chat bridge on
`127.0.0.1:7421` (token required, browsers refused), and the container reads `~/.claude` read-only. See README →
Privacy for exactly what is read and stored.

## Reporting a vulnerability

Please **do not open a public issue**. Report it privately through
[GitHub Security Advisories](https://github.com/Piterprog/Agent-monitoring-dashboard/security/advisories/new).
Include what an attacker could do, how to reproduce it, and the version (git commit) you tested. You will get an
answer within a week.

Especially welcome: anything that lets a web page or another machine reach the dashboard or the bridge, anything that
writes to `~/.claude`, and any secret that survives redaction into the dashboard's database or UI.
