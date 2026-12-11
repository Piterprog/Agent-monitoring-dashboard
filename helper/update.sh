#!/bin/sh
# Agent Monitor one-click update. Started by the bridge when you press "Update now" in the dashboard
# (or run it yourself: sh helper/update.sh). It only ever does this, in this folder:
#   no local changes and Docker answers → fetch → switch to main if on another branch or a detached HEAD
#   (that branch is kept as it is; a missing main is made at the release tag) → fast-forward main to the
#   newest release tag (vX.Y.Z) → sh start.sh
# An install made with `npx @piterprog/agents-view` (~/.agents-view/app, no git, a .npm file) asks npm for the newest release
# and runs `npx @piterprog/agents-view@<that version> start`.
# Anything else (edited files, Docker that needs sudo, a move that is not a fast-forward, another update running)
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
command -v docker >/dev/null 2>&1 || fail "docker not found - install Docker first"
docker_ok() {
  docker info >/dev/null 2>&1 && return 0
  echo "  Docker does not answer for this user. On Linux: sudo usermod -aG docker \$USER, log out and in, then update again." >&2
  echo "  Otherwise start Docker (Docker Desktop) and try again." >&2
  fail "docker is not running or needs sudo - see the console"
}

# installed with npx @piterprog/agents-view (~/.agents-view/app, the .npm file): the newest release comes from npm, not git
# (the marker decides, never git: a home folder kept in git would otherwise look like a checkout from here)
if [ -f .npm ]; then
  docker_ok
  { command -v npm && command -v npx; } >/dev/null 2>&1 || fail "npm not found - install Node.js, or update with: npx @piterprog/agents-view@latest"
  step 2 "Downloading the new version"
  latest=$(npm view @piterprog/agents-view version 2>/dev/null | tr -cd '0-9.')
  case "$latest" in [0-9]*.[0-9]*.[0-9]*) ;; *) fail "could not ask npm for the newest version - check the network" ;; esac
  echo "release: v$latest"
  if [ "$latest" = "$(version)" ]; then
    STEP=$TOTAL; record ok "Installed" "$(version)"; echo "✓ v$latest is already the newest"; exit 0
  fi
  step 3 "Building and restarting"
  # the new package copies itself over this folder (each file by rename: this script keeps reading its own copy) and runs start.sh
  npx -y "@piterprog/agents-view@$latest" start --no-helpers </dev/null || fail "npx @piterprog/agents-view@$latest failed - see the console above"
  STEP=$TOTAL
  record ok "Installed" "$(version)"
  echo "✓ Installed v$(version)"
  exit 0
fi

git rev-parse --git-dir >/dev/null 2>&1 || fail "not a git checkout - install with git clone (see the README)"
# your edits are never stashed or thrown away: an update with local changes stops here
[ -z "$(git status --porcelain --untracked-files=no)" ] || fail "you have local changes - commit or stash them first"
docker_ok

step 2 "Downloading the new version"
# --force: release tags are made only upstream (release-please); after a history rewrite there they point elsewhere,
# and a plain fetch refuses to move them ("would clobber existing tag")
git -c http.lowSpeedLimit=1000 -c http.lowSpeedTime=30 fetch --tags --force origin || fail "could not download from GitHub - check the network"
# the newest release, not whatever is on main after it
tag=$(git tag -l 'v*' --sort=-v:refname | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | head -n 1)
[ -n "$tag" ] || fail "no release tag found"
echo "release: $tag"
# updates go to main: another branch (or a detached HEAD) is left as it is and main is checked out
branch=$(git rev-parse --abbrev-ref HEAD 2>/dev/null)
if [ "$branch" != main ]; then
  if git show-ref --verify --quiet refs/heads/main; then git checkout -q main || fail "could not switch to main"
  else git checkout -q -b main "$tag" && git branch -q --set-upstream-to=origin/main main || fail "could not make main"; fi
  [ "$branch" = HEAD ] && branch="a detached HEAD"
  echo "switched from $branch to main"
fi
if git merge-base HEAD "$tag" >/dev/null 2>&1; then
  git merge --ff-only "$tag" || fail "your main has commits that are not in $tag - update it by hand"
else
  # no common commit at all: the project's history was rewritten upstream (e.g. a privacy clean-up). Nothing is thrown
  # away: the old main stays as a branch (with any commits of yours on it), and main starts again at the release
  keep="backup/main-before-history-rewrite-$(date +%Y%m%d-%H%M%S)"
  git branch "$keep" HEAD || fail "could not keep your old main as a branch"
  git reset -q --hard "$tag" || fail "could not move main to $tag"
  echo "the project's history was rewritten on GitHub: main now starts at $tag; your old main is kept as $keep"
fi

step 3 "Building and restarting"
sh start.sh --no-helpers </dev/null || fail "start.sh failed - see the console above"
STEP=$TOTAL
record ok "Installed" "$(version)"
echo "✓ Installed v$(version)"
