#!/bin/sh
# Start (or restart) the Agent Monitor chat bridge in the background. POSIX sh.
#   sh helper/bridge.sh            start, or restart if it is already running
#   sh helper/bridge.sh stop       stop it
#   add --force to restart / stop even while a chat is running (that chat is cut off)
# Env: AV_BRIDGE_PORT (7421), AV_BRIDGE_HOST (127.0.0.1; native Linux Docker: the docker bridge address, see README)
set -e
DIR="$HOME/.agents-view"; PIDF="$DIR/bridge.pid"; LOG="$DIR/bridge.log"
PORT="${AV_BRIDGE_PORT:-7421}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ACTION=start; FORCE=0
for a in "$@"; do
  case "$a" in
    stop) ACTION=stop ;;
    --force) FORCE=1 ;;
    *) echo "usage: sh helper/bridge.sh [stop] [--force]"; exit 2 ;;
  esac
done
mkdir -p "$DIR"

# native Linux Docker: the container reaches the host only on the Docker bridge address (host.docker.internal → docker0),
# never on 127.0.0.1. Listen there by itself — still host-only, still token-protected. WSL / macOS keep 127.0.0.1.
if [ -z "${AV_BRIDGE_HOST:-}" ] && [ "$(uname -s 2>/dev/null)" = Linux ] && ! grep -qi microsoft /proc/version 2>/dev/null; then
  d0=$(ip -4 -o addr show docker0 2>/dev/null | awk '{print $4}' | cut -d/ -f1 | head -n 1)
  if [ -n "$d0" ]; then
    AV_BRIDGE_HOST="$d0"; export AV_BRIDGE_HOST
    [ "$ACTION" = start ] && echo "chat bridge: Linux — listening on the Docker bridge address $d0 so the dashboard container can reach it"
  fi
fi

# the pid in the file is ours only if that process still runs bridge.mjs (pids get reused)
pid=""
if [ -f "$PIDF" ]; then
  pid=$(cat "$PIDF" 2>/dev/null || true)
  case "$pid" in ''|*[!0-9]*) pid="" ;; esac
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
    args=$(ps -p "$pid" -o args= 2>/dev/null || true)
    [ -z "$args" ] && [ -r "/proc/$pid/cmdline" ] && args=$(tr '\000' ' ' < "/proc/$pid/cmdline" 2>/dev/null || true)
    if [ -n "$args" ] && ! printf '%s' "$args" | grep -q 'bridge\.mjs'; then pid=""; fi
  else
    pid=""
  fi
fi

if [ -n "$pid" ]; then
  # a restart cuts off a running chat: refuse unless --force
  if [ "$FORCE" != 1 ] && command -v node >/dev/null 2>&1 && [ -f "$DIR/bridge.token" ]; then
    running=$(AV_T="$(cat "$DIR/bridge.token")" AV_P="$PORT" AV_H="${AV_BRIDGE_HOST:-127.0.0.1}" node -e '
      fetch(`http://${process.env.AV_H}:${process.env.AV_P}/health`, { headers: { authorization: `Bearer ${process.env.AV_T}` }, signal: AbortSignal.timeout(2000) })
        .then(r => r.json()).then(d => console.log((d.running || []).length + (d.handing || []).length)).catch(() => console.log(0))' 2>/dev/null || echo 0)
    if [ "${running:-0}" != 0 ]; then
      echo "chat bridge: $running chat(s) still running or being handed over — not touching it. Wait for them to finish, or add --force."
      exit 1
    fi
  fi
  kill "$pid" 2>/dev/null || true
  i=0; while kill -0 "$pid" 2>/dev/null && [ $i -lt 20 ]; do sleep 0.1 2>/dev/null || sleep 1; i=$((i + 1)); done
fi
rm -f "$PIDF"
if [ "$ACTION" = stop ]; then echo "chat bridge stopped"; exit 0; fi

command -v claude >/dev/null 2>&1 || { echo "chat bridge: the claude CLI is not in PATH — install Claude Code first (the dashboard works without the chat)"; exit 1; }
command -v node >/dev/null 2>&1 || { echo "chat bridge: node not found — install Node.js 18 or newer (the dashboard works without the chat)"; exit 1; }
major=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
[ "$major" -ge 18 ] 2>/dev/null || { echo "chat bridge: Node.js $major is too old — 18 or newer is needed"; exit 1; }

nohup node "$HERE/bridge.mjs" >>"$LOG" 2>&1 </dev/null &
pid=$!
echo "$pid" > "$PIDF"
# it exits at once when the port is taken or the address is refused: say so instead of "running"
sleep 1
if ! kill -0 "$pid" 2>/dev/null; then
  rm -f "$PIDF"
  echo "chat bridge did not start:"
  tail -n 3 "$LOG" 2>/dev/null | sed 's/^/  /'
  if tail -n 3 "$LOG" 2>/dev/null | grep -q 'already in use'; then
    echo "  Which program holds it: lsof -nP -iTCP:$PORT -sTCP:LISTEN"
  fi
  exit 1
fi
echo "chat bridge running (${AV_BRIDGE_HOST:-127.0.0.1}:$PORT, log: $LOG)"

# Where this runs, for the dashboard's hints (~/.agents-view/host.json, read-only in the container): the OS, Docker Desktop
# or Docker on Linux itself, an active firewall and the exact rule that lets the container reach this helper.
case "$(uname -s 2>/dev/null)" in
  Darwin) HOST_OS=mac; HOST_DOCKER=desktop ;;
  Linux)
    if grep -qi microsoft /proc/version 2>/dev/null; then HOST_OS=wsl; HOST_DOCKER=desktop
    else
      HOST_OS=linux; HOST_DOCKER=native
      case "$(docker context show 2>/dev/null)" in desktop-linux) HOST_DOCKER=desktop ;; esac
    fi ;;
  *) HOST_OS=""; HOST_DOCKER="" ;;
esac
FW=""; FW_CMD=""; SEEN=""
if [ "$HOST_OS" = linux ] && [ "$HOST_DOCKER" = native ]; then
  if command -v ufw >/dev/null 2>&1 && systemctl is-active --quiet ufw 2>/dev/null && grep -q '^ENABLED=yes' /etc/ufw/ufw.conf 2>/dev/null; then FW=ufw
  elif command -v firewall-cmd >/dev/null 2>&1 && systemctl is-active --quiet firewalld 2>/dev/null; then FW=firewalld; fi
fi
# native Linux only (macOS / Docker Desktop reach 127.0.0.1 and are left exactly as they were): can the dashboard container
# reach it? Ask from inside the container (any HTTP answer, even 401, means reachable)
if [ "$HOST_OS" = linux ] && [ "$HOST_DOCKER" = native ] && command -v docker >/dev/null 2>&1 && [ -n "$(docker ps -q --filter 'name=^agents-view$' 2>/dev/null)" ]; then
  SEEN=$(docker exec agents-view node -e '
    fetch(`http://host.docker.internal:${process.argv[1]}/health`, { signal: AbortSignal.timeout(3000) })
      .then(() => console.log("ok")).catch(e => console.log(e.name === "TimeoutError" ? "timeout" : "refused"))' "$PORT" 2>/dev/null || echo unknown)
  net=$(docker inspect agents-view -f '{{range .NetworkSettings.Networks}}{{.NetworkID}} {{end}}' 2>/dev/null | awk '{print $1}')
  SUB=$(docker network inspect "$net" -f '{{range .IPAM.Config}}{{.Subnet}} {{end}}' 2>/dev/null | awk '{print $1}')
fi
case "${SUB:-}" in *[!0-9./]*|'') SUB=172.16.0.0/12 ;; esac
case "$FW" in
  ufw) FW_CMD="sudo ufw allow from $SUB to ${d0:-172.17.0.1} port $PORT proto tcp" ;;
  firewalld) FW_CMD="sudo firewall-cmd --permanent --zone=trusted --add-source=$SUB && sudo firewall-cmd --reload" ;;
esac
case "$SEEN" in
  ok) echo "  the dashboard container reaches it ✓" ;;
  timeout)
    echo "  ✗ the dashboard container cannot reach it: something on this computer drops the connection from Docker."
    if [ -n "$FW_CMD" ]; then echo "    $FW is on. Allow it once:  $FW_CMD"
    else echo "    A firewall? ufw: sudo ufw allow from $SUB to ${d0:-172.17.0.1} port $PORT proto tcp"; fi
    echo "    Then reload the dashboard page. More: README → Linux." ;;
esac
if [ -n "$HOST_OS" ]; then
  reach=""; case "$SEEN" in ok) reach=',"reachable":true' ;; timeout|refused) reach=',"reachable":false' ;; esac
  fw=""; [ -n "$FW" ] && fw=",\"firewall\":\"$FW\",\"firewallCmd\":\"$FW_CMD\""
  printf '{"os":"%s","docker":"%s","bridgeAddr":"%s","bridgePort":%s%s%s,"at":%s000}\n' "$HOST_OS" "$HOST_DOCKER" "${AV_BRIDGE_HOST:-127.0.0.1}" "$PORT" "$fw" "$reach" "$(date +%s)" > "$DIR/host.json.tmp" && mv "$DIR/host.json.tmp" "$DIR/host.json"
fi
