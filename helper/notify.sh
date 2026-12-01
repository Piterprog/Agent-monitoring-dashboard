#!/bin/sh
# Agent Monitor host notifier: native notifications for stuck / waiting-too-long agents, also when no dashboard tab is open.
# Optional; nothing leaves this computer (it only reads http://127.0.0.1:7420). POSIX sh.
#   sh helper/notify.sh start     start it in the background (restarts it if it already runs)
#   sh helper/notify.sh stop      stop it
#   sh helper/notify.sh status    running or not (exit 0 / 1)
# Env: AV_URL (http://127.0.0.1:7420), AV_NOTIFY_INTERVAL_MS (10000)
set -e
DIR="$HOME/.agents-view"; PIDF="$DIR/notify.pid"; LOG="$DIR/notify.log"
HERE="$(cd "$(dirname "$0")" && pwd)"
case "${1:-}" in
  start|stop|status) ACTION="$1" ;;
  *) echo "usage: sh helper/notify.sh start|stop|status"; exit 2 ;;
esac
mkdir -p "$DIR"

# the pid in the file is ours only if that process still runs notify.mjs (pids get reused)
pid=""
if [ -f "$PIDF" ]; then
  pid=$(cat "$PIDF" 2>/dev/null || true)
  case "$pid" in ''|*[!0-9]*) pid="" ;; esac
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
    args=$(ps -p "$pid" -o args= 2>/dev/null || true)
    [ -z "$args" ] && [ -r "/proc/$pid/cmdline" ] && args=$(tr '\000' ' ' < "/proc/$pid/cmdline" 2>/dev/null || true)
    if [ -n "$args" ] && ! printf '%s' "$args" | grep -q 'notify\.mjs'; then pid=""; fi
  else
    pid=""
  fi
fi

if [ "$ACTION" = status ]; then
  if [ -n "$pid" ]; then echo "notifier running (pid $pid, log: $LOG)"; exit 0; fi
  echo "notifier not running — start it with: sh helper/notify.sh start"; exit 1
fi

if [ -n "$pid" ]; then
  kill "$pid" 2>/dev/null || true
  i=0; while kill -0 "$pid" 2>/dev/null && [ $i -lt 20 ]; do sleep 0.1 2>/dev/null || sleep 1; i=$((i + 1)); done
fi
rm -f "$PIDF"
if [ "$ACTION" = stop ]; then echo "notifier stopped"; exit 0; fi

command -v node >/dev/null 2>&1 || { echo "notifier: node not found — install Node.js 18 or newer"; exit 1; }
major=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
[ "$major" -ge 18 ] 2>/dev/null || { echo "notifier: Node.js $major is too old — 18 or newer is needed"; exit 1; }
if [ "$(uname -s 2>/dev/null)" != Darwin ] && ! command -v notify-send >/dev/null 2>&1; then
  echo "notifier: notify-send not found — alerts go to $LOG only (Debian/Ubuntu: sudo apt install libnotify-bin)"
fi

nohup node "$HERE/notify.mjs" >>"$LOG" 2>&1 </dev/null &
pid=$!
echo "$pid" > "$PIDF"
sleep 1
if ! kill -0 "$pid" 2>/dev/null; then
  rm -f "$PIDF"
  echo "notifier did not start:"
  tail -n 3 "$LOG" 2>/dev/null | sed 's/^/  /'
  exit 1
fi
echo "notifier running (pid $pid, log: $LOG)"
if [ "$(uname -s 2>/dev/null)" = Darwin ]; then echo "  the system asks once whether Script Editor may show notifications"; fi
