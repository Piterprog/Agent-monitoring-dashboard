# Agent Monitor

A local live dashboard for [Claude Code](https://docs.claude.com/en/docs/claude-code): every session, its agents and sub-agents, who needs you, cost and limits, history, a chat with any session, and Claude Code's own config (settings, memory, agents and skills, hooks, MCP servers, plugins) — each change shown and confirmed first. It runs in Docker on **http://localhost:7420**, localhost only.

```sh
npx @piterprog/agents-view            # install or start
npx @piterprog/agents-view@latest     # update to the newest release
npx @piterprog/agents-view stop       # stop it (your history is kept)
```

You need Docker (Docker Desktop on macOS), Claude Code (run it once first) and Node.js 18 or newer. macOS and Linux; on Windows run it inside WSL.

**What it does.** It puts `start.sh` and the small host helpers in `~/.agents-view/app` and runs `start.sh`. That downloads the released image from `ghcr.io/piterprog/agent-monitoring-dashboard` and starts it with your `~/.claude` mounted **read-only**. Nothing is built on your computer. It also offers the optional Claude Code helpers (it shows the exact `settings.json` change and asks first) and starts the chat helper on `127.0.0.1:7421`. The options of `start.sh` work here too: `--port N`, `--no-helpers`, `--no-bridge` and `--notify`.

The dashboard's **Update now** button updates an npm install through npm.

Do you prefer git? `git clone https://github.com/Piterprog/Agent-monitoring-dashboard && cd Agent-monitoring-dashboard && sh start.sh` runs the same dashboard. Use one of the two ways at a time: both run the same container.

Full documentation, screenshots and security notes: https://github.com/Piterprog/Agent-monitoring-dashboard
