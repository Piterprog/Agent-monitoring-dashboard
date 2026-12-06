#!/bin/sh
# Enable / disable the Agent Monitor helpers in Claude Code (one command, one confirmation):
#   • statusline helper → subscription limits (5-hour / weekly) for the dashboard
#   • hook               → the permission mode of every session (auto mode, accept edits, plan …), live
#
#   sh helper/install.sh               enable (shows the exact settings.json change and asks first)
#   sh helper/install.sh --uninstall   remove both and restore what you had
#   add --yes to skip the question (for scripts) · --check: exit 0 up to date, 3 needs an update, 4 not installed (writes nothing)
# POSIX sh; honours CLAUDE_CONFIG_DIR, keeps your own hooks and statusline.
# `command -v` is not enough: on some systems /usr/bin/python3 is only an "install the developer tools" stub
python3 -c 'import sys; sys.exit(0 if sys.version_info >= (3, 6) else 1)' >/dev/null 2>&1 || {
  echo "python3 (3.6 or newer) is required — Debian/Ubuntu: sudo apt install python3 · Fedora: sudo dnf install python3 · Arch: sudo pacman -S python"
  exit 1
}
exec python3 "$(cd "$(dirname "$0")" && pwd)/av_install.py" "$@"
