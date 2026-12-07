#!/bin/sh
# Start Agent Monitor: checks what it needs, builds and runs the Docker container on http://localhost:7420,
# offers the optional Claude Code helpers once and starts the chat bridge. POSIX sh (Linux).
# Options: sh start.sh --help
set -e
cd "$(dirname "$0")"

usage() {
  cat <<'USAGE'
Usage: sh start.sh [options]

  --port N        publish the dashboard on 127.0.0.1:N instead of 7420 (remembered in .env)
  --no-helpers    do not offer the Claude Code helpers (limits + live permission mode)
  --no-bridge     do not start the chat bridge (the dashboard works without it; no chat)
  --notify        also start native desktop notifications (sh helper/notify.sh start)
  -h, --help      show this help

Without options: builds and starts the dashboard on http://localhost:7420, offers the helpers once
and starts the chat bridge.
USAGE
}

# how you started it, for the hints: installed with npx @piterprog/agents-view (~/.agents-view/app has a .npm file) or a git clone
SELF="sh start.sh"; [ -f .npm ] && SELF="npx @piterprog/agents-view"

die() { printf '\n✗ %s\n' "$1" >&2; shift; for l in "$@"; do printf '  %s\n' "$l" >&2; done; exit 1; }

# the port: --port, else the one remembered in .env, else 7420
PORT=""
[ -f .env ] && PORT=$(sed -n 's/^AV_PORT=\([0-9]*\)$/\1/p' .env | head -n 1)
HELPERS=1; BRIDGE=1; NOTIFY=0; SET_PORT=""
while [ $# -gt 0 ]; do
  case "$1" in
    -h|--help) usage; exit 0 ;;
    --port) shift; SET_PORT="${1:-}" ;;
    --port=*) SET_PORT="${1#--port=}" ;;
    --no-helpers) HELPERS=0 ;;
    --no-bridge) BRIDGE=0 ;;
    --notify) NOTIFY=1 ;;
    *) die "Unknown option: $1" "See: $SELF --help" ;;
  esac
  shift
done
if [ -n "$SET_PORT" ]; then
  case "$SET_PORT" in ''|*[!0-9]*) die "--port needs a number, for example: $SELF --port 7430" ;; esac
  [ "$SET_PORT" -ge 1024 ] && [ "$SET_PORT" -le 65535 ] || die "--port needs a number from 1024 to 65535."
  PORT=$SET_PORT
fi
[ -n "$PORT" ] || PORT=7420
URL="http://localhost:$PORT"
CLAUDE_DIR="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
OS=$(uname -s 2>/dev/null || echo unknown)
WSL=0; grep -qi microsoft /proc/version 2>/dev/null && WSL=1

# --- running as root (sudo) would read root's ~/.claude, not yours
if [ "$(id -u)" = 0 ] && [ -n "$SUDO_USER" ]; then
  die "Do not run $SELF with sudo." \
      "It would look for Claude Code data in $HOME instead of your home folder." \
      "Linux: let your user run Docker instead: sudo usermod -aG docker $SUDO_USER (then log out and in)."
fi

# --- Claude Code data
[ -d "$CLAUDE_DIR" ] || die "Claude Code data folder not found: $CLAUDE_DIR" \
  "Install Claude Code and run it once (https://docs.claude.com/en/docs/claude-code), then start again." \
  "Using another folder? Set CLAUDE_CONFIG_DIR before running start.sh."
if [ ! -f "$HOME/.claude.json" ]; then
  if [ -n "$CLAUDE_CONFIG_DIR" ] && [ -f "$CLAUDE_CONFIG_DIR/.claude.json" ]; then
    die "$HOME/.claude.json not found (with CLAUDE_CONFIG_DIR it is $CLAUDE_CONFIG_DIR/.claude.json)." \
        "docker-compose.yml mounts \${HOME}/.claude.json — point that mount at $CLAUDE_CONFIG_DIR/.claude.json, or link it:" \
        "ln -s \"$CLAUDE_CONFIG_DIR/.claude.json\" \"$HOME/.claude.json\""
  fi
  die "$HOME/.claude.json not found — run Claude Code once first (it creates this file)."
fi

# --- Docker
if ! command -v docker >/dev/null 2>&1; then
  if [ "$OS" = Darwin ]; then die "Docker is not installed." "Install Docker Desktop (https://www.docker.com/products/docker-desktop/)."; fi
  die "Docker is not installed." "Install Docker Engine and the compose plugin (https://docs.docker.com/engine/install/)."
fi
if ! err=$(docker info 2>&1 >/dev/null); then
  case "$err" in
    *"permission denied"*|*"Permission denied"*)
      die "Docker is installed, but your user may not use it." \
          "Linux: sudo usermod -aG docker \$USER, then log out and in (do not run $SELF with sudo)." ;;
    *)
      if [ "$OS" = Darwin ]; then
        die "Docker is not running." "Start Docker Desktop (open -a Docker), wait until it says it is running, then try again."
      elif [ "$WSL" = 1 ]; then
        die "Docker is not running." "Start Docker Desktop on Windows and enable WSL integration for this distro (Settings → Resources → WSL integration)."
      else
        die "Docker is not running." "Linux: sudo systemctl start docker (or start Docker Desktop)."
      fi ;;
  esac
fi
docker compose version >/dev/null 2>&1 || die "Docker Compose v2 (the \"docker compose\" command) is missing." \
  "Docker Desktop includes it. Linux: install the docker-compose-plugin package." \
  "The old docker-compose v1 cannot read this project's docker-compose.yml."

# --- the port (published on 127.0.0.1 only)
ours=$(docker ps -q --filter "name=^agents-view$" 2>/dev/null || true)
if [ -z "$ours" ]; then
  busy=0
  if command -v curl >/dev/null 2>&1; then
    rc=0; curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$PORT/" || rc=$?
    [ "$rc" != 7 ] && busy=1   # 7 = connection refused = the port is free
  elif command -v nc >/dev/null 2>&1; then
    nc -z 127.0.0.1 "$PORT" >/dev/null 2>&1 && busy=1
  fi
  if [ "$busy" = 1 ]; then
    if [ "$OS" = Darwin ]; then how="lsof -nP -iTCP:$PORT -sTCP:LISTEN"; else how="ss -ltnp 'sport = :$PORT'  (or: lsof -nP -iTCP:$PORT -sTCP:LISTEN)"; fi
    die "Port $PORT is already in use by another program." "See which one: $how" \
        "Stop it, or use another port: $SELF --port 7430"
  fi
fi

# the folder the helpers write to; created here so it belongs to you, not to root
mkdir -p "$HOME/.agents-view"

# remember the port for later `docker compose` runs (compose reads .env next to docker-compose.yml)
if [ "$PORT" != 7420 ] || grep -q '^AV_PORT=' .env 2>/dev/null; then
  { grep -v '^AV_PORT=' .env 2>/dev/null || true; echo "AV_PORT=$PORT"; } > .env.tmp && mv .env.tmp .env
fi
export AV_PORT=$PORT

# an npm install runs the released image (no build: section): docker compose downloads it
if grep -q '^ *build:' docker-compose.yml; then
  echo "Building and starting Agent Monitor on $URL (the first build takes a few minutes)…"
else
  echo "Downloading and starting Agent Monitor on ${URL}…"
fi
if ! docker compose up -d --build; then
  if [ "$OS" = Darwin ]; then die "docker compose failed — see the messages above." "Docker Desktop: make sure your home folder is shared (Settings → Resources → File sharing)."; fi
  die "docker compose failed — see the messages above."
fi

# wait until the dashboard answers, and say where it is before asking anything
if command -v curl >/dev/null 2>&1; then
  i=0
  until curl -fs -o /dev/null --max-time 2 "http://127.0.0.1:$PORT/api/health"; do
    i=$((i + 1))
    if [ $i -ge 30 ]; then
      echo ""
      echo "Agent Monitor does not answer yet. See what it says: docker compose logs --tail=50 agents-view"
      exit 1
    fi
    sleep 1
  done
  echo ""
  echo "Agent Monitor is running: $URL"
else
  echo ""
  echo "Agent Monitor is starting on $URL"
fi

# Claude Code helpers (limits + live permission mode): offered once, only in an interactive terminal
SETTINGS="$CLAUDE_DIR/settings.json"
# helpers already enabled: refresh their copies in ~/.agents-view/bin (an update ships new ones; settings stay as they are)
if grep -q agents-view-hook "$SETTINGS" 2>/dev/null && [ -d "$HOME/.agents-view/bin" ]; then
  for f in agents-view-hook.sh agents-view-statusline.sh; do cp "helper/$f" "$HOME/.agents-view/bin/$f" 2>/dev/null && chmod 755 "$HOME/.agents-view/bin/$f" 2>/dev/null || true; done
fi

if [ "$HELPERS" = 1 ] && [ -t 0 ] && ! grep -q agents-view-hook "$SETTINGS" 2>/dev/null && [ ! -f "$HOME/.agents-view/.helpers-declined" ]; then
  echo ""
  echo "Show subscription limits and each session's permission mode (auto mode, plan …) live in the dashboard?"
  sh helper/install.sh || true
elif [ "$HELPERS" = 1 ] && grep -q agents-view-hook "$SETTINGS" 2>/dev/null; then
  # an older install misses something newer versions need (a hook event, the 600 s timeout of the prompt hook):
  # the installer shows the exact change and asks; without a terminal, say how
  rc=0; sh helper/install.sh --check >/dev/null 2>&1 || rc=$?
  if [ "$rc" = 3 ]; then
    echo ""
    if [ -t 0 ]; then echo "Your Agent Monitor helpers need a small update in $SETTINGS:"; sh helper/install.sh || true
    else echo "  Your Agent Monitor helpers need a small update in $SETTINGS — run: sh $(pwd)/helper/install.sh"; fi
  fi
fi

# chat with sessions from the dashboard: a tiny helper that runs your own `claude` CLI (localhost only, token)
if [ "$BRIDGE" = 1 ]; then
  sh helper/bridge.sh || echo "  (the dashboard works without the chat bridge; start it later with: sh $(pwd)/helper/bridge.sh)"
  if [ "$OS" = Linux ] && [ "$WSL" = 0 ]; then
    echo "  Linux: if the chat still says the helper is not running, see README → Linux (firewall, user id)."
  fi
fi
# alerts for stuck / long-waiting agents while no dashboard tab is open: optional (--notify starts them)
if [ "$NOTIFY" = 1 ]; then
  AV_URL="http://127.0.0.1:$PORT" sh helper/notify.sh start || true
elif ! sh helper/notify.sh status >/dev/null 2>&1; then
  echo "  Optional: native alerts for stuck or long-waiting agents, also with the dashboard tab closed: $SELF --notify"
fi

echo ""
echo "Open $URL — Settings → Connections shows what is connected and how to turn the rest on."
