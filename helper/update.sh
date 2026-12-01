#!/bin/sh
# Agent Monitor one-click update. Started by the chat bridge when you press "Update now" in the dashboard
# (or run it yourself: sh helper/update.sh). It only ever does this, in this folder:
#   on branch main with no local changes → git pull --ff-only → sh start.sh --no-helpers
# Anything else (another branch, edited files, a pull that is not a fast-forward) changes nothing.
# The outcome goes to ~/.agents-view/update.json, which the dashboard shows after it restarts.
set -u
cd "$(dirname "$0")/.." || exit 1
DIR="$HOME/.agents-view"
mkdir -p "$DIR"
OUT="$DIR/update.json"

# only safe characters in the JSON (a branch name or version is user data)
clean() { printf '%s' "$1" | tr -cd 'A-Za-z0-9._/ -' | cut -c1-120; }
STEP=0
TOTAL=4
record() { # state message [version]
  printf '{"state":"%s","at":%s000,"message":"%s","version":"%s","step":%s,"total":%s}\n' "$1" "$(date +%s)" "$(clean "$2")" "$(clean "${3:-}")" "$STEP" "$TOTAL" > "$OUT.tmp" && mv "$OUT.tmp" "$OUT"
}
# a step the dashboard shows as the progress bar, and a line in the console log
step() { STEP=$1; echo "▸ $2"; record running "$2" "$(version)"; }
version() { sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' package.json | head -n 1; }
fail() { record failed "$1" "$(version)"; echo "✗ $1" >&2; exit 1; }

step 1 "Checking"
branch=$(git rev-parse --abbrev-ref HEAD 2>/dev/null) || fail "not a git checkout"
[ "$branch" = main ] || fail "you are on branch $branch - switch to main first"
[ -z "$(git status --porcelain --untracked-files=no)" ] || fail "you have local changes - commit or stash them first"
step 2 "Downloading the new version"
git pull --ff-only || fail "git pull failed - run it in a terminal to see why"
step 3 "Building and restarting"
sh start.sh --no-helpers </dev/null || fail "start.sh failed - see ~/.agents-view/update.log"
STEP=$TOTAL
record ok "Installed" "$(version)"
echo "✓ Installed v$(version)"
