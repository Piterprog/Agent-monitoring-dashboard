"""Agent Monitor helper installer — see install.sh. Plain python3, no dependencies."""
import json, os, shlex, shutil, sys, tempfile, time

HERE = os.path.dirname(os.path.abspath(__file__))
HOME = os.path.expanduser("~")
CLAUDE = os.environ.get("CLAUDE_CONFIG_DIR") or os.path.join(HOME, ".claude")
SETTINGS = os.path.join(CLAUDE, "settings.json")
STATE = os.environ.get("AV_STATE_DIR") or os.path.join(HOME, ".agents-view")
BIN = os.path.join(STATE, "bin")
PREV = os.path.join(STATE, "previous-statusline.json")
# PreToolUse / UserPromptSubmit / SessionStart: the permission mode; the rest: live signals (what a prompt asks, a failed turn, compaction, session end)
# seconds Claude Code lets the hook run: a held permission prompt waits for the dashboard up to 570 s (terminal) or 3540 s (background)
HOOK_TIMEOUT = {"PermissionRequest": 3600}
HOOK_EVENTS = {"PreToolUse": "*", "UserPromptSubmit": None, "SessionStart": None, "PermissionRequest": "*", "StopFailure": None, "PreCompact": None, "PostCompact": None, "SessionEnd": None}
MARK_HOOK, MARK_LINE = "agents-view-hook", "agents-view-statusline"


SNAP = os.path.join(STATE, "settings.before-install.json")  # exact text before the last install, for --uninstall


def fail(msg):
    print(msg)
    sys.exit(1)


def read_text():
    """settings.json as text, or None when there is no such file."""
    if not os.path.exists(SETTINGS):
        return None
    with open(SETTINGS, encoding="utf-8") as f:
        return f.read()


def load():
    txt = read_text()
    if txt is None or not txt.strip():
        return {}
    try:
        d = json.loads(txt)
    except ValueError as e:
        fail(f"{SETTINGS} is not valid JSON ({e}). Fix it first — nothing was changed.")
    if not isinstance(d, dict):
        fail(f"{SETTINGS} does not hold a JSON object — nothing was changed.")
    if "hooks" in d and not isinstance(d["hooks"], dict):
        fail(f'"hooks" in {SETTINGS} is not an object — nothing was changed.')
    return d


def style(txt):
    """indent and final newline of the existing file, so a rewrite looks like the original"""
    indent = 2
    for line in (txt or "").splitlines()[1:]:
        lead = line[: len(line) - len(line.lstrip())]
        if lead:
            indent = "\t" if lead.startswith("\t") else len(lead)
            break
    return indent, (txt is None or txt.endswith("\n"))


def write_raw(txt):
    """write text to settings.json (through a dotfiles symlink), atomically, keeping its permissions"""
    os.makedirs(CLAUDE, exist_ok=True)
    real = os.path.realpath(SETTINGS)  # a dotfiles symlink stays a symlink: write the file it points to
    if os.path.exists(real):
        shutil.copy2(real, SETTINGS + ".agents-view-backup-" + time.strftime("%Y%m%d-%H%M%S"))
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(real), prefix=".settings.")
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(txt)
    if os.path.exists(real):
        shutil.copymode(real, tmp)  # keep the original permissions
    else:
        os.chmod(tmp, 0o644)
    os.replace(tmp, real)


def save(d, orig_txt):
    indent, nl = style(orig_txt)
    write_raw(json.dumps(d, indent=indent, ensure_ascii=False) + ("\n" if nl else ""))


def confirm(question, yes):
    if yes:
        return True
    try:
        with open("/dev/tty") as tty, open("/dev/tty", "w") as out:
            out.write(question + " [y/N] "); out.flush()
            return tty.readline().strip().lower() in ("y", "yes")
    except OSError:
        print("No terminal to ask — run again with --yes to apply.")
        return None  # could not ask: not a "no"


def has_ours(entry, mark):
    return mark in json.dumps(entry)


def install(yes, check=False):
    orig = read_text()
    d = load()
    installed = MARK_HOOK in json.dumps(d.get("hooks", {}))
    before = json.dumps(d, sort_keys=True)
    hook_cmd = "sh " + shlex.quote(os.path.join(BIN, "agents-view-hook.sh"))
    line_cmd = "sh " + shlex.quote(os.path.join(BIN, "agents-view-statusline.sh"))
    changes = []

    cur = d.get("statusLine")
    if not (cur and MARK_LINE in json.dumps(cur)):
        prev_cmd = cur.get("command") if isinstance(cur, dict) else None
        new = dict(cur) if isinstance(cur, dict) else {"type": "command"}
        new["type"] = "command"
        new["command"] = (f"AV_WRAPPED_STATUSLINE={shlex.quote(prev_cmd)} " if prev_cmd else "") + line_cmd
        changes.append(("statusLine", cur, new))
        d["statusLine"] = new

    hooks = d.setdefault("hooks", {})
    for ev, matcher in HOOK_EVENTS.items():
        groups = hooks.setdefault(ev, [])
        ours = [g for g in groups if has_ours(g, MARK_HOOK)]
        if ours:
            # an older install: the permission-prompt hook had no timeout (it may hold a prompt for 570 s)
            for g in ours:
                for x in (g.get("hooks") if isinstance(g, dict) and isinstance(g.get("hooks"), list) else []):
                    if ev in HOOK_TIMEOUT and isinstance(x, dict) and MARK_HOOK in json.dumps(x) and x.get("timeout") != HOOK_TIMEOUT[ev]:
                        old = dict(x); x["timeout"] = HOOK_TIMEOUT[ev]
                        changes.append((f"hooks.{ev}", old, x))
            continue
        g = {"hooks": [{"type": "command", "command": hook_cmd, **({"timeout": HOOK_TIMEOUT[ev]} if ev in HOOK_TIMEOUT else {})}]}
        if matcher:
            g = {"matcher": matcher, **g}
        groups.append(g)
        changes.append((f"hooks.{ev}", None, g))

    if check:
        # nothing written: 0 = up to date, 3 = an older install misses something, 4 = not installed
        return 0 if json.dumps(d, sort_keys=True) == before else (3 if installed else 4)
    if json.dumps(d, sort_keys=True) == before:
        copy_helpers()  # an update ships new helper scripts: settings already point at these copies
        print("Agent Monitor helpers are already enabled — settings unchanged, helper scripts refreshed.")
        return 0
    print(f"File: {SETTINGS}")
    for k, old, new in changes:
        if old is not None:
            print(f"- {k}: {json.dumps(old)}")
        print(f"+ {k}: {json.dumps(new)}")
    print("\nThis adds: subscription limits (statusline), and a local hook for each session's permission mode, what a permission prompt asks, failed turns, compaction and session end. While answering prompts from the dashboard is on (the default; Settings → Connections turns it off), the hook also holds a short terminal prompt for Allow / Deny there, and stops a scheduled task you stop there.")
    print("Your own statusline and hooks keep working. A backup of settings.json is made first.")
    answer = confirm("\nApply this change?", yes)
    if not answer:
        if answer is False:  # a real "no": start.sh will not ask again
            os.makedirs(STATE, exist_ok=True)
            open(os.path.join(STATE, ".helpers-declined"), "w").close()
        print("Nothing changed. Enable later with: sh helper/install.sh")
        return 0
    copy_helpers()
    if isinstance(cur, dict) and MARK_LINE not in json.dumps(cur):
        with open(PREV, "w", encoding="utf-8") as f:
            json.dump(cur, f)
    elif cur is None and os.path.exists(PREV):
        os.remove(PREV)
    with open(SNAP, "w", encoding="utf-8") as f:
        json.dump({"existed": orig is not None, "text": orig or ""}, f)
    save(d, orig)
    try: os.remove(os.path.join(STATE, ".helpers-declined"))
    except OSError: pass
    print("Enabled. The dashboard shows limits and modes from the next Claude Code action. Undo: sh helper/install.sh --uninstall")
    return 0


def copy_helpers():
    """the hook and statusline scripts settings.json runs, copied out of the repo (it may move or be deleted)"""
    os.makedirs(BIN, exist_ok=True)
    for f in ("agents-view-statusline.sh", "agents-view-hook.sh"):
        shutil.copy2(os.path.join(HERE, f), os.path.join(BIN, f))
        os.chmod(os.path.join(BIN, f), 0o755)


def snapshot():
    try:
        with open(SNAP, encoding="utf-8") as f:
            s = json.load(f)
        txt = s["text"]
        return s["existed"], txt, (json.loads(txt) if txt.strip() else {})
    except (OSError, ValueError, KeyError, TypeError):
        return None


def uninstall(yes):
    if not os.path.exists(SETTINGS):
        print("Nothing to remove.")
        return 0
    orig = read_text()
    d = load()
    before = json.dumps(d, sort_keys=True)
    if MARK_LINE in json.dumps(d.get("statusLine")):
        prev = None
        if os.path.exists(PREV):
            with open(PREV, encoding="utf-8") as f:
                prev = json.load(f)
        if prev:
            d["statusLine"] = prev
        else:
            d.pop("statusLine", None)
    hooks = d.get("hooks")
    if isinstance(hooks, dict):
        for ev in list(hooks):
            if not isinstance(hooks[ev], list):
                continue
            hooks[ev] = [g for g in hooks[ev] if not has_ours(g, MARK_HOOK)]
            if not hooks[ev]:
                del hooks[ev]
        if not hooks:
            del d["hooks"]
    if json.dumps(d, sort_keys=True) == before:
        print("Agent Monitor helpers are not enabled — nothing changed.")
        return 0
    if not confirm(f"Remove the Agent Monitor statusline and hook from {SETTINGS}?", yes):
        print("Nothing changed.")
        return 0
    snap = snapshot()
    if snap and snap[2] == d:
        # nothing else changed since the install: put back the exact bytes (or no file, if there was none)
        existed, txt, _ = snap
        if existed:
            write_raw(txt)
        else:
            real = os.path.realpath(SETTINGS)
            shutil.copy2(real, SETTINGS + ".agents-view-backup-" + time.strftime("%Y%m%d-%H%M%S"))
            os.remove(real)
    else:
        save(d, orig)
    for f in (PREV, SNAP):
        if os.path.exists(f):
            os.remove(f)
    print("Removed. Your previous statusline and hooks are as they were.")
    return 0


if __name__ == "__main__":
    args = sys.argv[1:]
    yes = "--yes" in args or os.environ.get("AV_YES") == "1"
    sys.exit(uninstall(yes) if "--uninstall" in args else install(yes, check="--check" in args))
