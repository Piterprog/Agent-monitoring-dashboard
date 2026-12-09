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

# a stand-in chat helper (scripts/demo/fake-bridge.mjs): /health (current, answering on) and the Claude Code screen's reads
# of the made-up home. It runs nothing — the pictures never start a chat.
echo demo > "$TMP/token"
BPORT=${AV_DEMO_BRIDGE_PORT:-7439}
npm run build >/dev/null
node scripts/demo/make-demo.mjs "$TMP/home" >/dev/null
H=$TMP/home
AV_V=$(node -p 'require("./package.json").version') BPORT=$BPORT node scripts/demo/fake-bridge.mjs "$H" &
FAKE=$!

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
# one cloud session started from the dashboard (the stand-in helper answers it): Chats → Cloud
api POST /api/cloud '{"cwd":"/home/alex/projects/web-shop","task":"Upgrade the payments SDK to v5 and fix what breaks"}'
node scripts/demo/shoot.mjs "http://localhost:$PORT" "$OUT" ${2:-}
