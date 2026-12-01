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
record() { # state message [version]
  printf '{"state":"%s","at":%s000,"message":"%s","version":"%s"}\n' "$1" "$(date +%s)" "$(clean "$2")" "$(clean "${3:-}")" > "$OUT.tmp" && mv "$OUT.tmp" "$OUT"
}
version() { sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' package.json | head -n 1; }
fail() { record failed "$1" "$(version)"; echo "update: $1" >&2; exit 1; }

record running "Updating" "$(version)"
branch=$(git rev-parse --abbrev-ref HEAD 2>/dev/null) || fail "not a git checkout"
[ "$branch" = main ] || fail "you are on branch $branch - switch to main first"
[ -z "$(git status --porcelain --untracked-files=no)" ] || fail "you have local changes - commit or stash them first"
git pull --ff-only --quiet || fail "git pull failed - run it in a terminal to see why"
sh start.sh --no-helpers </dev/null || fail "start.sh failed - see ~/.agents-view/update.log"
record ok "Updated" "$(version)"
echo "update: done ($(version))"
