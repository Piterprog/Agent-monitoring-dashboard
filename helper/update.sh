#!/bin/sh
# Agent Monitor one-click update. Started by the bridge when you press "Update now" in the dashboard
# (or run it yourself: sh helper/update.sh). It only ever does this, in this folder:
#   on branch main with no local changes → fast-forward main to the newest release tag (vX.Y.Z) → sh start.sh
# Anything else (another branch, edited files, a move that is not a fast-forward, another update running)
# changes nothing. Progress goes to ~/.agents-view/update.json; the console is update.log (the bridge's output file).
set -u
cd "$(dirname "$0")/.." || exit 1
DIR="$HOME/.agents-view"
mkdir -p "$DIR"
OUT="$DIR/update.json"
LOCK="$DIR/update.lock"
# docker and git where a bridge started outside a login shell may not look (Docker Desktop, Homebrew)
PATH="$PATH:/usr/local/bin:/opt/homebrew/bin:/Applications/Docker.app/Contents/Resources/bin"
export PATH
# never wait for a password prompt; give up on a connection that stalls for 30 s
GIT_TERMINAL_PROMPT=0
export GIT_TERMINAL_PROMPT

# one update at a time (two tabs, or a tab and a terminal); a lock left by a killed run expires after 30 minutes
if ! mkdir "$LOCK" 2>/dev/null; then
  if [ -n "$(find "$LOCK" -maxdepth 0 -mmin +30 2>/dev/null)" ] && rmdir "$LOCK" 2>/dev/null && mkdir "$LOCK" 2>/dev/null; then :
  else echo "✗ another update is running" >&2; exit 1; fi
fi
trap 'rmdir "$LOCK" 2>/dev/null' EXIT
trap 'exit 1' INT TERM HUP

# only safe characters in the JSON (a branch name or version is user data)
clean() { printf '%s' "$1" | tr -cd 'A-Za-z0-9._/ -' | cut -c1-120; }
STEP=0
TOTAL=4
record() { # state message [version]
  printf '{"state":"%s","at":%s000,"message":"%s","version":"%s","step":%s,"total":%s}\n' "$1" "$(date +%s)" "$(clean "$2")" "$(clean "${3:-}")" "$STEP" "$TOTAL" > "$OUT.tmp" && mv "$OUT.tmp" "$OUT"
}
version() { sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' package.json | head -n 1; }
# a step the dashboard shows as the progress bar, and a line in the console log
step() { STEP=$1; echo "▸ $2"; record running "$2" "$(version)"; }
fail() { record failed "$1" "$(version)"; echo "✗ $1" >&2; exit 1; }

step 1 "Checking"
branch=$(git rev-parse --abbrev-ref HEAD 2>/dev/null) || fail "not a git checkout"
[ "$branch" = main ] || fail "you are on branch $branch - switch to main first"
[ -z "$(git status --porcelain --untracked-files=no)" ] || fail "you have local changes - commit or stash them first"

step 2 "Downloading the new version"
git -c http.lowSpeedLimit=1000 -c http.lowSpeedTime=30 fetch --tags origin || fail "could not download from GitHub - check the network"
# the newest release, not whatever is on main after it
tag=$(git tag -l 'v*' --sort=-v:refname | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | head -n 1)
[ -n "$tag" ] || fail "no release tag found"
echo "release: $tag"
git merge --ff-only "$tag" || fail "your main has commits that are not in $tag - update it by hand"

step 3 "Building and restarting"
sh start.sh --no-helpers </dev/null || fail "start.sh failed - see the console above"
STEP=$TOTAL
record ok "Installed" "$(version)"
echo "✓ Installed v$(version)"
