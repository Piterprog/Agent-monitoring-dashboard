#!/usr/bin/env node
// Agent Monitor bridge — runs on this computer (outside Docker). It lets the dashboard send a message to a Claude Code session (an existing one, or a new one in a folder of yours) with
// your own `claude` CLI, and ("Update now") run helper/update.sh in this checkout, and list the folders of your home for New session — nothing else. Listens on 127.0.0.1
// only, requires a secret token and refuses any request from a browser.
import { readSettings, writeSettings, memoryFiles, readMemory, writeMemory, mcpServers, mcpAdd, mcpRemove, pluginList, pluginAction, marketplaceAction, defsList, defRead, defWrite, defDelete, readHooks, writeHooks } from './claudeconfig.mjs';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync, execFile } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HOME = os.homedir();
const DIR = path.join(HOME, '.agents-view');
const TOKEN_FILE = path.join(DIR, 'bridge.token');
const CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR || path.join(HOME, '.claude');
const PORT = Number(process.env.AV_BRIDGE_PORT || 7421);
// 127.0.0.1 by default. Native Linux Docker reaches the host only through the docker bridge address
// (e.g. AV_BRIDGE_HOST=172.17.0.1): still a host-only address, still token-protected. Never a wildcard.
const HOST = process.env.AV_BRIDGE_HOST || '127.0.0.1';
const CLAUDE = process.env.AV_CLAUDE_BIN || 'claude';
// ask = like the terminal: every action that needs approval is sent to the dashboard as a question
/** how long an Allow / Deny question may wait unanswered before the run is stopped */
const ORPHAN_MS = Number(process.env.AV_BRIDGE_ORPHAN_MS || 4 * 3600_000);
// the session's own mode (auto / plan) can be reused; bypassPermissions is never offered
const MODES = { ask: 'manual', edits: 'acceptEdits', auto: 'auto', plan: 'plan' };
/** `claude --effort` levels; none = the session's own default */
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
/** pictures with a message (pasted screenshots): what Claude reads, at most 5, 5 MB each (as base64) */
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const badImages = v => v !== undefined && (!Array.isArray(v) || v.length > 5 || v.some(i => !i || !IMAGE_TYPES.includes(i.mediaType) || typeof i.data !== 'string' || !i.data || i.data.length > 7_000_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(i.data)));
/** the user message: plain text, or the pictures first and then the text */
export const userContent = b => (b.images?.length ? [...b.images.map(i => ({ type: 'image', source: { type: 'base64', media_type: i.mediaType, data: i.data } })), { type: 'text', text: b.message }] : b.message);

export function loadToken(dir = DIR) {
  const f = path.join(dir, 'bridge.token');
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(24).toString('hex') + '\n', { mode: 0o600 });
  return fs.readFileSync(f, 'utf8').trim();
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Claude Code's project folder name for a cwd. */
export const encodeCwd = cwd => cwd.replace(/[^a-zA-Z0-9]/g, '-');

/** A folder inside your home, not Claude Code's or the dashboard's own. `session`: a new session's folder — also not your whole home,
 *  a hidden folder (~/.ssh, a repo's .git) or ~/Library (another app's data). Null when fine. */
export function folderError(cwd, home = HOME, session = false) {
  let st; try { st = fs.statSync(cwd); } catch { return 'session folder no longer exists'; }
  if (!st.isDirectory()) return 'not a folder';
  let real, realHome;
  try { real = fs.realpathSync(cwd); realHome = fs.realpathSync(home); } catch { return 'session folder no longer exists'; }
  const rel = path.relative(realHome, real);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return 'folder outside your home';
  const top = rel.split(path.sep)[0];
  if (top === '.claude' || top === '.agents-view') return 'not a project folder';
  if (session) {
    if (rel === '') return 'home folder';
    if (top === 'Library' || rel.split(path.sep).some(x => x.startsWith('.'))) return 'not a project folder';
  }
  return null;
}

/** Has Claude Code's trust dialog been accepted in exactly this folder (`~/.claude.json` → projects[folder].hasTrustDialogAccepted),
 *  or did you trust it from the dashboard before (`own`)? Headless `claude -p` shows no trust dialog: it runs the folder's own
 *  hooks and MCP servers at once, so the bridge asks instead. Only that one flag is read; nothing else of the file is kept. */
export function folderTrusted(cwd, claudeJson, own = []) {
  let real; try { real = fs.realpathSync(cwd); } catch { return false; }
  if (own.includes(real)) return true;
  try { return JSON.parse(fs.readFileSync(claudeJson, 'utf8'))?.projects?.[real]?.hasTrustDialogAccepted === true; } catch { return false; }
}

const TRUSTED = 'trusted-folders.json';
/** The empty tree: what a repository with no commit yet is compared with. */
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const DIFF_CAP = 400_000;
/** git, read-only and without anything the repository itself could make it run: no fsmonitor, no external diff or textconv,
 *  no clean / process filters (their names come from the repo's own config and are emptied), no pager, no prompts, no index lock. */
function gitRun(cwd, args, extra = [], ceiling = '') {
  return new Promise(resolve => {
    execFile('git', ['-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '-c', 'diff.external=', '-c', 'core.quotePath=false', '-c', 'submodule.recurse=false', '-c', 'diff.ignoreSubmodules=all', '-c', 'status.submoduleSummary=false', ...extra, ...args], {
      cwd, timeout: 8000, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8',
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: process.env.HOME ?? '', ...(ceiling ? { GIT_CEILING_DIRECTORIES: ceiling } : {}), GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', LC_ALL: 'C', GIT_CONFIG_NOSYSTEM: '1' },
    }, (err, stdout, stderr) => resolve({ ok: !err, out: stdout ?? '', err: String(stderr ?? err?.message ?? '') }));
  });
}

/** What git shows as changed in a session's folder, for the side panel: each file with its status and +/- counts, and the diff
 *  against HEAD (cut at DIFF_CAP). New files are listed without their content. Nothing is written. */
export async function gitChanges(cwd, home = HOME) {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd) || cwd.includes('\0')) return { error: 'bad folder' };
  const bad = folderError(cwd, home);
  if (bad) return { error: bad };
  const dir = fs.realpathSync(cwd);
  let realHome; try { realHome = fs.realpathSync(home); } catch { realHome = home; }
  if (dir === realHome) return { error: 'your home folder is not a project folder' };
  // git never looks above home for a repository; one whose top is home itself (dotfiles) is refused: it would list everything
  const git = (args, extra = []) => gitRun(dir, args, extra, realHome);
  const top = await git(['rev-parse', '--show-toplevel']);
  if (!top.ok) return { error: 'not a git repository' };
  let root; try { root = fs.realpathSync(top.out.trim()); } catch { return { error: 'not a git repository' }; }
  if (root === realHome || !root.startsWith(realHome + path.sep)) return { error: 'the repository is not a project folder inside your home' };
  // a filter's command comes from the repo's config: empty every one, so diff and status only read files
  const cfg = await git(['config', '--get-regexp', '^filter\\..*\\.(clean|smudge|process|required)$']);
  const off = [...new Set(cfg.out.split('\n').map(l => l.match(/^filter\.(.+)\.(?:clean|smudge|process|required) /)?.[1]).filter(Boolean))]
    .flatMap(n => ['-c', `filter.${n}.clean=`, '-c', `filter.${n}.smudge=`, '-c', `filter.${n}.process=`, '-c', `filter.${n}.required=false`]);
  const head = await git(['rev-parse', '--verify', '--quiet', 'HEAD']);
  const base = head.ok ? 'HEAD' : EMPTY_TREE;
  const [branch, status, numstat, diff] = await Promise.all([
    git(['rev-parse', '--abbrev-ref', 'HEAD']),
    git(['status', '--porcelain=v1', '-z', '--untracked-files=normal', '--ignore-submodules=all'], off),
    git(['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--ignore-submodules=all', '-M', '--numstat', '-z', base, '--'], off),
    git(['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--ignore-submodules=all', '-M', base, '--'], off),
  ]);
  if (!status.ok) return { error: 'git status failed' };
  const counts = new Map();
  // -z numstat: "a\tr\tpath\0", or for a rename "a\tr\t\0old\0new\0"
  const parts = numstat.out.split('\0');
  for (let i = 0; i < parts.length; i++) {
    const m = parts[i].match(/^(\d+|-)\t(\d+|-)\t(.*)$/s);
    if (!m) continue;
    let p = m[3];
    if (p === '') { p = parts[i + 2] ?? ''; i += 2; }
    counts.set(p, { added: m[1] === '-' ? null : Number(m[1]), removed: m[2] === '-' ? null : Number(m[2]) });
  }
  const files = [];
  const st = status.out.split('\0');
  for (let i = 0; i < st.length; i++) {
    const e = st[i];
    if (e.length < 4) continue;
    const x = e[0], y = e[1], p = e.slice(3);
    let from;
    if (x === 'R' || x === 'C' || y === 'R' || y === 'C') { from = st[i + 1]; i++; }
    const code = x === '?' ? '?' : x === 'R' || y === 'R' ? 'R' : x === 'A' ? 'A' : x === 'D' || y === 'D' ? 'D' : x === 'U' || y === 'U' ? 'U' : 'M';
    const c = counts.get(p);
    files.push({ path: p, status: code, ...(from ? { from } : {}), staged: x !== ' ' && x !== '?', ...(c ? c : {}) });
    if (files.length >= 1000) break;
  }
  const text = diff.out;
  // cut between lines: a half line would read as a wrong change
  const cut = text.length > DIFF_CAP ? text.slice(0, text.lastIndexOf('\n', DIFF_CAP) + 1) : text;
  return {
    root: top.out.trim(), branch: branch.ok ? branch.out.trim() : null, files,
    diff: cut, truncated: text.length > DIFF_CAP || files.length >= 1000,
  };
}

/** Allow / Deny for a terminal session's permission prompt (agents-view-hook.sh waits for it): only for the prompt the hook says
 *  is waiting now (same random id, not past its time). One answer, never a rule or a mode; written privately for the hook to use up. */
export function permissionAnswer(b, stateDir = DIR, now = Date.now()) {
  if (!b || typeof b.sessionId !== 'string' || !/^[0-9A-Za-z-]{8,64}$/.test(b.sessionId)) return { code: 400, error: 'bad sessionId' };
  if (typeof b.id !== 'string' || !/^[0-9a-f]{32}$/.test(b.id)) return { code: 400, error: 'bad id' };
  if (typeof b.allow !== 'boolean') return { code: 400, error: 'bad answer' };
  // picks for a question (AskUserQuestion), in question order: plain text only, and only with an answer (a skip carries none)
  if (b.answers !== undefined && (!b.allow || !Array.isArray(b.answers) || b.answers.length > 4 || b.answers.some(a => typeof a !== 'string' || a.length > 1000))) return { code: 400, error: 'bad answers' };
  let ask;
  try { ask = JSON.parse(fs.readFileSync(path.join(stateDir, 'hooks', `${b.sessionId}.json`), 'utf8'))?.ask; } catch { /* none */ }
  if (!ask || ask.id !== b.id || !(Number(ask.until) > now)) return { code: 409, error: 'that prompt is no longer waiting - answer it in the terminal' };
  const dir = path.join(stateDir, 'decisions');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = path.join(dir, `.${b.sessionId}.${process.pid}`);
  fs.writeFileSync(tmp, JSON.stringify({ id: b.id, behavior: b.allow ? 'allow' : 'deny', ...(b.answers ? { answers: b.answers } : {}) }), { mode: 0o600 });
  fs.renameSync(tmp, path.join(dir, `${b.sessionId}.json`));
  return { code: 200 };
}

/** Answering terminal prompts and questions from the dashboard is on by default: a start turns it on unless you turned it off
 *  (approvals.off). */
export function approvalsDefault(stateDir = DIR) {
  try {
    if (fs.existsSync(path.join(stateDir, 'approvals.on')) || fs.existsSync(path.join(stateDir, 'approvals.off'))) return;
    fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(stateDir, 'approvals.on'), '', { mode: 0o600 });
  } catch { /* it stays off */ }
}

/** Stop a scheduled task (CronCreate job or /loop) at its next run: written privately to stops/<session>.json, which the hook
 *  reads when that task's prompt arrives (it tells Claude to delete the task, and skips a run after that). Kept 8 days at most
 *  (a recurring job ends on its own after 7). The task lives inside the Claude Code process: nothing can reach it sooner. */
export function stopSchedule(b, stateDir = DIR, now = Date.now()) {
  if (!b || typeof b.sessionId !== 'string' || !UUID.test(b.sessionId)) return { code: 400, error: 'bad sessionId' };
  if (typeof b.id !== 'string' || !/^[0-9A-Za-z_-]{1,40}$/.test(b.id)) return { code: 400, error: 'bad id' };
  if (b.via !== 'cron' && b.via !== 'loop') return { code: 400, error: 'bad kind' };
  if (typeof b.prompt !== 'string' || !b.prompt.trim() || b.prompt.length > 20000) return { code: 400, error: 'bad prompt' };
  const dir = path.join(stateDir, 'stops'), f = path.join(dir, `${b.sessionId}.json`);
  let tasks = [];
  try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if (Array.isArray(j?.tasks)) tasks = j.tasks.filter(t => t && typeof t === 'object' && t.id !== b.id && Number(t.until) > now); } catch { /* none yet */ }
  tasks.push({ id: b.id, via: b.via, prompt: b.prompt.slice(0, 2000), at: now, until: now + 8 * 86400000 });
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = path.join(dir, `.${b.sessionId}.${process.pid}`);
  fs.writeFileSync(tmp, JSON.stringify({ tasks }), { mode: 0o600 });
  fs.renameSync(tmp, f);
  return { code: 200 };
}

/** Linux: a process's start time in clock ticks since boot (/proc/<pid>/stat field 22), the way Claude Code writes procStart
 *  there (macOS has no /proc: it writes ps's lstart). The command name in field 2 may hold spaces and ")", so count after the last ")". */
export function procTicks(pid, read = f => fs.readFileSync(f, 'utf8')) {
  try {
    const s = read(`/proc/${pid}/stat`);
    const ticks = s.slice(s.lastIndexOf(')') + 2).split(' ')[19];
    return /^\d+$/.test(ticks ?? '') ? ticks : undefined;
  } catch { return undefined; }
}
/** start time + command line of a process, from ps (UTC, C locale: the way Claude Code writes procStart on macOS), plus its
 *  start in clock ticks on Linux; null when it is gone */
function psInfo(pid) {
  const r = spawnSync('ps', ['-p', String(pid), '-o', 'lstart=', '-o', 'args='], { encoding: 'utf8', env: { ...process.env, TZ: 'UTC', LC_ALL: 'C' }, timeout: 3000 });
  const out = (r.stdout || '').replace(/\n+$/, '');
  if (r.status !== 0 || !out.trim()) return null;
  const ticks = procTicks(pid);
  return { start: out.slice(0, 24).trim(), args: out.slice(24).trim(), ...(ticks ? { ticks } : {}) };
}
/** the program is Claude Code itself (claude, by any path) or node running its CLI — not a word in some argument (~/.claude/…) */
const isClaude = args => {
  const [exe = '', arg1 = ''] = String(args).trim().split(/\s+/);
  const base = x => x.split('/').pop();
  return base(exe) === 'claude' || (/^(node|bun)$/.test(base(exe)) && (base(arg1) === 'claude' || /\/@anthropic-ai\/claude-code\/cli\.m?js$/.test(arg1)));
};
const sameStart = (a, b) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();

/** Stop session: Ctrl+C (SIGINT) for a session open in a terminal or running in the background — Claude Code ends it as usual
 *  and it can be resumed later. Only the process Claude Code's own registry lists for that session, only while that same process
 *  (same start time, a claude command line) still runs: a reused pid is never signalled. Nothing else is ever killed. */
export function stopTerminal(b, { claudeDir = CLAUDE_DIR, ps = psInfo, kill = (pid, sig) => process.kill(pid, sig) } = {}) {
  if (!b || typeof b.sessionId !== 'string' || !UUID.test(b.sessionId)) return { code: 400, error: 'bad sessionId' };
  let names = [];
  try { names = fs.readdirSync(path.join(claudeDir, 'sessions')).filter(n => /^\d+\.json$/.test(n)); } catch { /* none */ }
  const entries = [];
  for (const n of names) {
    try {
      const e = JSON.parse(fs.readFileSync(path.join(claudeDir, 'sessions', n), 'utf8'));
      if (e?.sessionId === b.sessionId && Number.isInteger(e.pid) && e.pid > 1 && e.pid === Number(n.slice(0, -5)) && ['interactive', 'bg'].includes(e.kind)
        && (b.pid === undefined || e.pid === b.pid)) entries.push(e); // a pid given: that process only (Write into this session)
    } catch { /* half-written */ }
  }
  if (!entries.length) return { code: 404, error: 'that session is not open in a terminal' };
  const e = entries.sort((x, y) => (Number(y.updatedAt) || 0) - (Number(x.updatedAt) || 0))[0];
  const p = ps(e.pid);
  if (!p) return { code: 409, error: 'that session has already ended' };
  if (!isClaude(p.args)) return { code: 409, error: 'that process is not Claude Code any more' };
  // the same process only: its start time must match the one Claude Code wrote (none to compare → never signalled).
  // macOS: ps's lstart ("Sun Dec  6 06:04:08 2026"); Linux: clock ticks since boot ("169489", /proc/<pid>/stat)
  const same = typeof e.procStart === 'string' && (/^\d+$/.test(e.procStart) ? !!p.ticks && e.procStart === p.ticks
    : /^[A-Z][a-z]{2} [A-Z][a-z]{2} /.test(e.procStart) && sameStart(e.procStart, p.start));
  if (!same) return { code: 409, error: 'that process is not Claude Code any more' };
  try { kill(e.pid, 'SIGINT'); } catch (err) { return { code: 409, error: `could not stop it: ${err.message}` }; }
  return { code: 200 };
}

/** first words that run anything (a shell, an interpreter, root, deletion): never allowed with any arguments from here */
const RISKY = new Set(['rm', 'rmdir', 'sudo', 'su', 'doas', 'dd', 'mkfs', 'eval', 'exec', 'sh', 'bash', 'zsh', 'fish', 'env', 'xargs', 'nohup', 'time', 'watch', 'chmod', 'chown', 'kill', 'killall', 'pkill', 'shutdown', 'reboot', 'curl', 'wget', 'ssh', 'scp', 'python', 'python3', 'node', 'deno', 'bun', 'perl', 'ruby', 'php', 'osascript', 'open', 'find', 'npx', 'bunx', 'uvx',
  // wrappers that run the command after them
  'timeout', 'gtimeout', 'nice', 'ionice', 'renice', 'command', 'builtin', 'source', '.', 'caffeinate', 'script', 'arch', 'stdbuf', 'unbuffer', 'chroot', 'sg', 'parallel', 'flock', 'setsid', 'strace', 'dtruss', 'ltrace', 'gdb', 'lldb', 'systemd-run', 'launchctl', 'crontab', 'at', 'batch',
  // other shells and interpreters
  'ksh', 'mksh', 'dash', 'csh', 'tcsh', 'ash', 'busybox', 'pwsh', 'powershell', 'nu', 'elvish', 'xonsh', 'tclsh', 'wish', 'expect', 'awk', 'gawk', 'nawk', 'mawk', 'sed', 'gsed', 'lua', 'luajit', 'Rscript', 'R', 'julia', 'irb', 'pry', 'jshell', 'groovy', 'scala', 'kotlin', 'erl', 'elixir', 'iex', 'swift', 'pipx', 'java', 'tmux', 'screen', 'vim', 'nvim', 'vi', 'emacs', 'git-shell', 'shred', 'srm']);
/** a first word that is an interpreter with a version (python3.12, node22, ruby3, perl5.36) */
const VERSIONED = /^(python|pypy|node|nodejs|ruby|perl|php|lua|bash|zsh|pwsh|tclsh|deno|bun)[0-9.]+$/;
/** a first and second word that run whatever follows */
const RISKY_SUB = new Set(['npm exec', 'npm x', 'npm explore', 'pnpm dlx', 'pnpm exec', 'pnpm x', 'yarn dlx', 'yarn exec', 'bun x', 'docker run', 'docker exec', 'docker compose', 'podman run', 'podman exec', 'git -c', 'git --config-env', 'git config', 'git submodule', 'git filter-branch', 'go run', 'cargo run', 'uv run', 'uv tool', 'poetry run', 'pdm run', 'conda run', 'mamba run', 'pixi run', 'dotnet run', 'docker-compose run', 'docker-compose exec', 'kubectl exec', 'kubectl run', 'make -f', 'gh api', 'gh extension', 'brew install', 'apt install', 'apt-get install', 'pip install', 'pip3 install']);
/** Bash(<command prefix> *): 1–4 plain words (letters, digits, . _ : @ = + / -), no shell syntax, not a risky first word */
export function allowRuleOk(rule) {
  const m = typeof rule === 'string' ? /^Bash\(([^()]{1,100}) \*\)$/.exec(rule) : null;
  if (!m) return false;
  const words = m[1].split(' ');
  return words.length <= 4 && words.every(w => /^[A-Za-z0-9._:@=+/-]+$/.test(w) && !/=.*\//.test(w)) && !RISKY.has(words[0]) && !VERSIONED.test(words[0])
    && !(words.length > 1 && RISKY_SUB.has(`${words[0]} ${words[1]}`)) && /^[A-Za-z0-9]/.test(words[0]);
}

/** A tip's "Add rule" (after you confirm in the dashboard): one allow rule into your user settings (~/.claude/settings.json,
 *  every project), the way /permissions would. Everything else in the file is kept; the file as it was is kept next to it
 *  (settings.json.agents-view.bak). A file that is not plain JSON, or an odd permissions block, is left alone. */
export function addAllowRule(b, claudeDir = CLAUDE_DIR) {
  if (!b || !allowRuleOk(b.rule)) return { code: 400, error: 'only a plain command prefix can be added from here - add it with /permissions' };
  const f = path.join(claudeDir, 'settings.json');
  let text = null, cur = {}, mode = 0o600;
  try { text = fs.readFileSync(f, 'utf8'); mode = fs.statSync(f).mode & 0o777; } catch (e) { if (e.code !== 'ENOENT') return { code: 409, error: `cannot read ${f}` }; }
  if (text !== null && text.trim()) {
    try { cur = JSON.parse(text); } catch { return { code: 409, error: 'your settings.json is not plain JSON - add the rule with /permissions' }; }
    if (!cur || typeof cur !== 'object' || Array.isArray(cur)) return { code: 409, error: 'your settings.json is not an object - add the rule with /permissions' };
  }
  const perm = cur.permissions ?? {};
  if (!perm || typeof perm !== 'object' || Array.isArray(perm) || (perm.allow !== undefined && !Array.isArray(perm.allow))) return { code: 409, error: 'the permissions block in your settings.json looks unusual - add the rule with /permissions' };
  const allow = perm.allow ?? [];
  if (allow.includes(b.rule)) return { code: 200, added: false };
  const next = { ...cur, permissions: { ...perm, allow: [...allow, b.rule] } };
  try {
    fs.mkdirSync(claudeDir, { recursive: true });
    if (text !== null) fs.writeFileSync(`${f}.agents-view.bak`, text, { mode: 0o600 });
    const tmp = `${f}.${process.pid}.agents-view.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { mode });
    fs.renameSync(tmp, f);
  } catch (e) { return { code: 500, error: `could not write ${f}: ${e.message}` }; }
  return { code: 200, added: true };
}

/** the folders you trusted from the dashboard (the bridge's own list; Claude Code's file is never written) */
export function trustedFolders(stateDir) {
  try { const a = JSON.parse(fs.readFileSync(path.join(stateDir, TRUSTED), 'utf8')); return Array.isArray(a) ? a.filter(x => typeof x === 'string') : []; } catch { return []; }
}
function rememberTrust(stateDir, real) {
  const a = trustedFolders(stateDir);
  if (a.includes(real)) return;
  try {
    fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    const f = path.join(stateDir, TRUSTED), tmp = `${f}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify([...a, real].slice(-500)), { mode: 0o600 });
    fs.renameSync(tmp, f);
  } catch { /* not remembered: the dashboard asks again next time */ }
}

/** A new session runs in the real folder that was checked, not in the name that was sent: a link in the path cannot be
 *  pointed somewhere else between the check and the start. An existing session keeps its recorded folder. */
export function realCwd(b) {
  if (!b || typeof b !== 'object' || !b.new || typeof b.cwd !== 'string') return b;
  try { return { ...b, cwd: fs.realpathSync(b.cwd) }; } catch { return b; }
}

/** The folder browser of New session: the folders inside one folder of your home (hidden ones and links that lead out
 *  are left out), its parent while that is still inside home, and which ones are git repositories. Names only, no files. */
export function listFolders(p, home = HOME) {
  const at = p || home;
  if (typeof at !== 'string' || !path.isAbsolute(at) || at.includes('\0')) return { error: 'bad path' };
  const err = folderError(at, home);
  if (err) return { error: err };
  if (folderError(at, home, true) === 'not a project folder') return { error: 'not a project folder' }; // a typed ~/.ssh or ~/Library: never listed
  const real = fs.realpathSync(at), realHome = fs.realpathSync(home);
  let entries = [];
  try { entries = fs.readdirSync(real, { withFileTypes: true }); } catch { return { error: 'cannot read that folder' }; }
  const dirs = entries
    .filter(d => !d.name.startsWith('.') && (d.isDirectory() || (d.isSymbolicLink() && folderError(path.join(real, d.name), home) === null)))
    .map(d => d.name).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  return {
    path: real, home: realHome, parent: real === realHome ? null : path.dirname(real),
    dirs: dirs.slice(0, 500).map(name => ({ name, path: path.join(real, name), git: fs.existsSync(path.join(real, name, '.git')) })),
    more: dirs.length > 500,
  };
}

/** of the recent folders the dashboard offers, those a new session could still start in (it never lists their contents) */
export function startableFolders(paths, home = HOME) {
  if (!Array.isArray(paths)) return [];
  return paths.filter(p => typeof p === 'string' && path.isAbsolute(p) && !p.includes('\0') && folderError(p, home, true) === null);
}

/** a transcript with this id in any project folder */
const transcriptExists = (claudeDir, id) => {
  try { return fs.readdirSync(path.join(claudeDir, 'projects')).some(d => fs.existsSync(path.join(claudeDir, 'projects', d, `${id}.jsonl`))); } catch { return false; }
};

export function validate(b, claudeDir = CLAUDE_DIR, home = HOME, trusted = []) {
  if (!b || typeof b !== 'object') return 'bad body';
  if (!UUID.test(b.sessionId ?? '')) return 'bad sessionId';
  if (b.name !== undefined && !nameOk(b.name)) return 'bad name';
  if (b.key !== undefined && !UUID.test(b.key)) return 'bad key';
  if (b.new !== undefined && typeof b.new !== 'boolean') return 'bad new';
  if (b.model !== undefined && !/^[a-z0-9][a-z0-9.\-[\]]{0,63}$/.test(b.model)) return 'bad model';
  if (typeof b.cwd !== 'string' || !path.isAbsolute(b.cwd) || b.cwd.includes('\0')) return 'bad cwd';
  if (b.new) {
    // a new session from the dashboard: a fresh id in a folder of yours
    if (b.fork !== undefined && b.fork !== false) return 'bad fork';
    const f = folderError(b.cwd, home, true);
    if (f) return f;
    if (b.trust !== undefined && typeof b.trust !== 'boolean') return 'bad trust';
    if (b.trust !== true && !folderTrusted(b.cwd, process.env.CLAUDE_CONFIG_DIR ? path.join(claudeDir, '.claude.json') : path.join(home, '.claude.json'), trusted)) return 'folder not trusted';
    if (transcriptExists(claudeDir, b.sessionId)) return 'session already exists';
  } else {
    if (!fs.existsSync(path.join(claudeDir, 'projects', encodeCwd(b.cwd), `${b.sessionId}.jsonl`))) return 'no such session in that folder';
    if (!fs.existsSync(b.cwd)) return 'session folder no longer exists';
  }
  if (typeof b.mode !== 'string' || !Object.hasOwn(MODES, b.mode)) return 'bad mode';
  if (b.effort !== undefined && !EFFORTS.includes(b.effort)) return 'bad effort';
  if (badImages(b.images)) return 'bad images';
  if (b.fork !== undefined && typeof b.fork !== 'boolean') return 'bad fork';
  if (typeof b.message !== 'string' || !b.message.trim() || b.message.length > 20000) return 'bad message';
  return null;
}

/** the control response for a question: Allow (with your picks when Claude asked you something, AskUserQuestion) or Deny;
 *  answers = { question text: chosen label(s) } — plain text only, at most 20 */
export function answerOf(input, b) {
  if (!b?.allow) return { behavior: 'deny', message: 'Denied by the user in Agent Monitor' };
  if (b.answers === undefined) return { behavior: 'allow', updatedInput: input ?? {} };
  const a = b.answers;
  if (!a || typeof a !== 'object' || Array.isArray(a)) return 'bad answers';
  const e = Object.entries(a);
  if (e.length > 20 || e.some(([k, v]) => typeof v !== 'string' || k.length > 2000 || v.length > 5000)) return 'bad answers';
  return { behavior: 'allow', updatedInput: { ...(input ?? {}), answers: a } };
}

/** a session name: plain text, 1–80 characters once trimmed */
const nameOk = n => typeof n === 'string' && n.length <= 200 && !/[\x00-\x1f\x7f]/.test(n) && n.trim().length >= 1 && n.trim().length <= 80 && !n.trim().startsWith('-');

/** a process that still runs (EPERM: it runs, as someone else) */
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

/** Rename (the dashboard's Rename): the line Claude Code's own /rename appends to the transcript — a custom-title — so the
 *  name shows in the dashboard, the /resume picker and the terminal title alike. Not while a reply runs here, and not while the
 *  session is open in a terminal: its process keeps its own name and writes it again (there, /rename does it). */
export function renameSession(b, { claudeDir = CLAUDE_DIR, running = new Set() } = {}) {
  if (!b || typeof b.sessionId !== 'string' || !UUID.test(b.sessionId)) return { code: 400, error: 'bad sessionId' };
  if (!nameOk(b.name)) return { code: 400, error: 'a name is 1–80 characters of plain text' };
  let file = null;
  try { for (const d of fs.readdirSync(path.join(claudeDir, 'projects'))) { const f = path.join(claudeDir, 'projects', d, `${b.sessionId}.jsonl`); if (fs.existsSync(f)) { file = f; break; } } } catch { /* none */ }
  if (!file) return { code: 404, error: 'no such session' };
  if (running.has(b.sessionId)) return { code: 409, error: 'a reply is running - rename it when it finishes' };
  let names = [];
  try { names = fs.readdirSync(path.join(claudeDir, 'sessions')).filter(n => /^\d+\.json$/.test(n)); } catch { /* none */ }
  for (const n of names) {
    try {
      const e = JSON.parse(fs.readFileSync(path.join(claudeDir, 'sessions', n), 'utf8'));
      if (e?.sessionId === b.sessionId && Number.isInteger(e.pid) && e.pid > 1 && ['interactive', 'bg'].includes(e.kind) && alive(e.pid)) return { code: 409, open: true, error: 'it is open in a terminal - type /rename there' };
    } catch { /* half-written */ }
  }
  try {
    const fd = fs.openSync(file, 'a+');
    try {
      const size = fs.fstatSync(fd).size, last = Buffer.alloc(1);
      if (size > 0) fs.readSync(fd, last, 0, 1, size - 1);
      fs.writeSync(fd, `${size > 0 && last[0] !== 10 ? '\n' : ''}${JSON.stringify({ type: 'custom-title', customTitle: b.name.trim(), sessionId: b.sessionId })}\n`);
    } finally { fs.closeSync(fd); }
  } catch (e) { return { code: 500, error: `could not rename: ${e.message}` }; }
  return { code: 200 };
}

/** run the claude CLI once (no terminal, no stdin): its exit code and what it printed */
function runCli(args, cwd, bin = CLAUDE, { timeout = 60_000, maxBuffer = 1_000_000 } = {}) {
  return new Promise(res => {
    execFile(bin, args, { cwd, env: process.env, timeout, maxBuffer }, (err, out, errOut) =>
      // never err.message: it is the whole command line, and an MCP server's -e / -H values are in it
      res({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, out: String(out ?? ''), err: String(errOut ?? '') || (err ? (err.killed ? 'claude took too long and was stopped' : `claude exited with ${typeof err.code === 'number' ? err.code : 'an error'}`) : '') }));
  });
}
/** the registry entries (~/.claude/sessions) of one session, or of the session whose id starts with `prefix` */
function registryOf(claudeDir, match) {
  let names = [];
  try { names = fs.readdirSync(path.join(claudeDir, 'sessions')).filter(n => /^\d+\.json$/.test(n)); } catch { /* none */ }
  const out = [];
  for (const n of names) {
    try { const e = JSON.parse(fs.readFileSync(path.join(claudeDir, 'sessions', n), 'utf8')); if (typeof e?.sessionId === 'string' && Number.isInteger(e.pid) && match(e.sessionId)) out.push(e); } catch { /* half-written */ }
  }
  return out;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
/** `claude --bg` prints "claude attach <8 hex>": the full id is the registry's session with that start (it lists it at once) */
/** `soft` (a new session): not listed in time still answers the short id — it is starting, and an error made people press Start again */
async function bgIdOf(r, claudeDir, waitMs, soft = false) {
  const short = /claude attach ([0-9a-f]{8})\b/.exec(r.out)?.[1];
  if (r.code !== 0 || !short) return { code: 502, error: (r.err || r.out).trim().split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 300) || 'claude did not start the session' };
  for (const end = Date.now() + waitMs; ;) {
    const e = registryOf(claudeDir, id => id.startsWith(short))[0];
    if (e) return { code: 200, sessionId: e.sessionId };
    if (Date.now() > end) return soft ? { code: 200, shortId: short } : { code: 502, error: `started (${short}), but Claude Code did not list it` };
    await sleep(200);
  }
}
const bgFlags = b => [...(b.model ? ['--model', b.model] : []), ...(b.effort ? ['--effort', b.effort] : []), ...(b.mode ? ['--permission-mode', MODES[b.mode]] : [])];

/** New session from the dashboard: a real Claude Code background session (`claude --bg`), so Claude Code lists it too
 *  (claude agents, /resume, claude attach <name>) — a `claude -p` run is hidden there. Only in a folder of yours that Claude
 *  Code itself trusts: a background session cannot show the trust dialog. The task goes after `--`, never read as a flag. */
export async function bgStart(b, { claudeDir = CLAUDE_DIR, home = HOME, run = (a, c) => runCli(a, c), waitMs = 8000 } = {}) {
  if (!b || typeof b !== 'object') return { code: 400, error: 'bad body' };
  if (typeof b.cwd !== 'string' || !path.isAbsolute(b.cwd) || b.cwd.includes('\0')) return { code: 400, error: 'bad cwd' };
  const f = folderError(b.cwd, home, true);
  if (f) return { code: 400, error: f };
  if (b.model !== undefined && !/^[a-z0-9][a-z0-9.\-[\]]{0,63}$/.test(b.model)) return { code: 400, error: 'bad model' };
  if (typeof b.mode !== 'string' || !Object.hasOwn(MODES, b.mode)) return { code: 400, error: 'bad mode' };
  if (b.effort !== undefined && !EFFORTS.includes(b.effort)) return { code: 400, error: 'bad effort' };
  if (b.name !== undefined && !nameOk(b.name)) return { code: 400, error: 'bad name' };
  if (b.remote !== undefined && typeof b.remote !== 'boolean') return { code: 400, error: 'bad remote' };
  if (typeof b.message !== 'string' || !b.message.trim() || b.message.length > 20000) return { code: 400, error: 'bad message' };
  if (!folderTrusted(b.cwd, process.env.CLAUDE_CONFIG_DIR ? path.join(claudeDir, '.claude.json') : path.join(home, '.claude.json'))) return { code: 400, error: 'folder not trusted by Claude Code' };
  const cwd = fs.realpathSync(b.cwd);
  const r = await run(['--bg', ...(b.name ? ['--name', b.name.trim()] : []), ...bgFlags(b), ...(b.remote ? ['--remote-control'] : []), '--', b.message], cwd);
  return bgIdOf(r, claudeDir, waitMs, true);
}

/** A message from the dashboard to a session, as Claude Code's own background session: an idle background session is stopped
 *  and continued under the same id (`claude --resume <id> --bg`); a closed one just continues; one open in a terminal is never
 *  touched — Claude Code continues it in a copy (`copy: true`). A busy one is refused (the dashboard queues the message). */
export async function bgMessage(b, { claudeDir = CLAUDE_DIR, run = (a, c) => runCli(a, c), stop = x => stopTerminal(x, { claudeDir }), waitMs = 15000 } = {}) {
  if (!b || typeof b.sessionId !== 'string' || !UUID.test(b.sessionId)) return { code: 400, error: 'bad sessionId' };
  if (typeof b.cwd !== 'string' || !path.isAbsolute(b.cwd) || b.cwd.includes('\0')) return { code: 400, error: 'bad cwd' };
  if (b.model !== undefined && !/^[a-z0-9][a-z0-9.\-[\]]{0,63}$/.test(b.model)) return { code: 400, error: 'bad model' };
  if (b.mode !== undefined && !Object.hasOwn(MODES, b.mode)) return { code: 400, error: 'bad mode' };
  if (b.effort !== undefined && !EFFORTS.includes(b.effort)) return { code: 400, error: 'bad effort' };
  if (b.remote !== undefined && b.remote !== true) return { code: 400, error: 'bad remote' };
  if (!(b.remote && b.message === undefined) && (typeof b.message !== 'string' || !b.message.trim() || b.message.length > 20000)) return { code: 400, error: 'bad message' };
  if (b.takeOver !== undefined && typeof b.takeOver !== 'boolean') return { code: 400, error: 'bad takeOver' };
  if (!fs.existsSync(path.join(claudeDir, 'projects', encodeCwd(b.cwd), `${b.sessionId}.jsonl`)) || !fs.existsSync(b.cwd)) return { code: 404, error: 'no such session in that folder' };
  const openNow = () => registryOf(claudeDir, id => id === b.sessionId).filter(e => e.pid > 1 && alive(e.pid));
  let open = openNow();
  const bg = open.find(e => e.kind === 'bg');
  if (open.some(e => e.status === 'busy' || e.status === 'waiting')) return { code: 409, error: 'the session is busy - wait until it is your turn' };
  // Write into this session (the person chose it): close Claude Code in its terminal (one Ctrl+C, as Stop session does —
  // only that very process) and continue the same session here, instead of a copy. Only for an idle terminal (checked above).
  const terms = open.filter(e => e.kind === 'interactive');
  if (b.takeOver === true && terms.length) {
    if (terms.length > 1 || open.some(e => e.kind !== 'interactive' && e.kind !== 'bg')) return { code: 409, error: 'the session is open in more than one terminal - close the others first' };
    const s = stop({ sessionId: b.sessionId, pid: terms[0].pid }); // the terminal, never the session's background process
    if (s.code !== 200) return { code: 409, error: s.error ?? 'could not close Claude Code in the terminal' };
    for (const end = Date.now() + waitMs; openNow().some(e => e.kind === 'interactive');) {
      if (Date.now() > end) return { code: 409, error: 'Claude Code in the terminal did not close - close it there (Ctrl+C) and send again' };
      await sleep(200);
    }
    open = openNow();
  }
  if (bg) {
    // an idle background session: stop it first, or Claude Code would start a copy
    await run(['stop', b.sessionId.slice(0, 8)], b.cwd);
    for (const end = Date.now() + waitMs; registryOf(claudeDir, id => id === b.sessionId).some(e => e.kind === 'bg' && alive(e.pid));) {
      if (Date.now() > end) return { code: 409, error: 'could not pause the background session - try again' };
      await sleep(200);
    }
  }
  // Claude Code continues a background session under its own id only once it is off its list (claude rm keeps the
  // conversation); otherwise it starts a copy. Never for one in its own worktree: rm would delete that worktree.
  const short = b.sessionId.slice(0, 8);
  let jb = null;
  try { jb = JSON.parse(fs.readFileSync(path.join(claudeDir, 'jobs', short, 'state.json'), 'utf8')); } catch { /* not a background session */ }
  // never while it is open in a terminal (an old job record of it may exist): Claude Code then continues it in a copy
  const term = open.some(e => e.kind !== 'bg');
  let removed = false;
  if (jb && !term && (jb.bgIsolation == null || jb.bgIsolation === 'none') && !b.cwd.includes(`${path.sep}.claude${path.sep}worktrees${path.sep}`)) {
    // right after a stop the process may still be exiting: rm refuses until it is gone
    for (const end = Date.now() + waitMs; !(removed = (await run(['rm', short], b.cwd)).code === 0) && Date.now() < end;) await sleep(300);
  }
  // the name it was given goes with it: once off the list, Claude Code would name it anew
  const fl = Array.isArray(jb?.respawnFlags) ? jb.respawnFlags : [];
  const nm = fl.indexOf('--name') >= 0 ? fl[fl.indexOf('--name') + 1] : jb?.nameSource && jb.nameSource !== 'auto' ? jb.name : undefined;
  const r = await run(['--resume', b.sessionId, '--bg', ...(nameOk(nm) ? ['--name', nm.trim()] : []), ...bgFlags(b), ...(b.remote ? ['--remote-control'] : []), ...(b.message === undefined ? [] : ['--', b.message])], b.cwd);
  const id = await bgIdOf(r, claudeDir, 8000);
  if (id.code === 200) return { code: 200, sessionId: id.sessionId, copy: id.sessionId !== b.sessionId };
  // rm cannot be undone: say where the session went (its conversation is kept)
  return removed || bg ? { ...id, error: `${id.error ?? 'could not start'} — the session was stopped${removed ? " and taken off Claude Code's list" : ''}; its conversation is kept: continue it with claude --resume ${b.sessionId}` } : id;
}

/** a Remote Control session id as Claude Code writes it to the registry (bridgeSessionId) */
export const REMOTE_ID = /^session_[A-Za-z0-9]{8,80}$/;
/** Remote Control (the dashboard's "Remote Control…"): continue the session as a background session connected to claude.ai
 *  (`claude --resume <id> --bg --remote-control`, no message: it waits for one, from here or the phone). Claude Code
 *  remembers it: later resumes connect again by themselves. Already connected → left alone. Open in a terminal → 409
 *  `terminal` (type /remote-control there) unless takeOver closes that idle terminal first, as Write into this session does. */
export async function bgRemote(b, { claudeDir = CLAUDE_DIR, home = HOME, run = (a, c) => runCli(a, c), stop = x => stopTerminal(x, { claudeDir }), waitMs = 15000 } = {}) {
  if (!b || typeof b.sessionId !== 'string' || !UUID.test(b.sessionId)) return { code: 400, error: 'bad sessionId' };
  if (typeof b.cwd !== 'string' || !path.isAbsolute(b.cwd) || b.cwd.includes('\0')) return { code: 400, error: 'bad cwd' };
  if (b.takeOver !== undefined && typeof b.takeOver !== 'boolean') return { code: 400, error: 'bad takeOver' };
  if (!fs.existsSync(path.join(claudeDir, 'projects', encodeCwd(b.cwd), `${b.sessionId}.jsonl`)) || !fs.existsSync(b.cwd)) return { code: 404, error: 'no such session in that folder' };
  const open = registryOf(claudeDir, id => id === b.sessionId).filter(e => e.pid > 1 && alive(e.pid));
  if (open.some(e => typeof e.bridgeSessionId === 'string' && REMOTE_ID.test(e.bridgeSessionId))) return { code: 200, sessionId: b.sessionId, already: true };
  if (open.some(e => e.status === 'busy' || e.status === 'waiting')) return { code: 409, error: 'the session is busy - wait until it is your turn' };
  if (open.some(e => e.kind === 'interactive') && b.takeOver !== true) return { code: 409, terminal: true, error: 'it is open in a terminal - type /remote-control there' };
  // an existing session (as a message to it): its folder is where Claude Code keeps it; a background session cannot ask for trust
  if (!folderTrusted(b.cwd, process.env.CLAUDE_CONFIG_DIR ? path.join(claudeDir, '.claude.json') : path.join(home, '.claude.json'))) return { code: 400, error: 'folder not trusted by Claude Code' };
  return bgMessage({ sessionId: b.sessionId, cwd: b.cwd, remote: true, ...(b.takeOver ? { takeOver: true } : {}) }, { claudeDir, run, stop, waitMs });
}

/** `claude --version` → its N.N.N */
export async function claudeVersion({ run = a => runCli(a, HOME, CLAUDE, { timeout: 20_000 }) } = {}) {
  const r = await run(['--version']);
  const v = /^\s*(\d+\.\d+\.\d+)\b/.exec(r.out)?.[1];
  return v && r.code === 0 ? { code: 200, version: v } : { code: 502, error: lastWords(r.err || r.out) || 'claude --version did not answer' };
}
let ccUpdating = false;
/** Update Claude Code (Settings → About, Tips → What's new): Claude Code's own `claude update` — it picks the way it was
 *  installed (native, npm, Homebrew). One at a time; the output without escapes (its last 30 lines), then the version. */
export async function claudeUpdate({ run = a => runCli(a, HOME, CLAUDE, { timeout: a[0] === 'update' ? 600_000 : 20_000 }) } = {}) {
  if (ccUpdating) return { code: 409, error: 'an update of Claude Code is already running' };
  ccUpdating = true;
  try {
    const r = await run(['update']);
    const text = plainText(`${r.out}\n${r.err}`).split('\n').map(l => l.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').trimEnd()).filter(l => l.trim()).slice(-30).join('\n').slice(-4000);
    const v = await claudeVersion({ run });
    return { code: 200, ok: r.code === 0, output: text, ...(v.code === 200 ? { version: v.version } : {}) };
  } finally { ccUpdating = false; }
}
/** Restart a background session on the current Claude Code (`claude respawn`): same id, same conversation, a new process.
 *  Only while it is idle — on a busy one Claude Code restarts at once and cuts the running step. A terminal session cannot
 *  be restarted from outside (its process belongs to the terminal). */
export async function respawnSession(b, { claudeDir = CLAUDE_DIR, run = a => runCli(a, HOME) } = {}) {
  if (!b || typeof b.sessionId !== 'string' || !UUID.test(b.sessionId)) return { code: 400, error: 'bad sessionId' };
  const open = registryOf(claudeDir, id => id === b.sessionId).filter(e => e.pid > 1 && alive(e.pid));
  if (!open.length) return { code: 404, error: 'it is not running' };
  if (open.some(e => e.kind !== 'bg')) return { code: 409, terminal: true, error: 'it is open in a terminal - type /exit there, then claude --resume' };
  if (open.some(e => e.status !== 'idle')) return { code: 409, error: 'it is working - restart it when it is free' };
  const r = await run(['respawn', b.sessionId.slice(0, 8)]);
  return r.code === 0 ? { code: 200 } : { code: 502, error: lastWords(r.err || r.out) || 'claude respawn failed' };
}

/** a pseudo-terminal for `claude --cloud` (it starts a cloud session only from an interactive terminal): `script` with the
 *  arguments as they are on macOS; on Linux `script -c` takes one command string, so every argument is single-quoted */
export function ptyArgv(bin, args, platform = process.platform) {
  if (platform === 'darwin' || platform === 'freebsd' || platform === 'openbsd') return ['script', ['-q', '/dev/null', bin, ...args]];
  const q = a => `'${String(a).replace(/'/g, `'\\''`)}'`;
  return ['script', ['-q', '-e', '-c', [bin, ...args].map(q).join(' '), '/dev/null']];
}
/** where `script` is missing (Alpine, a slim image): Python's pty module, the arguments passed as they are */
export function ptyArgvPython(bin, args) {
  return ['python3', ['-c', 'import pty,sys; sys.exit(pty.spawn(sys.argv[1:]) >> 8)', bin, ...args]];
}
/** run the claude CLI under a pseudo-terminal, stdin closed: its exit code and what it printed (escapes left in) */
export function runPty(args, cwd, bin = CLAUDE, { timeout = 120_000, argv: pick = ptyArgv } = {}) {
  return runPtyOnce(pick(bin, args), cwd, timeout).then(r =>
    r.missing && pick === ptyArgv ? runPtyOnce(ptyArgvPython(bin, args), cwd, timeout).then(p => p.missing ? { code: 1, out: '', err: 'no pseudo-terminal: install script (util-linux) or python3' } : p) : r);
}
function runPtyOnce([cmd, argv], cwd, timeout) {
  return new Promise(res => {
    let out = '', done = false;
    const p = spawn(cmd, argv, { cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    const t = setTimeout(() => { p.kill('SIGTERM'); }, timeout);
    const add = d => { if (out.length < 1_000_000) out += d; };
    p.stdout.on('data', add); p.stderr.on('data', add);
    const end = (code, err = '') => { if (done) return; done = true; clearTimeout(t); res({ code, out, err }); };
    p.on('error', e => { if (e.code === 'ENOENT' && !done) { done = true; clearTimeout(t); return res({ code: 1, out: '', err: '', missing: true }); } end(1, 'could not start claude'); });
    p.on('close', (code, sig) => end(code ?? 1, sig ? 'claude took too long and was stopped' : ''));
  });
}
/** a cloud session id as Claude Code prints it; its link is https://claude.ai/code/<id> */
const CLOUD_ID = /^session_[A-Za-z0-9]{8,80}$/;
const plainText = s => s.replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?<>=]*[ -\/]*[@-~]/g, '').replace(/\x1b[()][0-9A-Za-z]|\x1b[=>78]/g, '').replace(/\r/g, '');
/** what `claude --cloud` prints: "Created cloud session: <title>", "View: <link>" — only Claude Code's own link form */
export function parseCloudStart(out) {
  const t = plainText(String(out ?? ''));
  const v = /View:\s*https:\/\/claude\.ai\/code\/(session_[A-Za-z0-9]{8,80})(?=[?\s]|$)/.exec(t);
  if (!v || !CLOUD_ID.test(v[1])) return null;
  const title = (/Created cloud session:\s*([^\n]*)/.exec(t)?.[1] ?? '').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 200);
  return { id: v[1], url: `https://claude.ai/code/${v[1]}`, title };
}
const lastWords = out => plainText(String(out ?? '')).split('\n').map(l => l.replace(/[\x00-\x1f\x7f]/g, '').trim()).filter(Boolean).slice(-2).join(' ').slice(0, 300);

/** Run in the cloud (New session → Run on: Cloud): `claude --cloud <task>` in a folder of yours that Claude Code trusts — a
 *  session in Anthropic's cloud on that folder's GitHub branch (or an upload of the committed repo), seen at claude.ai/code.
 *  Nothing of it is kept on this computer: the dashboard keeps the id, link and title it answers. */
export async function cloudStart(b, { claudeDir = CLAUDE_DIR, home = HOME, pty = (a, c) => runPty(a, c) } = {}) {
  if (!b || typeof b !== 'object') return { code: 400, error: 'bad body' };
  if (typeof b.cwd !== 'string' || !path.isAbsolute(b.cwd) || b.cwd.includes('\0')) return { code: 400, error: 'bad cwd' };
  const f = folderError(b.cwd, home, true);
  if (f) return { code: 400, error: f };
  if (b.model !== undefined && !/^[a-z0-9][a-z0-9.\-[\]]{0,63}$/.test(b.model)) return { code: 400, error: 'bad model' };
  // the task is the value of --cloud: one that reads as a flag would be taken as one
  if (typeof b.task !== 'string' || !b.task.trim() || b.task.length > 20000 || b.task.trim().startsWith('-')) return { code: 400, error: 'bad task' };
  if (!folderTrusted(b.cwd, process.env.CLAUDE_CONFIG_DIR ? path.join(claudeDir, '.claude.json') : path.join(home, '.claude.json'))) return { code: 400, error: 'folder not trusted by Claude Code' };
  const r = await pty(['--cloud', b.task.trim(), ...(b.model ? ['--model', b.model] : [])], fs.realpathSync(b.cwd));
  const got = parseCloudStart(r.out);
  if (got) return { code: 200, ...got };
  return { code: 502, error: lastWords(r.out) || r.err || 'claude did not start the cloud session' };
}

/** A follow-up to a cloud session the dashboard started: `claude -p --cloud <id> --output-format json -- <message>` (queued;
 *  the reply is at its link). From its folder when that still exists, else from home. */
export async function cloudMessage(b, { home = HOME, run = (a, c) => runCli(a, c) } = {}) {
  if (!b || typeof b.id !== 'string' || !CLOUD_ID.test(b.id)) return { code: 400, error: 'bad id' };
  if (typeof b.message !== 'string' || !b.message.trim() || b.message.length > 20000) return { code: 400, error: 'bad message' };
  const cwd = typeof b.cwd === 'string' && path.isAbsolute(b.cwd) && !b.cwd.includes('\0') && folderError(b.cwd, home) === null ? b.cwd : home;
  const r = await run(['-p', '--cloud', b.id, '--output-format', 'json', '--', b.message], cwd);
  let j = null;
  try { j = JSON.parse(r.out.trim().split('\n').pop() ?? ''); } catch { /* not JSON */ }
  if (j?.ok === true) return { code: 200 };
  return { code: 502, error: (typeof j?.error === 'string' ? j.error.replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 300) : '') || lastWords(r.err || r.out) || 'claude could not send it' };
}

/** Fork (the chat's /fork, the ⋯ menu's Fork…): a new Claude Code background session that starts from the conversation so
 *  far (`claude --resume <id> --fork-session --bg`), with its own id and card; the original is left exactly as it is —
 *  never stopped, never taken off Claude Code's list. Only in a folder Claude Code itself trusts (a background session
 *  cannot ask). If Claude Code answers with the original id, it did not fork: that is an error, never shown as a fork. */
export async function bgFork(b, { claudeDir = CLAUDE_DIR, home = HOME, run = (a, c) => runCli(a, c), waitMs = 8000 } = {}) {
  if (!b || typeof b.sessionId !== 'string' || !UUID.test(b.sessionId)) return { code: 400, error: 'bad sessionId' };
  if (typeof b.cwd !== 'string' || !path.isAbsolute(b.cwd) || b.cwd.includes('\0')) return { code: 400, error: 'bad cwd' };
  if (b.model !== undefined && !/^[a-z0-9][a-z0-9.\-[\]]{0,63}$/.test(b.model)) return { code: 400, error: 'bad model' };
  if (typeof b.mode !== 'string' || !Object.hasOwn(MODES, b.mode)) return { code: 400, error: 'bad mode' };
  if (b.effort !== undefined && !EFFORTS.includes(b.effort)) return { code: 400, error: 'bad effort' };
  if (b.name !== undefined && !nameOk(b.name)) return { code: 400, error: 'bad name' };
  if (typeof b.message !== 'string' || !b.message.trim() || b.message.length > 20000) return { code: 400, error: 'bad message' };
  if (!fs.existsSync(path.join(claudeDir, 'projects', encodeCwd(b.cwd), `${b.sessionId}.jsonl`)) || !fs.existsSync(b.cwd)) return { code: 404, error: 'no such session in that folder' };
  const f = folderError(b.cwd, home, true);
  if (f) return { code: 400, error: f };
  if (!folderTrusted(b.cwd, process.env.CLAUDE_CONFIG_DIR ? path.join(claudeDir, '.claude.json') : path.join(home, '.claude.json'))) return { code: 400, error: 'folder not trusted by Claude Code' };
  const r = await run(['--resume', b.sessionId, '--fork-session', '--bg', ...(b.name ? ['--name', b.name.trim()] : []), ...bgFlags(b), '--', b.message], fs.realpathSync(b.cwd));
  const id = await bgIdOf(r, claudeDir, waitMs);
  if (id.code === 200 && id.sessionId === b.sessionId) return { code: 502, error: 'Claude Code continued the session and did not fork it' };
  return id;
}

export function claudeArgs(b) {
  // fork: the session is open in a terminal / running in the background → continue in a copy, leave the original alone.
  // Never resume an open session in place: both processes append to the same transcript from their own in-memory history,
  // the file forks inside (two children of one message) and the next --resume follows only the newest leaf.
  return ['-p', ...(b.new ? ['--session-id', b.sessionId, ...(typeof b.name === 'string' && b.name.trim() ? ['--name', b.name.trim()] : [])] : ['--resume', b.sessionId, ...(b.fork ? ['--fork-session'] : [])]), ...(b.model ? ['--model', b.model] : []), ...(b.effort ? ['--effort', b.effort] : []), '--permission-mode', MODES[b.mode],
    '--permission-prompt-tool', 'stdio', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    // headless runs leave Claude's thinking out; the terminal shows a summary of it, and so does the dashboard
    '--thinking-display', 'summarized'];
}

/** this checkout: the bridge runs from <repo>/helper */
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** the version of the checkout it was started from: the dashboard flags a helper left running from an older one */
const VERSION = (() => { try { return String(JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')).version ?? ''); } catch { return ''; } })();

/** "Update now": why it cannot run here, or null. update.sh checks the same again before it touches anything. */
export function updateBlocker(repo) {
  // installed with `npx @piterprog/agents-view`: update.sh asks npm (the .npm file decides, never git — a home folder kept in git would look like a checkout)
  if (fs.existsSync(path.join(repo, '.npm'))) return fs.existsSync(path.join(repo, 'helper', 'update.sh')) ? null : 'helper/update.sh is missing';
  const git = (...a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8' });
  if (git('rev-parse', '--git-dir').status !== 0) return 'this folder is not a git checkout';
  // another branch is fine: update.sh switches to main by itself
  if (git('status', '--porcelain', '--untracked-files=no').stdout.trim()) return 'you have local changes - commit or stash them first';
  if (!fs.existsSync(path.join(repo, 'helper', 'update.sh'))) return 'helper/update.sh is missing';
  return null;
}

/** run helper/update.sh on its own: it restarts this bridge (start.sh), so it must not be our child */
function spawnUpdate(repo) {
  fs.mkdirSync(DIR, { recursive: true });
  const log = fs.openSync(path.join(DIR, 'update.log'), 'w'); // one run per log: the dashboard shows it as the console
  spawn('sh', [path.join(repo, 'helper', 'update.sh')], { cwd: repo, detached: true, stdio: ['ignore', log, log] }).unref();
}

/** an update.sh run in progress (its update.json says running, written in the last 30 minutes) */
export function updateRunning(stateDir = DIR, now = Date.now()) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(stateDir, 'update.json'), 'utf8'));
    return j.state === 'running' && now - Number(j.at) < 30 * 60_000;
  } catch { return false; }
}

export function createBridge({ token, orphanMs = ORPHAN_MS, claudeDir = CLAUDE_DIR, bin = CLAUDE, repo = REPO, startUpdate = spawnUpdate, stateDir = DIR, home = HOME } = {}) {
  const runs = new Map();
  const authed = req => {
    const h = req.headers.authorization ?? '';
    const a = Buffer.from(h), e = Buffer.from(`Bearer ${token}`);
    return a.length === e.length && crypto.timingSafeEqual(a, e);
  };
  // pictures: 5 × 5 MB on a chat; every other route gets a small body. Past the cap the request is dropped, not read on.
  const body = (req, cap = 40_000_000) => new Promise((res, rej) => {
    // bytes first, text once at the end: a character split between two chunks must not turn into \ufffd
    const parts = []; let n = 0, over = false;
    req.on('data', c => { if (over) return; parts.push(c); n += c.length; if (n > cap) { over = true; parts.length = 0; rej(new Error('too big')); req.destroy(); } });
    req.on('end', () => { if (over) return; try { const d = Buffer.concat(parts).toString('utf8'); res(JSON.parse(d || '{}')); } catch (e) { rej(e); } });
  });
  /** a dropped connection never stops the run (a long task goes on with nobody watching) */
  const follow = (run, res) => {
    run.listeners.add(res);
    res.on('close', () => run.listeners.delete(res));
  };
  /** an Allow / Deny question nobody answers keeps claude waiting for ever: after orphanMs, stop the run and say why */
  const watchQuestions = (run, emit) => {
    clearTimeout(run.orphanTimer);
    if (!run.pending.size) return;
    run.orphanTimer = setTimeout(() => {
      emit(JSON.stringify({ type: 'bridge_error', message: `Stopped: a question waited ${orphanMs >= 3600_000 ? `${Math.round(orphanMs / 3600_000)} h` : `${Math.round(orphanMs / 60_000)} min`} unanswered. Send the message again to continue.` }));
      run.stopped = true; run.p.kill('SIGINT');
    }, orphanMs);
  };
  const bgLocks = new Set(); // one hand-over at a time per session
  const send = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };

  return http.createServer(async (req, res) => {
    if (req.headers.origin) return send(res, 403, { error: 'browsers may not call the bridge' });
    if (!authed(req)) return send(res, 401, { error: 'bad token' });
    if (req.method === 'GET' && req.url === '/health') return send(res, 200, { ok: true, running: [...runs.keys()], handing: [...bgLocks], version: VERSION, approvals: fs.existsSync(path.join(stateDir, 'approvals.on')) });
    if (req.method === 'GET' && (req.url === '/folders' || req.url.startsWith('/folders?'))) {
      const r = listFolders(new URL(req.url, 'http://x').searchParams.get('path') || undefined, home);
      return send(res, r.error ? 400 : 200, r);
    }
    if (req.method === 'GET' && req.url.startsWith('/attach?')) {
      // reconnect to a run after the dashboard lost its connection: replay everything, then follow
      const r = runs.get(new URL(req.url, 'http://x').searchParams.get('sessionId'));
      if (!r) return send(res, 404, { error: 'nothing running' });
      res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' });
      res.write(JSON.stringify({ type: 'bridge_attach', message: r.message }) + '\n');
      for (const l of r.lines) res.write(l + '\n');
      follow(r, res);
      return;
    }
    const big = req.url === '/chat' || req.url === '/bg/start' || req.url === '/bg/message' || req.url === '/bg/fork'; // the only routes that carry pictures
    // a memory or agent / skill file of up to 512 K characters (escaped in JSON: up to 6 bytes each)
    const file = req.url === '/config/memory/write' || req.url === '/config/defs/write';
    let b; try { b = await body(req, big ? 40_000_000 : file ? 3_200_000 : 256_000); } catch { return send(res, 400, { error: 'bad json' }); }
    if (req.method === 'POST' && req.url === '/folders/startable') {
      if (!Array.isArray(b?.paths) || b.paths.length > 200) return send(res, 400, { error: 'bad paths' });
      // with how each is trusted (Claude Code's own dialog, or you here), so New session says so before you press Start
      const ok = startableFolders(b.paths, home), own = trustedFolders(stateDir);
      const cj = process.env.CLAUDE_CONFIG_DIR ? path.join(claudeDir, '.claude.json') : path.join(home, '.claude.json');
      // the file is read once for the whole list (it can be megabytes; only each folder's trust flag is looked at)
      let projects = {}; try { projects = JSON.parse(fs.readFileSync(cj, 'utf8'))?.projects ?? {}; } catch { /* none: nothing trusted by Claude Code */ }
      const trustOf = p => { let real; try { real = fs.realpathSync(p); } catch { return 'none'; } return projects?.[real]?.hasTrustDialogAccepted === true ? 'claude' : own.includes(real) ? 'here' : 'none'; };
      const trust = Object.fromEntries(ok.map(p => [p, trustOf(p)]));
      return send(res, 200, { paths: ok, trust });
    }
    // the side panel's Changes: read-only git in a session's folder (inside your home)
    if (req.method === 'POST' && req.url === '/git/changes') {
      if (typeof b?.cwd !== 'string') return send(res, 400, { error: 'bad folder' });
      const r = await gitChanges(b.cwd, home);
      return send(res, r.error ? 400 : 200, r);
    }
    // answering terminal prompts from the dashboard (~/.agents-view/approvals.on; the hook checks the same file). On by default
    // (approvalsDefault); turning it off leaves approvals.off, so a restart never turns it back on
    if (req.method === 'POST' && req.url === '/approvals') {
      if (typeof b?.on !== 'boolean') return send(res, 400, { error: 'bad value' });
      const f = path.join(stateDir, 'approvals.on'), off = path.join(stateDir, 'approvals.off');
      try {
        fs.mkdirSync(stateDir, { recursive: true });
        if (!b.on) { fs.rmSync(f, { force: true }); fs.writeFileSync(off, '', { mode: 0o600 }); } else { fs.writeFileSync(f, '', { mode: 0o600 }); fs.rmSync(off, { force: true }); }
      } catch (e) { return send(res, 500, { error: e.message }); }
      return send(res, 200, { approvals: b.on });
    }
    if (req.method === 'POST' && req.url === '/schedule/stop') {
      let r; try { r = stopSchedule(b, stateDir); } catch (e) { r = { code: 500, error: e.message }; }
      return send(res, r.code, r.error ? { error: r.error } : { ok: true });
    }
    if (req.method === 'POST' && req.url === '/permission') {
      const r = permissionAnswer(b, stateDir);
      return send(res, r.code, r.error ? { error: r.error } : { ok: true });
    }
    // Rename: a custom-title line, as /rename writes (not while a reply runs here or it is open in a terminal)
    if (req.method === 'POST' && req.url === '/session/rename') {
      const r = renameSession(b, { claudeDir, running: new Set(runs.keys()) });
      return send(res, r.code, r.error ? { error: r.error, ...(r.open ? { open: true } : {}) } : { ok: true });
    }
    // a tip's "Add rule": one allow rule into ~/.claude/settings.json (the dashboard showed the exact change and you confirmed)
    if (req.method === 'POST' && req.url === '/settings/allow') {
      const r = addAllowRule(b, claudeDir);
      return send(res, r.code, r.error ? { error: r.error } : { ok: true, added: r.added });
    }
    // New session / message as Claude Code's own background session (claude --bg): listed in claude agents and /resume
    // the update restarts this bridge: a hand-over cut off half-way would leave the session stopped and off Claude Code's list
    if (req.method === 'POST' && (req.url === '/bg/start' || req.url === '/bg/message' || req.url === '/bg/fork' || req.url === '/bg/remote') && updateRunning(stateDir)) return send(res, 409, { error: 'an update is running - try again in a minute' });
    if (req.method === 'POST' && req.url === '/bg/start') {
      const r = await bgStart(b, { claudeDir, home, run: (a, c) => runCli(a, c, bin) });
      return send(res, r.code, r.error ? { error: r.error } : r.sessionId ? { sessionId: r.sessionId } : { shortId: r.shortId });
    }
    if (req.method === 'POST' && req.url === '/bg/remote') {
      if (runs.has(b?.sessionId)) return send(res, 409, { error: 'a reply is still running' });
      if (bgLocks.has(b?.sessionId)) return send(res, 409, { error: 'the last message is still being handed over' });
      bgLocks.add(b?.sessionId);
      try {
        const r = await bgRemote(b, { claudeDir, home, run: (a, c) => runCli(a, c, bin) });
        return send(res, r.code, r.code === 200 ? { sessionId: r.sessionId, ...(r.already ? { already: true } : {}) } : { error: r.error, ...(r.terminal ? { terminal: true } : {}) });
      } finally { bgLocks.delete(b?.sessionId); }
    }
    // Run in the cloud / its follow-ups (claude --cloud): nothing of it runs here
    // Claude Code itself: its version, an update, a background session restarted on the new version
    if (req.method === 'POST' && req.url === '/claude/version') { const r = await claudeVersion({ run: a => runCli(a, home, bin, { timeout: 20_000 }) }); return send(res, r.code, r.code === 200 ? { version: r.version } : { error: r.error }); }
    if (req.method === 'POST' && req.url === '/claude/update') {
      if (updateRunning(stateDir)) return send(res, 409, { error: 'an update is running - try again in a minute' });
      const r = await claudeUpdate({ run: a => runCli(a, home, bin, { timeout: a[0] === 'update' ? 600_000 : 20_000 }) });
      return send(res, r.code, r.code === 200 ? { ok: r.ok, output: r.output, ...(r.version ? { version: r.version } : {}) } : { error: r.error });
    }
    if (req.method === 'POST' && req.url === '/session/respawn') {
      const r = await respawnSession(b, { claudeDir, run: a => runCli(a, home, bin) });
      return send(res, r.code, r.code === 200 ? { ok: true } : { error: r.error, ...(r.terminal ? { terminal: true } : {}) });
    }
    if (req.method === 'POST' && req.url === '/cloud/start') {
      const r = await cloudStart(b, { claudeDir, home, pty: (a, c) => runPty(a, c, bin) });
      return send(res, r.code, r.code === 200 ? { id: r.id, url: r.url, title: r.title } : { error: r.error });
    }
    if (req.method === 'POST' && req.url === '/cloud/message') {
      const r = await cloudMessage(b, { home, run: (a, c) => runCli(a, c, bin) });
      return send(res, r.code, r.code === 200 ? { ok: true } : { error: r.error });
    }
    if (req.method === 'POST' && req.url === '/bg/fork') {
      const r = await bgFork(b, { claudeDir, home, run: (a, c) => runCli(a, c, bin) });
      return send(res, r.code, r.error ? { error: r.error } : { sessionId: r.sessionId });
    }
    if (req.method === 'POST' && req.url === '/bg/message') {
      if (runs.has(b?.sessionId)) return send(res, 409, { error: 'a reply is still running' });
      if (bgLocks.has(b?.sessionId)) return send(res, 409, { error: 'the last message is still being handed over' });
      bgLocks.add(b?.sessionId);
      try {
        const r = await bgMessage(b, { claudeDir, run: (a, c) => runCli(a, c, bin) });
        return send(res, r.code, r.error ? { error: r.error } : { sessionId: r.sessionId, copy: r.copy });
      } finally { bgLocks.delete(b?.sessionId); }
    }
    // Claude Code → Settings: the editable keys of settings.json (user, or a project folder of yours); written only on Apply
    // Claude Code → Memory: CLAUDE.md files, rules and auto memory of you and of one project folder of yours
    const CFG = { '/config/settings/read': readSettings, '/config/settings/write': writeSettings, '/config/memory/list': memoryFiles, '/config/memory/read': readMemory, '/config/memory/write': writeMemory, '/config/mcp/list': mcpServers, '/config/mcp/add': mcpAdd, '/config/mcp/remove': mcpRemove, '/config/plugins/list': pluginList, '/config/plugins/action': pluginAction, '/config/marketplace/action': marketplaceAction,
      '/config/defs/list': defsList, '/config/defs/read': defRead, '/config/defs/write': defWrite, '/config/defs/delete': defDelete,
      '/config/hooks/read': readHooks, '/config/hooks/write': writeHooks };
    if (req.method === 'POST' && Object.hasOwn(CFG, req.url)) {
      const deps = { claudeDir, encodeCwd, home, folderError: c => folderError(c, home, true), backupDir: path.join(stateDir, 'backups'), prevLineFile: path.join(stateDir, 'previous-statusline.json'),
        claudeJson: process.env.CLAUDE_CONFIG_DIR ? path.join(claudeDir, '.claude.json') : path.join(home, '.claude.json'), run: (a, c, o) => runCli(a, c, bin, o) };
      // one unexpected error (a file we may not read …) answers this request; it never takes the helper and its chats down
      let out; try { out = await CFG[req.url](b ?? {}, deps); } catch (e) { return send(res, 500, { error: `could not do it: ${e?.code ?? 'error'}` }); }
      const { code, ...rest } = out;
      return send(res, code, rest);
    }
    // Stop session for a terminal / background session (Ctrl+C); a dashboard chat stops with /stop
    if (req.method === 'POST' && req.url === '/session/stop') {
      const r = stopTerminal(b, { claudeDir });
      return send(res, r.code, r.error ? { error: r.error } : { ok: true });
    }
    if (req.method === 'POST' && req.url === '/stop') {
      const r = runs.get(b?.sessionId); if (r) { r.stopped = true; r.p.kill('SIGINT'); }
      return send(res, 200, { stopped: !!r });
    }
    if (req.method === 'POST' && req.url === '/answer') {
      // the person's Allow / Deny for a pending permission question
      const r = runs.get(b?.sessionId);
      const q = r?.pending.get(b?.requestId);
      if (!r || !q) return send(res, 404, { error: 'no such question' });
      const response = answerOf(q.input, b);
      if (typeof response === 'string') return send(res, 400, { error: response });
      r.pending.delete(b.requestId); r.watchQuestions();
      r.p.stdin.write(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: b.requestId, response } }) + '\n');
      // in the run's own lines: a reconnect replays the question as answered, and another tab sees it too
      r.emit?.(JSON.stringify({ type: 'bridge_answered', request_id: b.requestId, allow: b.allow === true }));
      return send(res, 200, { ok: true });
    }
    // "Update now" in the dashboard: only this fixed script, only with no local changes, never while a chat runs
    if (req.method === 'POST' && req.url === '/update') {
      const why = updateRunning(stateDir) ? 'an update is already running' : runs.size || bgLocks.size ? 'a chat is running - wait for it to finish' : updateBlocker(repo);
      if (why) return send(res, 409, { error: why });
      try { startUpdate(repo); } catch (e) { return send(res, 500, { error: `could not start the update: ${e.message}` }); }
      return send(res, 202, { started: true });
    }
    if (req.method !== 'POST' || req.url !== '/chat') return send(res, 404, { error: 'not found' });
    // the update restarts this bridge: a chat started now would be cut off
    if (updateRunning(stateDir)) return send(res, 409, { error: 'an update is running - try again in a minute' });
    b = realCwd(b);
    const err = validate(b, claudeDir, home, trustedFolders(stateDir));
    if (err) return send(res, 400, { error: err });
    if (b.new && b.trust === true) rememberTrust(stateDir, b.cwd);
    // key: the conversation the run belongs to (the dashboard card) — /attach, /stop, /answer and /health use it
    const key = b.key ?? b.sessionId;
    if (runs.has(key)) return send(res, 409, { error: 'a message is already running in this session' });
    const p = spawn(bin, claudeArgs(b), { cwd: b.cwd, env: process.env, stdio: ['pipe', 'pipe', 'pipe'] });
    const run = { p, pending: new Map(), lines: [], listeners: new Set(), message: b.message, orphanTimer: null };
    runs.set(key, run);
    res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' });
    res.flushHeaders(); // the dashboard knows at once that the run started
    follow(run, res);
    const emit = line => { run.lines.push(line); for (const l of run.listeners) l.write(line + '\n'); };
    run.emit = emit;
    run.watchQuestions = () => watchQuestions(run, emit);
    let buf = '';
    p.stdout.setEncoding('utf8'); // a character split between two chunks stays whole
    p.stdout.on('data', c => {
      buf += c;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        let o = null; try { o = JSON.parse(line); } catch { /* pass through */ }
        emit(line);
        if (o?.type === 'control_request' && o.request?.subtype === 'can_use_tool') { run.pending.set(o.request_id, { input: o.request.input }); run.watchQuestions(); }
        if (o?.type === 'result') p.stdin.end(); // one turn per message
      }
    });
    let errText = '';
    p.stderr.setEncoding('utf8');
    p.stderr.on('data', c => { errText = (errText + c).slice(-4000); });
    p.on('error', e => { errText += String(e.message); });
    p.on('close', (code, signal) => {
      runs.delete(key); clearTimeout(run.orphanTimer);
      // a kill from outside (out of memory, a crash) is a failure too; your own Stop is not
      if (code || (signal && !run.stopped)) emit(JSON.stringify({ type: 'bridge_error', code, signal: signal || undefined, stderr: errText }));
      for (const l of run.listeners) l.end();
    });
    // claude can exit before it reads the message (bad model, not logged in): a write to its closed stdin must not crash the bridge
    p.stdin.on('error', e => { errText += `\n${e.message}`; });
    p.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: userContent(b) } }) + '\n');
  });
}

/** Only a specific address: a wildcard would put the bridge on every network the computer is on. */
export function bindHostError(h) {
  if (!h || /^(0\.0\.0\.0|::|\[::\]|\*)$/.test(h)) return `refusing to listen on "${h}" — use 127.0.0.1 or the docker bridge address`;
  return null;
}

/** true when this file is the program being run (also with spaces in the path or through a symlink) */
const isMain = () => {
  try { return !!process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href; } catch { return false; }
};

if (isMain()) {
  const bad = bindHostError(HOST);
  if (bad) { console.error(`Agent Monitor chat bridge: ${bad}`); process.exit(1); }
  const token = loadToken();
  approvalsDefault();
  const server = createBridge({ token });
  server.on('error', e => {
    console.error(e.code === 'EADDRINUSE'
      ? `Agent Monitor chat bridge: ${HOST}:${PORT} is already in use — another bridge? Stop it with: sh helper/bridge.sh stop`
      : `Agent Monitor chat bridge: ${e.message}`);
    process.exit(1);
  });
  server.listen(PORT, HOST, () => console.log(`Agent Monitor chat bridge on ${HOST}:${PORT}`));
}
