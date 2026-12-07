#!/bin/sh
# Re-takes the README screenshots on made-up data: builds, writes a demo Claude Code home, runs the server on it
# (port 7431, its own database) and shoots every view with headless Chrome at 2x. Your own ~/.claude is not read.
#
#   sh scripts/demo/screenshots.sh [out-dir] [names]   (default: docs/screenshots, every shot; names: agents,chats,…)
#   AV_DEMO_PORT=7441 sh scripts/demo/screenshots.sh   (when 7431 is taken)
set -eu
cd "$(dirname "$0")/../.."
REPO=$PWD
OUT=${1:-docs/screenshots}
PORT=${AV_DEMO_PORT:-7431}
TMP=$(mktemp -d)
trap 'kill $PID 2>/dev/null || true; kill $FAKE 2>/dev/null || true; rm -rf "$TMP"' EXIT

# a stand-in chat helper that only answers /health (current, answering on): the chat box shows as it does for you.
# It runs nothing — the pictures never start a chat.
echo demo > "$TMP/token"
BPORT=7439
AV_V=$(node -p 'require("./package.json").version') BPORT=$BPORT node -e '
  require("http").createServer((q, r) => { r.setHeader("content-type", "application/json");
    r.end(q.url === "/health" ? JSON.stringify({ ok: true, running: [], version: process.env.AV_V, approvals: true }) : JSON.stringify({ paths: [] })); })
    .listen(+process.env.BPORT, "127.0.0.1")' &
FAKE=$!

npm run build >/dev/null
node scripts/demo/make-demo.mjs "$TMP/home" >/dev/null
H=$TMP/home

serve() { # $1 = Claude dir
  (cd server && AV_CLAUDE_DIR=$1 AV_CLAUDE_JSON=$H/claude.json AV_LIMITS_FILE=$H/agents-view/limits.json AV_DATA_DIR=$TMP/data \
    AV_PORT=$PORT AV_BRIDGE_URL=http://127.0.0.1:$BPORT AV_BRIDGE_TOKEN_FILE=$TMP/token AV_WEB_DIR=$REPO/web/dist exec npx tsx src/index.ts) >"$TMP/server.log" 2>&1 &
  PID=$!
  i=0; until curl -sf "http://127.0.0.1:$PORT/api/settings" >/dev/null; do i=$((i+1)); [ $i -lt 60 ] || { cat "$TMP/server.log"; exit 1; }; sleep 0.5; done
}
api() { curl -sf -X "$1" -H 'content-type: application/json' -d "$3" "http://127.0.0.1:$PORT$2" >/dev/null; }

# first an empty home: name and a 30-day retention go in before any history is read (or pruned)
mkdir -p "$TMP/empty"
serve "$TMP/empty"
api POST /api/profile '{"name":"Alex"}'
api PATCH /api/settings '{"retentionDays":30,"planConfirmed":true}'
kill $PID; wait $PID 2>/dev/null || true

serve "$H/claude"
sleep 4 # first ingest
node scripts/demo/shoot.mjs "http://localhost:$PORT" "$OUT" ${2:-}
