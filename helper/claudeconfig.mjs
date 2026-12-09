// Claude Code's own settings, edited from the dashboard (Claude Code → Settings). Runs on the host, inside the chat helper:
// the container only reads ~/.claude. Only the keys below are read back or written; everything else in the file (env,
// apiKeyHelper, hooks, …) is kept as it is and never sent anywhere — only its key names are listed.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/** effortLevel in settings: max is only for --effort / /effort (Claude Code skips it in a settings file) */
const EFFORTS = ['low', 'medium', 'high', 'xhigh'];
/** never bypassPermissions (nor dontAsk) from here: the dashboard does not hand out "never ask" */
const DEFAULT_MODES = ['default', 'acceptEdits', 'plan', 'auto'];
const plain = (s, max) => typeof s === 'string' && s.length > 0 && s.length <= max && !/[\u0000-\u001f\u007f]/.test(s);
/** a permission rule: a tool name (Bash, Read, mcp__server__tool, Skill …) and an optional specifier in parentheses */
const ruleOk = r => plain(r, 500) && /^[A-Za-z][\w-]*(\(.+\))?$/s.test(r);
const list = (ok, max) => v => Array.isArray(v) && v.length <= max && v.every(ok) && new Set(v).size === v.length;
/** an extra folder: absolute, ~/…, or relative to the project (../docs), as Claude Code writes them */
const dirOk = d => plain(d, 1000);

/** the keys the dashboard edits, by their place in the file, and what each may hold */
export const SETTINGS_KEYS = {
  model: v => plain(v, 64) && /^[a-z0-9][a-z0-9.\-[\]]*$/.test(v),
  effortLevel: v => EFFORTS.includes(v),
  outputStyle: v => plain(v, 64),
  alwaysThinkingEnabled: v => typeof v === 'boolean',
  disableAllHooks: v => typeof v === 'boolean',
  autoMemoryEnabled: v => typeof v === 'boolean',
  // Remote Control at every interactive start (claude.ai/code, the Claude app); Claude Code reads it only from User settings
  remoteControlAtStartup: v => typeof v === 'boolean',
  language: v => plain(v, 64),
  cleanupPeriodDays: v => Number.isInteger(v) && v >= 1 && v <= 3650,
  'permissions.defaultMode': v => DEFAULT_MODES.includes(v),
  'permissions.allow': list(ruleOk, 500),
  'permissions.ask': list(ruleOk, 500),
  'permissions.deny': list(ruleOk, 500),
  'permissions.additionalDirectories': list(dirOk, 100),
};

/** where a scope's settings live: user = ~/.claude/settings.json; project / local = <folder>/.claude/settings(.local).json */
/** the top folder of the git repo (or worktree) `real` is in, when that is a project folder of yours; else `real` itself.
 *  `main`: for a worktree, the main repo's top folder instead (Claude Code's auto memory is per repo, shared by worktrees). */
export function repoTop(real, folderError, { main = false } = {}) {
  for (let d = real; ; d = path.dirname(d)) {
    const g = path.join(d, '.git');
    let st = null;
    try { st = fs.lstatSync(g); } catch { /* not here */ }
    if (st?.isDirectory() || st?.isFile()) {
      let top = d;
      if (main && st.isFile()) {
        try {
          const gitdir = path.resolve(d, /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(g, 'utf8'))?.[1]?.trim() ?? '');
          const common = path.resolve(gitdir, fs.readFileSync(path.join(gitdir, 'commondir'), 'utf8').trim());
          if (path.basename(common) === '.git') top = path.dirname(common);
        } catch { /* a plain worktree file we cannot read: its own top */ }
      }
      try { top = fs.realpathSync(top); } catch { return real; }
      return top === real || !folderError(top) ? top : real;
    }
    if (path.dirname(d) === d) return real;
  }
}

export function settingsFile(b, { claudeDir, folderError }) {
  if (!b || typeof b !== 'object') return { error: 'bad body' };
  if (b.scope === 'user') return { file: path.join(claudeDir, 'settings.json') };
  if (b.scope !== 'project' && b.scope !== 'local') return { error: 'bad scope' };
  if (typeof b.cwd !== 'string' || !path.isAbsolute(b.cwd) || b.cwd.includes('\0')) return { error: 'bad cwd' };
  const err = folderError(b.cwd);
  if (err) return { error: err };
  // inside a git repo, Claude Code reads (and /config writes) the project and local files at the repo's top folder
  const real = repoTop(fs.realpathSync(b.cwd), folderError);
  const file = path.join(real, '.claude', b.scope === 'project' ? 'settings.json' : 'settings.local.json');
  if (!linkFree(real, file)) return { error: 'this project’s .claude folder is a link — change its settings where it points' };
  // a project's own settings file as a link: never followed (a repo could point it anywhere)
  try { if (fs.lstatSync(file).isSymbolicLink()) return { error: `${path.basename(file)} in this project is a link — change it where it points`, code: 409 }; } catch { /* none yet */ }
  return { file };
}

/** true when no folder between `base` and the file is a link (or not a folder): a write lands only where it says.
 *  `base` itself may be a link (~/.claude kept in dotfiles); folders that do not exist yet are made as real folders. */
function linkFree(base, p) {
  const rel = path.relative(base, path.dirname(p));
  if (rel.startsWith('..') || path.isAbsolute(rel)) return false;
  let cur = base;
  for (const part of rel ? rel.split(path.sep) : []) {
    cur = path.join(cur, part);
    let st;
    try { st = fs.lstatSync(cur); } catch { return true; }
    if (!st.isDirectory()) return false;
  }
  return true;
}
/** a file's text, only when it is a plain file (never a device or a FIFO, which would never end) and not too large */
function readPlain(file, max) {
  let st;
  try { st = fs.statSync(file); } catch (e) { return e.code === 'ENOENT' ? { text: null } : { error: `cannot read ${file}` }; }
  if (!st.isFile()) return { error: `${file} is not a plain file` };
  if (st.size > max) return { error: `${file} is too large to edit here` };
  try { return { text: fs.readFileSync(file, 'utf8') }; } catch { return { error: `cannot read ${file}` }; }
}
/** write next to the file under a fresh name (never through something planted there), then swap it in at once */
function swapIn(file, text, mode) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.agents-view.tmp`;
  fs.writeFileSync(tmp, text, { mode, flag: 'wx' });
  try { fs.renameSync(tmp, file); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
}
const SETTINGS_MAX = 1_000_000;
const hashOf = text => (text === null ? 'none' : crypto.createHash('sha256').update(text).digest('hex'));
/** the old text before a write: in the helper's own backups folder when it has one (never inside a project, where it would
 *  show up in git), the last 5 per file; else next to the file as <file>.agents-view.bak */
let lastBak = 0;
function backup(file, text, deps) {
  if (!deps.backupDir) { fs.writeFileSync(`${file}.agents-view.bak`, text, { mode: 0o600 }); return; }
  fs.mkdirSync(deps.backupDir, { recursive: true, mode: 0o700 });
  const base = file.replace(/[^a-zA-Z0-9]/g, '-');
  lastBak = Math.max(Date.now(), lastBak + 1); // two writes in one millisecond keep both
  fs.writeFileSync(path.join(deps.backupDir, `${base}.${lastBak}.bak`), text, { mode: 0o600 });
  const old = fs.readdirSync(deps.backupDir).filter(n => n.startsWith(`${base}.`) && /^\d+\.bak$/.test(n.slice(base.length + 1))).sort();
  for (const n of old.slice(0, -5)) fs.rmSync(path.join(deps.backupDir, n), { force: true });
}
const get = (o, k) => k.split('.').reduce((x, p) => (x && typeof x === 'object' && !Array.isArray(x) ? x[p] : undefined), o);

function load(file) {
  const r = readPlain(file, SETTINGS_MAX);
  if (r.error) return { error: r.error };
  const text = r.text;
  let obj = {}, isPlain = true;
  if (text !== null && text.trim()) {
    try { obj = JSON.parse(text); } catch { isPlain = false; obj = {}; }
    if (isPlain && (!obj || typeof obj !== 'object' || Array.isArray(obj))) { isPlain = false; obj = {}; }
  }
  return { text, obj, isPlain };
}

function view(file, l) {
  const values = {};
  for (const k of Object.keys(SETTINGS_KEYS)) {
    const v = get(l.obj, k);
    if (v === undefined) continue;
    const [a, b] = k.split('.');
    if (b) values[a] = { ...(values[a] ?? {}), [b]: v }; else values[a] = v;
  }
  const mine = new Set(Object.keys(SETTINGS_KEYS).map(k => k.split('.')[0]));
  return { code: 200, file, exists: l.text !== null, plain: l.isPlain, hash: hashOf(l.text), values, otherKeys: Object.keys(l.obj).filter(k => !mine.has(k)).sort() };
}

export function readSettings(b, deps) {
  const f = settingsFile(b, deps);
  if (f.error) return { code: f.code ?? 400, error: f.error };
  const l = load(f.file);
  if (l.error) return { code: 409, error: l.error };
  return view(f.file, l);
}

/** set: { 'permissions.allow': [...], model: 'opus', … } — null removes the key. Refused when the file changed since it
 *  was read (hash), or is not plain JSON. The old file is kept as <file>.agents-view.bak; the new one replaces it at once. */
export function writeSettings(b, deps) {
  const f = settingsFile(b, deps);
  if (f.error) return { code: f.code ?? 400, error: f.error };
  const set = b.set;
  if (!set || typeof set !== 'object' || Array.isArray(set) || !Object.keys(set).length) return { code: 400, error: 'nothing to change' };
  for (const [k, v] of Object.entries(set)) {
    if (!Object.hasOwn(SETTINGS_KEYS, k)) return { code: 400, error: `${k} cannot be changed from here` };
    if (v !== null && !SETTINGS_KEYS[k](v)) return { code: 400, error: `bad ${k}` };
  }
  if (b.scope !== 'user' && set['permissions.defaultMode'] === 'auto') return { code: 400, error: 'Auto mode works only in your own settings (User) — Claude Code ignores it in a project’s files' };
  if (b.scope !== 'user' && set.remoteControlAtStartup !== undefined) return { code: 400, error: 'Remote Control for every session works only in your own settings (User) — Claude Code ignores it in a project’s files' };
  if (typeof b.hash !== 'string') return { code: 400, error: 'bad hash' };
  const l = load(f.file);
  if (l.error) return { code: 409, error: l.error };
  if (hashOf(l.text) !== b.hash) return { code: 409, error: 'the file changed since you opened it — reload and try again' };
  if (!l.isPlain) return { code: 409, error: 'this settings file is not plain JSON — change it with /config in Claude Code' };
  const next = structuredClone(l.obj);
  for (const [k, v] of Object.entries(set)) {
    const [a, c] = k.split('.');
    if (!c) { if (v === null) delete next[a]; else next[a] = v; continue; }
    const cur = next[a];
    if (cur !== undefined && (!cur || typeof cur !== 'object' || Array.isArray(cur))) return { code: 409, error: `the ${a} block looks unusual — change it with /config in Claude Code` };
    const o = { ...(cur ?? {}) };
    if (v === null) delete o[c]; else o[c] = v;
    if (Object.keys(o).length) next[a] = o; else delete next[a];
  }
  let mode = 0o600;
  try { mode = fs.statSync(f.file).mode & 0o777; } catch { /* new file */ }
  try {
    fs.mkdirSync(path.dirname(f.file), { recursive: true });
    if (l.text !== null) backup(f.file, l.text, deps);
    // your settings.json kept as a link (dotfiles): the file it points to is written, the link stays
    const to = l.text !== null && fs.lstatSync(f.file).isSymbolicLink() ? fs.realpathSync(f.file) : f.file;
    const out = JSON.stringify(next, null, 2) + '\n';
    swapIn(to, out, mode);
    return view(f.file, { text: out, obj: next, isPlain: true });
  } catch (e) { return { code: 500, error: `could not write ${f.file}: ${e.message}` }; }
}

// ---- Hooks and statusline (Claude Code → Hooks) ----
// Both run commands on this computer, so the dashboard shows each one whole (masked in the server where it looks secret)
// and changes one hook at a time, after you confirm. Agent Monitor's own hook and statusline (install.sh) are never
// changed here; when its statusline wraps yours, yours is the part after AV_WRAPPED_STATUSLINE= and is edited in place.
/** an event name as Claude Code spells them (PreToolUse, SessionStart …): it has more than 30 and adds new ones */
const eventOk = e => typeof e === 'string' && /^[A-Z][A-Za-z]{2,40}$/.test(e);
const MARK_HOOK = 'agents-view-hook', MARK_LINE = 'agents-view-statusline';
const cmdOk = c => typeof c === 'string' && c.trim().length > 0 && c.length <= 4000 && !/[\u0000-\u0008\u000b-\u001f\u007f]/.test(c);
const matcherOk = m => m === undefined || m === '' || plain(m, 500);
const timeoutOk = t => t === undefined || (Number.isInteger(t) && t >= 1 && t <= 3600);
const isObj = o => !!o && typeof o === 'object' && !Array.isArray(o);
const oursHook = h => isObj(h) && typeof h.command === 'string' && h.command.includes(MARK_HOOK);

/** POSIX shell quoting as Python's shlex.quote writes it (install.sh), and one word read back from the start of a line */
export const shQuote = s => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'"'"'`)}'`);
export function shWord(s) {
  let out = '', i = 0;
  while (i < s.length && s[i] !== ' ' && s[i] !== '\t') {
    const ch = s[i];
    if (ch === "'") { const j = s.indexOf("'", i + 1); if (j < 0) return null; out += s.slice(i + 1, j); i = j + 1; }
    else if (ch === '"') {
      i++;
      for (; i < s.length && s[i] !== '"'; i++) { if (s[i] === '\\' && /["\\$`]/.test(s[i + 1] ?? '')) i++; out += s[i]; }
      if (i >= s.length) return null; i++;
    } else if (ch === '\\') { out += s[i + 1] ?? ''; i += 2; } else { out += ch; i++; }
  }
  return { word: out, rest: s.slice(i).replace(/^[ \t]+/, '') };
}
/** Agent Monitor's statusline: { yours: the command it wraps (or null), tail: its own part } — or null when not ours */
function splitLine(cmd) {
  if (typeof cmd !== 'string' || !cmd.includes(MARK_LINE)) return null;
  const P = 'AV_WRAPPED_STATUSLINE=';
  if (!cmd.startsWith(P)) return { yours: null, tail: cmd };
  const w = shWord(cmd.slice(P.length));
  return w && w.rest.includes(MARK_LINE) ? { yours: w.word, tail: w.rest } : null;
}

function hooksView(file, l) {
  const base = { code: 200, file, exists: l.text !== null, plain: l.isPlain, hash: hashOf(l.text) };
  const raw = l.obj.hooks, events = {};
  let odd = raw !== undefined && !isObj(raw);
  for (const [ev, groups] of Object.entries(isObj(raw) ? raw : {})) {
    if (!Array.isArray(groups)) { odd = true; continue; }
    events[ev] = groups.map(g => {
      if (!isObj(g) || !Array.isArray(g.hooks)) { odd = true; return { odd: true, hooks: [] }; }
      return { ...(typeof g.matcher === 'string' ? { matcher: g.matcher } : {}), hooks: g.hooks.map(h => !isObj(h) ? { type: 'unknown' } : {
        type: typeof h.type === 'string' ? h.type.slice(0, 20) : 'unknown',
        ...(h.type === 'command' && typeof h.command === 'string' ? { command: h.command } : {}),
        ...(Number.isInteger(h.timeout) ? { timeout: h.timeout } : {}), ...(h.async === true ? { async: true } : {}),
        ...(oursHook(h) ? { ours: true } : {}) }) };
    });
  }
  const sl = l.obj.statusLine;
  let statusLine = null;
  if (isObj(sl)) {
    const ours = splitLine(sl.command);
    statusLine = ours ? { ours: true, ...(ours.yours ? { command: ours.yours } : {}) } : { ...(typeof sl.command === 'string' ? { command: sl.command } : {}), ...(sl.type !== 'command' ? { odd: true } : {}) };
    if (Number.isInteger(sl.padding)) statusLine.padding = sl.padding;
  } else if (sl !== undefined) statusLine = { odd: true };
  return { ...base, hooks: events, ...(odd ? { odd: true } : {}), statusLine, disableAllHooks: l.obj.disableAllHooks === true };
}

export function readHooks(b, deps) {
  const f = settingsFile(b, deps);
  if (f.error) return { code: f.code ?? 400, error: f.error };
  const l = load(f.file);
  if (l.error) return { code: 409, error: l.error };
  return hooksView(f.file, l);
}

/** One change: { op: 'add', event, matcher?, command, timeout? } · { op: 'edit', event, group, hook, matcher?, command, timeout? }
 *  · { op: 'remove', event, group, hook } · { op: 'statusline', command (null removes yours), padding? } */
export function writeHooks(b, deps) {
  const f = settingsFile(b, deps);
  if (f.error) return { code: f.code ?? 400, error: f.error };
  const o = b.change;
  if (!isObj(o)) return { code: 400, error: 'nothing to change' };
  if (typeof b.hash !== 'string') return { code: 400, error: 'bad hash' };
  const hookOp = o.op === 'add' || o.op === 'edit' || o.op === 'remove';
  if (!hookOp && o.op !== 'statusline') return { code: 400, error: 'bad change' };
  if (hookOp && !eventOk(o.event)) return { code: 400, error: 'bad event' };
  if ((o.op === 'add' || o.op === 'edit') && (!cmdOk(o.command) || !matcherOk(o.matcher) || !timeoutOk(o.timeout))) return { code: 400, error: 'bad hook' };
  if (o.op === 'statusline' && ((o.command !== null && !cmdOk(o.command)) || (o.padding !== undefined && !(Number.isInteger(o.padding) && o.padding >= 0 && o.padding <= 10)))) return { code: 400, error: 'bad statusline' };
  if ((o.command ?? '').includes(MARK_HOOK) || (o.command ?? '').includes(MARK_LINE)) return { code: 400, error: 'Agent Monitor’s own hook and statusline are set by its installer (sh helper/install.sh)' };
  const l = load(f.file);
  if (l.error) return { code: 409, error: l.error };
  if (hashOf(l.text) !== b.hash) return { code: 409, error: 'the file changed since you opened it — reload and try again' };
  if (!l.isPlain) return { code: 409, error: 'this settings file is not plain JSON — change it in Claude Code (/hooks)' };
  const next = structuredClone(l.obj);
  let prevLine; // Agent Monitor's installer restores this one on uninstall: keep it in step with yours
  if (hookOp) {
    if (next.hooks !== undefined && !isObj(next.hooks)) return { code: 409, error: 'the hooks block looks unusual — change it in Claude Code (/hooks)' };
    const hooks = next.hooks ??= {};
    if (hooks[o.event] !== undefined && !Array.isArray(hooks[o.event])) return { code: 409, error: `the ${o.event} hooks look unusual — change them in Claude Code (/hooks)` };
    const groups = hooks[o.event] ??= [];
    const entry = () => ({ type: 'command', command: o.command, ...(o.timeout !== undefined ? { timeout: o.timeout } : {}) });
    const place = (h, matcher) => {
      const m = matcher || undefined;
      const g = groups.find(x => isObj(x) && Array.isArray(x.hooks) && (x.matcher || undefined) === m && !x.hooks.some(oursHook));
      if (g) g.hooks.push(h); else groups.push({ ...(m !== undefined ? { matcher: m } : {}), hooks: [h] });
    };
    if (o.op === 'add') place(entry(), o.matcher);
    else {
      const g = groups[o.group], h = isObj(g) && Array.isArray(g.hooks) ? g.hooks[o.hook] : undefined;
      if (!Number.isInteger(o.group) || !Number.isInteger(o.hook) || !isObj(h)) return { code: 409, error: 'that hook is gone — reload and try again' };
      if (oursHook(h)) return { code: 400, error: 'Agent Monitor’s own hook is set by its installer (sh helper/install.sh)' };
      if (o.op === 'edit' && h.type !== 'command') return { code: 400, error: `a ${String(h.type)} hook is changed in Claude Code (/hooks)` };
      if (o.op === 'edit' && (o.matcher || undefined) === (g.matcher || undefined)) {
        g.hooks[o.hook] = { ...h, command: o.command, ...(o.timeout !== undefined ? { timeout: o.timeout } : {}) };
        if (o.timeout === undefined) delete g.hooks[o.hook].timeout;
      } else {
        g.hooks.splice(o.hook, 1);
        if (o.op === 'edit') { const kept = { ...h, command: o.command }; delete kept.timeout; if (o.timeout !== undefined) kept.timeout = o.timeout; place(kept, o.matcher); }
        if (!g.hooks.length) groups.splice(groups.indexOf(g), 1);
      }
    }
    if (!groups.length) delete hooks[o.event];
    if (!Object.keys(hooks).length) delete next.hooks;
  } else {
    const cur = next.statusLine;
    if (cur !== undefined && !isObj(cur)) return { code: 409, error: 'the statusLine block looks unusual — change it in Claude Code' };
    const ours = isObj(cur) ? splitLine(cur.command) : null;
    if (ours) {
      next.statusLine = { ...cur, command: (o.command !== null ? `AV_WRAPPED_STATUSLINE=${shQuote(o.command)} ` : '') + ours.tail };
      prevLine = o.command !== null ? { type: 'command', command: o.command, ...(o.padding !== undefined ? { padding: o.padding } : {}) } : null;
    } else if (o.command === null) delete next.statusLine;
    else next.statusLine = { ...(isObj(cur) ? cur : {}), type: 'command', command: o.command };
    if (next.statusLine && o.padding !== undefined) next.statusLine.padding = o.padding;
  }
  let mode = 0o600;
  try { mode = fs.statSync(f.file).mode & 0o777; } catch { /* new file */ }
  try {
    fs.mkdirSync(path.dirname(f.file), { recursive: true });
    if (l.text !== null) backup(f.file, l.text, deps);
    const to = l.text !== null && fs.lstatSync(f.file).isSymbolicLink() ? fs.realpathSync(f.file) : f.file;
    const out = JSON.stringify(next, null, 2) + '\n';
    swapIn(to, out, mode);
    if (prevLine !== undefined && deps.prevLineFile) {
      if (prevLine) fs.writeFileSync(deps.prevLineFile, JSON.stringify(prevLine), { mode: 0o600 }); else fs.rmSync(deps.prevLineFile, { force: true });
    }
    return hooksView(f.file, { text: out, obj: next, isPlain: true });
  } catch (e) { return { code: 500, error: `could not write ${f.file}: ${e.message}` }; }
}

// ---- Memory: CLAUDE.md files, rules and auto memory (Claude Code → Memory) ----
// Only these files: ~/.claude/CLAUDE.md and ~/.claude/rules/*.md; in a project folder of yours CLAUDE.md, .claude/CLAUDE.md,
// CLAUDE.local.md and .claude/rules/*.md; and that project's auto memory (~/.claude/projects/<folder>/memory/*.md).
// A link is never followed; a name is one plain .md file name; text up to 512 KB.
const MEM_MAX = 512_000;
const MD_NAME = /^[A-Za-z0-9_][\w.-]{0,120}\.md$/;

function memoryPlaces(b, { claudeDir, folderError, encodeCwd }) {
  const fixed = [[path.join(claudeDir, 'CLAUDE.md'), 'user']];
  const dirs = [[path.join(claudeDir, 'rules'), 'user-rule']];
  const ruleDirs = { user: path.join(claudeDir, 'rules') };
  if (b.cwd !== undefined) {
    if (typeof b.cwd !== 'string' || !path.isAbsolute(b.cwd) || b.cwd.includes('\0')) return { error: 'bad cwd' };
    const err = folderError(b.cwd);
    if (err) return { error: err };
    const real = fs.realpathSync(b.cwd);
    fixed.push([path.join(real, 'CLAUDE.md'), 'project'], [path.join(real, '.claude', 'CLAUDE.md'), 'project'], [path.join(real, 'CLAUDE.local.md'), 'local']);
    dirs.push([path.join(real, '.claude', 'rules'), 'project-rule']);
    ruleDirs.project = path.join(real, '.claude', 'rules');
    // auto memory is per git repo (worktrees and subfolders share it), else per folder
    const top = repoTop(real, folderError, { main: true });
    for (const c of new Set([top, real, b.cwd])) dirs.push([path.join(claudeDir, 'projects', encodeCwd(c), 'memory'), 'auto']);
  }
  return { fixed, dirs, ruleDirs, real: b.cwd !== undefined ? fs.realpathSync(b.cwd) : null };
}
const isFile = p => { try { return fs.lstatSync(p).isFile(); } catch { return false; } };
const exists = p => { try { fs.lstatSync(p); return true; } catch { return false; } };

const RULE_DEPTH = 3;
const DIR_NAME = /^[A-Za-z0-9_][\w.-]{0,63}$/;
/** the .md files in a folder (relative names), down `depth` real subfolders (never a link) */
function mdUnder(d, depth, pre = '') {
  let ents = [];
  try { ents = fs.readdirSync(path.join(d, pre), { withFileTypes: true }); } catch { return []; }
  const out = [];
  for (const e of ents.sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.isFile() && MD_NAME.test(e.name)) out.push(pre ? `${pre}/${e.name}` : e.name);
    else if (e.isDirectory() && depth > 0 && DIR_NAME.test(e.name)) out.push(...mdUnder(d, depth - 1, pre ? `${pre}/${e.name}` : e.name));
  }
  return out;
}
export function memoryFiles(b, deps) {
  const pl = memoryPlaces(b ?? {}, deps);
  if (pl.error) return { code: 400, error: pl.error };
  const files = [];
  for (const [p, kind] of pl.fixed) {
    // a project's .claude/CLAUDE.md is listed only when it is there (CLAUDE.md in the folder is the usual place);
    // your own ~/.claude/CLAUDE.md always is, so it can be created
    if (kind === 'project' && p.endsWith(`${path.sep}.claude${path.sep}CLAUDE.md`) && !isFile(p)) continue;
    files.push({ path: p, kind, name: path.basename(p), exists: isFile(p), size: isFile(p) ? fs.statSync(p).size : 0 });
  }
  for (const [d, kind] of pl.dirs) {
    const base = d.startsWith(deps.claudeDir + path.sep) ? deps.claudeDir : pl.real;
    if (!base || !linkFree(base, path.join(d, 'x'))) continue;
    // rules are found in subfolders too (frontend/react.md); auto memory is one folder
    for (const n of mdUnder(d, kind.endsWith('rule') ? RULE_DEPTH : 0)) if (!files.some(f => f.path === path.join(d, n))) files.push({ path: path.join(d, n), kind, name: n, exists: true, size: fs.statSync(path.join(d, n)).size });
  }
  return { code: 200, files, ruleDirs: pl.ruleDirs };
}

/** the file's kind when it is one of the memory files of this request, else null */
function memoryKind(p, b, deps) {
  if (typeof p !== 'string' || !path.isAbsolute(p) || p.includes('\0') || path.normalize(p) !== p) return null;
  const pl = memoryPlaces(b, deps);
  if (pl.error) return null;
  let kind = pl.fixed.find(([f]) => f === p)?.[1] ?? null;
  if (!kind && MD_NAME.test(path.basename(p))) kind = pl.dirs.find(([d, k]) => {
    if (d === path.dirname(p)) return true;
    // a rule in a subfolder: plain folder names, not too deep
    const rel = path.relative(d, path.dirname(p));
    return k.endsWith('rule') && !rel.startsWith('..') && !path.isAbsolute(rel) && rel.split(path.sep).length <= RULE_DEPTH && rel.split(path.sep).every(x => DIR_NAME.test(x));
  })?.[1] ?? null;
  if (!kind) return null;
  if (exists(p) && !isFile(p)) return null; // a link or a folder: never followed
  if (!linkFree(p.startsWith(deps.claudeDir + path.sep) ? deps.claudeDir : pl.real, p)) return null; // nor a linked folder on the way
  return kind;
}

export function readMemory(b, deps) {
  const kind = memoryKind(b?.path, b ?? {}, deps);
  if (!kind) return { code: 400, error: 'not a memory file of yours' };
  if (!isFile(b.path)) return { code: 200, path: b.path, kind, exists: false, text: '', hash: 'none' };
  const r = readPlain(b.path, MEM_MAX);
  if (r.error) return { code: 409, error: r.error };
  return { code: 200, path: b.path, kind, exists: true, text: r.text, hash: hashOf(r.text) };
}

export function writeMemory(b, deps) {
  const kind = memoryKind(b?.path, b ?? {}, deps);
  if (!kind) return { code: 400, error: 'not a memory file of yours' };
  if (typeof b.text !== 'string' || b.text.length > MEM_MAX || b.text.includes('\0')) return { code: 400, error: 'bad text' };
  if (typeof b.hash !== 'string') return { code: 400, error: 'bad hash' };
  let cur = null;
  if (isFile(b.path)) { const r = readPlain(b.path, Infinity); if (r.error) return { code: 500, error: r.error }; cur = r.text; }
  if (hashOf(cur) !== b.hash) return { code: 409, error: 'the file changed since you opened it — reload and try again' };
  try {
    fs.mkdirSync(path.dirname(b.path), { recursive: true });
    if (cur !== null) backup(b.path, cur, deps);
    swapIn(b.path, b.text, cur !== null ? fs.statSync(b.path).mode & 0o777 : 0o644);
  } catch (e) { return { code: 500, error: `could not write ${b.path}: ${e.message}` }; }
  return { code: 200, path: b.path, kind, exists: true, text: b.text, hash: hashOf(b.text) };
}

// ---- Agents, skills, commands and output styles (Claude Code → Agents & skills) ----
// Only Markdown files in Claude Code's own places, yours (~/.claude/<dir>) and one project folder's (<folder>/.claude/<dir>):
// agents/*.md, commands/*.md, output-styles/*.md and skills/<name>/SKILL.md. A link is never followed (nor a linked skill
// folder); names are plain; text up to 512 KB; written and deleted with the same hash check and backup as Memory.
const DEF_DIRS = { agent: 'agents', skill: 'skills', command: 'commands', style: 'output-styles' };
const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

function defPlaces(b, { claudeDir, folderError }) {
  const roots = [['user', claudeDir, claudeDir]]; // scope, its .claude, the folder no link may lie below
  if (b.cwd !== undefined) {
    if (typeof b.cwd !== 'string' || !path.isAbsolute(b.cwd) || b.cwd.includes('\0')) return { error: 'bad cwd' };
    const err = folderError(b.cwd);
    if (err) return { error: err };
    const real = fs.realpathSync(b.cwd);
    roots.push(['project', path.join(real, '.claude'), real]);
  }
  return { roots };
}
const isDir = p => { try { return fs.lstatSync(p).isDirectory(); } catch { return false; } };
/** the front matter's simple `key: value` lines (quotes taken off); enough for name and description */
function frontMatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const o = {};
  if (!m) return o;
  for (const l of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(l);
    if (kv) o[kv[1]] = kv[2].trim().replace(/^(["'])(.*)\1$/, '$2');
  }
  return o;
}
const headOf = p => { try { const fd = fs.openSync(p, 'r'); const buf = Buffer.alloc(4096); const n = fs.readSync(fd, buf, 0, 4096, 0); fs.closeSync(fd); return buf.subarray(0, n).toString('utf8'); } catch { return ''; } };

export function defsList(b, deps) {
  const pl = defPlaces(b ?? {}, deps);
  if (pl.error) return { code: 400, error: pl.error };
  const items = [], dirs = {};
  for (const [type, dir] of Object.entries(DEF_DIRS)) {
    dirs[type] = {};
    for (const [scope, root, base] of pl.roots) {
      const d = path.join(root, dir);
      dirs[type][scope] = d;
      let names = [];
      if (linkFree(base, path.join(d, 'x'))) try { names = fs.readdirSync(d).sort(); } catch { /* none */ }
      for (const n of names) {
        let p, name;
        if (type === 'skill') { if (!SKILL_NAME.test(n) || !isDir(path.join(d, n))) continue; p = path.join(d, n, 'SKILL.md'); name = n; }
        else { if (!MD_NAME.test(n)) continue; p = path.join(d, n); name = n.slice(0, -3); }
        if (!isFile(p)) continue;
        const desc = frontMatter(headOf(p)).description ?? '';
        items.push({ type, scope, name, path: p, description: desc.slice(0, 300) });
      }
    }
  }
  return { code: 200, items, dirs };
}

/** { type, scope } when the path is one of those places' files for this request, else null */
function defKind(p, b, deps) {
  if (typeof p !== 'string' || !path.isAbsolute(p) || p.includes('\0') || path.normalize(p) !== p) return null;
  const pl = defPlaces(b, deps);
  if (pl.error) return null;
  for (const [scope, root, base] of pl.roots) for (const [type, dir] of Object.entries(DEF_DIRS)) {
    const d = path.join(root, dir);
    if (type === 'skill') {
      if (path.basename(p) !== 'SKILL.md' || path.dirname(path.dirname(p)) !== d || !SKILL_NAME.test(path.basename(path.dirname(p)))) continue;
      const sd = path.dirname(p);
      if (exists(sd) && !isDir(sd)) return null; // a linked skill folder
    } else if (path.dirname(p) !== d || !MD_NAME.test(path.basename(p))) continue;
    if (exists(p) && !isFile(p)) return null;
    if (!linkFree(base, p)) return null; // a linked .claude, agents/ or skill folder on the way
    return { type, scope };
  }
  return null;
}

export function defRead(b, deps) {
  const k = defKind(b?.path, b ?? {}, deps);
  if (!k) return { code: 400, error: 'not one of your agents, skills, commands or output styles' };
  if (!isFile(b.path)) return { code: 200, path: b.path, ...k, exists: false, text: '', hash: 'none' };
  const r = readPlain(b.path, MEM_MAX);
  if (r.error) return { code: 409, error: r.error };
  return { code: 200, path: b.path, ...k, exists: true, text: r.text, hash: hashOf(r.text) };
}

export function defWrite(b, deps) {
  const k = defKind(b?.path, b ?? {}, deps);
  if (!k) return { code: 400, error: 'not one of your agents, skills, commands or output styles' };
  if (typeof b.text !== 'string' || b.text.length > MEM_MAX || b.text.includes('\0')) return { code: 400, error: 'bad text' };
  if (typeof b.hash !== 'string') return { code: 400, error: 'bad hash' };
  let cur = null;
  if (isFile(b.path)) { const r = readPlain(b.path, Infinity); if (r.error) return { code: 500, error: r.error }; cur = r.text; }
  if (hashOf(cur) !== b.hash) return { code: 409, error: 'the file changed since you opened it — reload and try again' };
  try {
    fs.mkdirSync(path.dirname(b.path), { recursive: true });
    if (cur !== null) backup(b.path, cur, deps);
    swapIn(b.path, b.text, cur !== null ? fs.statSync(b.path).mode & 0o777 : 0o644);
  } catch (e) { return { code: 500, error: `could not write ${b.path}: ${e.message}` }; }
  return { code: 200, path: b.path, ...k, exists: true, text: b.text, hash: hashOf(b.text) };
}

/** delete: the text goes to the backups first; a skill's folder goes too once nothing else is left in it */
export function defDelete(b, deps) {
  const k = defKind(b?.path, b ?? {}, deps);
  if (!k) return { code: 400, error: 'not one of your agents, skills, commands or output styles' };
  if (!isFile(b.path)) return { code: 404, error: 'it is gone already' };
  const rd = readPlain(b.path, Infinity);
  if (rd.error || rd.text === null) return { code: 500, error: rd.error ?? `cannot read ${b.path}` };
  const cur = rd.text;
  if (typeof b.hash !== 'string' || hashOf(cur) !== b.hash) return { code: 409, error: 'the file changed since you opened it — reload and try again' };
  try {
    backup(b.path, cur, deps);
    fs.rmSync(b.path);
    if (k.type === 'skill') { try { fs.rmdirSync(path.dirname(b.path)); } catch { /* other files stay */ } }
  } catch (e) { return { code: 500, error: `could not delete ${b.path}: ${e.message}` }; }
  return { code: 200, ok: true };
}

// ---- MCP servers (Claude Code → MCP) ----
// Listed from Claude Code's own config: ~/.claude.json mcpServers (user), projects[<folder>].mcpServers (local) and the folder's
// .mcp.json (project). Only name, scope, type, command / args / url and the NAMES of env variables and headers leave here —
// never their values, nor anything else of ~/.claude.json. Changes go through Claude Code's own `claude mcp add|remove`.
const MCP_NAME = /^[A-Za-z0-9][\w.-]{0,63}$/;
const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const HEADER = /^[A-Za-z0-9-]{1,128}$/;
const strs = (a, max, each) => Array.isArray(a) && a.length <= max && a.every(x => typeof x === 'string' && x.length <= each && !x.includes('\0'));
const readJson = (f, max = 64_000_000) => { try { const r = readPlain(f, max); if (r.text == null) return null; const o = JSON.parse(r.text); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch { return null; } };

function shapeServer(name, scope, c) {
  if (!c || typeof c !== 'object') return null;
  const type = c.type === 'http' || c.type === 'sse' ? c.type : c.url && !c.command ? 'http' : 'stdio';
  const o = { name, scope, type };
  if (type === 'stdio') { o.command = typeof c.command === 'string' ? c.command : ''; o.args = Array.isArray(c.args) ? c.args.filter(a => typeof a === 'string') : []; }
  else o.url = typeof c.url === 'string' ? c.url : '';
  o.envKeys = c.env && typeof c.env === 'object' ? Object.keys(c.env) : [];
  o.headerKeys = c.headers && typeof c.headers === 'object' ? Object.keys(c.headers) : [];
  return o;
}

/** the folder of a local / project request: one of yours, its real path */
function mcpFolder(b, deps) {
  if (b.cwd === undefined) return { real: null };
  if (typeof b.cwd !== 'string' || !path.isAbsolute(b.cwd) || b.cwd.includes('\0')) return { error: 'bad cwd' };
  const err = deps.folderError(b.cwd);
  return err ? { error: err } : { real: fs.realpathSync(b.cwd) };
}

export function mcpServers(b, deps) {
  const f = mcpFolder(b ?? {}, deps);
  if (f.error) return { code: 400, error: f.error };
  const cj = readJson(deps.claudeJson) ?? {};
  const out = [];
  for (const [n, c] of Object.entries(cj.mcpServers ?? {})) { const s = shapeServer(n, 'user', c); if (s) out.push(s); }
  if (f.real) {
    const p = cj.projects?.[f.real] ?? {};
    for (const [n, c] of Object.entries(p.mcpServers ?? {})) { const s = shapeServer(n, 'local', c); if (s) out.push(s); }
    const off = Array.isArray(p.disabledMcpjsonServers) ? p.disabledMcpjsonServers : [], on = Array.isArray(p.enabledMcpjsonServers) ? p.enabledMcpjsonServers : [];
    for (const [n, c] of Object.entries(readJson(path.join(f.real, '.mcp.json'), SETTINGS_MAX)?.mcpServers ?? {})) {
      const s = shapeServer(n, 'project', c);
      if (s) out.push({ ...s, approval: off.includes(n) ? 'off' : on.includes(n) || p.enableAllProjectMcpServers === true ? 'on' : 'ask' });
    }
  }
  return { code: 200, servers: out };
}

const cliError = r => ((r.err || r.out).trim().split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 300) || `claude exited with ${r.code}`);

export async function mcpAdd(b, deps) {
  if (!b || typeof b !== 'object') return { code: 400, error: 'bad body' };
  if (!['local', 'project', 'user'].includes(b.scope)) return { code: 400, error: 'bad scope' };
  const f = mcpFolder(b, deps);
  if (f.error) return { code: 400, error: f.error };
  if (b.scope !== 'user' && !f.real) return { code: 400, error: 'pick a project folder' };
  if (typeof b.name !== 'string' || !MCP_NAME.test(b.name)) return { code: 400, error: 'a name is letters, digits, - _ .' };
  if (!['stdio', 'http', 'sse'].includes(b.transport)) return { code: 400, error: 'bad transport' };
  const env = b.env ?? [], headers = b.headers ?? [];
  if (!Array.isArray(env) || env.length > 50 || !env.every(e => e && ENV_KEY.test(e.key) && typeof e.value === 'string' && e.value.length <= 4000 && !/[\0\n\r]/.test(e.value))) return { code: 400, error: 'bad environment variable' };
  if (!Array.isArray(headers) || headers.length > 50 || !headers.every(h => h && HEADER.test(h.name) && typeof h.value === 'string' && h.value.length <= 4000 && !/[\0\n\r]/.test(h.value))) return { code: 400, error: 'bad header' };
  const args = ['mcp', 'add', '-s', b.scope, '-t', b.transport, b.name];
  if (b.transport === 'stdio') {
    if (typeof b.command !== 'string' || !b.command.trim() || b.command.length > 1000 || /[\0\n\r]/.test(b.command)) return { code: 400, error: 'a command is needed' };
    if (b.args !== undefined && !strs(b.args, 100, 2000)) return { code: 400, error: 'bad arguments' };
    if (headers.length) return { code: 400, error: 'headers are for http / sse servers' };
    for (const e of env) args.push('-e', `${e.key}=${e.value}`);
    args.push('--', b.command, ...(b.args ?? []));
  } else {
    let u; try { u = new URL(b.url); } catch { return { code: 400, error: 'a URL is needed' }; }
    if (!/^https?:$/.test(u.protocol) || b.url.length > 2000) return { code: 400, error: 'an http(s) URL is needed' };
    if (env.length) return { code: 400, error: 'environment variables are for stdio servers' };
    args.push(b.url);
    for (const h of headers) args.push('-H', `${h.name}: ${h.value}`);
  }
  const r = await deps.run(args, f.real ?? deps.home ?? process.cwd());
  return r.code === 0 ? { code: 200, ok: true } : { code: 409, error: cliError(r) };
}

export async function mcpRemove(b, deps) {
  if (!b || typeof b !== 'object' || !['local', 'project', 'user'].includes(b.scope)) return { code: 400, error: 'bad scope' };
  if (typeof b.name !== 'string' || !MCP_NAME.test(b.name)) return { code: 400, error: 'bad name' };
  const f = mcpFolder(b, deps);
  if (f.error) return { code: 400, error: f.error };
  if (b.scope !== 'user' && !f.real) return { code: 400, error: 'pick a project folder' };
  const r = await deps.run(['mcp', 'remove', '-s', b.scope, b.name], f.real ?? deps.home ?? process.cwd());
  return r.code === 0 ? { code: 200, ok: true } : { code: 409, error: cliError(r) };
}

// ---- Plugins and marketplaces (Claude Code → Plugins) ----
// Everything goes through Claude Code's own `claude plugin …` (with --json). A plugin Claude Code installs by running a
// command from its marketplace is never accepted blindly (no -y): the command comes back to be shown to you, and only its
// sha256 (--accept-command) accepts exactly that command.
const PLUGIN_ID = /^[A-Za-z0-9][\w.-]{0,127}@[A-Za-z0-9][\w.-]{0,127}$/;
const MARKET = /^[A-Za-z0-9][\w.-]{0,127}$/;
const SHA = /^[0-9a-f]{64}$/;
// Claude Code prints its --json answer pretty-printed over many lines (verified with 2.1.339), sometimes after a progress
// line: the whole output first, then from the first line that opens an object or array; a lone line is never the answer
// (a string or number on its own line parses as JSON too).
const lastJson = out => {
  const t = String(out).trim();
  try { return JSON.parse(t); } catch { /* not one document */ }
  const lines = t.split('\n');
  for (let i = 0; i < lines.length; i++) { if (!/^\s*[[{]/.test(lines[i])) continue; try { return JSON.parse(lines.slice(i).join('\n')); } catch { /* not from here */ } }
  return null;
};

async function inFolder(b, deps) {
  if (b.scope === 'user' || b.scope === undefined) return { cwd: b.cwd === undefined ? deps.home : (mcpFolder(b, deps).real ?? deps.home) };
  const f = mcpFolder(b, deps);
  if (f.error) return { error: f.error };
  if (!f.real) return { error: 'pick a project folder' };
  return { cwd: f.real };
}

export async function pluginList(b, deps) {
  const f = mcpFolder(b ?? {}, deps);
  if (f.error) return { code: 400, error: f.error };
  const cwd = f.real ?? deps.home;
  const r = await deps.run(['plugin', 'list', '--available', '--json'], cwd, { maxBuffer: 64_000_000, timeout: 60_000 });
  if (r.code !== 0) return { code: 409, error: cliError(r) };
  const j = lastJson(r.out);
  if (!j || typeof j !== 'object' || (!Array.isArray(j) && !Array.isArray(j.installed))) return { code: 409, error: 'could not read the plugin list Claude Code printed — update Claude Code and try again' };
  const installed = (Array.isArray(j.installed) ? j.installed : Array.isArray(j) ? j : []).filter(p => p && typeof p.id === 'string').map(p => ({
    id: p.id, version: typeof p.version === 'string' ? p.version : '', scope: p.scope, enabled: p.enabled !== false,
    ...(p.projectEnabled ? { projectEnabled: true } : {}), mcpServers: p.mcpServers && typeof p.mcpServers === 'object' ? Object.keys(p.mcpServers) : [],
  }));
  const available = (Array.isArray(j.available) ? j.available : []).filter(p => p && typeof p.pluginId === 'string').map(p => ({
    id: p.pluginId, name: String(p.name ?? p.pluginId.split('@')[0]), description: String(p.description ?? '').slice(0, 300), marketplace: String(p.marketplaceName ?? p.pluginId.split('@')[1]),
    ...(Number.isFinite(p.installCount) ? { installs: p.installCount } : {}),
  }));
  const m = await deps.run(['plugin', 'marketplace', 'list', '--json'], cwd, { timeout: 30_000 });
  const ml = m.code === 0 ? lastJson(m.out) : null;
  const marketplaces = (Array.isArray(ml) ? ml : []).filter(x => x && typeof x.name === 'string').map(x => ({ name: x.name, source: String(x.repo ?? x.url ?? x.path ?? x.source ?? '') }));
  return { code: 200, installed, available, marketplaces };
}

const PLUGIN_ACTIONS = ['install', 'uninstall', 'enable', 'disable', 'update'];
export async function pluginAction(b, deps) {
  if (!b || typeof b !== 'object' || !PLUGIN_ACTIONS.includes(b.action)) return { code: 400, error: 'bad action' };
  if (typeof b.id !== 'string' || !PLUGIN_ID.test(b.id)) return { code: 400, error: 'a plugin is name@marketplace' };
  if (!['user', 'project', 'local'].includes(b.scope)) return { code: 400, error: 'bad scope' };
  if (b.acceptCommand !== undefined && (b.action !== 'install' && b.action !== 'update' || typeof b.acceptCommand !== 'string' || !SHA.test(b.acceptCommand))) return { code: 400, error: 'bad acceptCommand' };
  const f = await inFolder(b, deps);
  if (f.error) return { code: 400, error: f.error };
  const args = ['plugin', b.action, b.id, '-s', b.scope, '--json', ...(b.acceptCommand ? ['--accept-command', b.acceptCommand] : [])];
  const r = await deps.run(args, f.cwd, { timeout: 300_000 });
  const j = lastJson(r.out);
  const shown = j?.shownCommand;
  if (shown && typeof shown.command === 'string' && typeof shown.sha256 === 'string' && SHA.test(shown.sha256) && r.code !== 0) return { code: 409, error: 'this plugin installs by running a command — read it first', needsAccept: { command: shown.command.slice(0, 4000), sha256: shown.sha256 } };
  if (r.code !== 0) return { code: 409, error: typeof j?.error === 'string' ? j.error.slice(0, 300) : cliError(r) };
  return { code: 200, ok: true };
}

export async function marketplaceAction(b, deps) {
  if (!b || typeof b !== 'object') return { code: 400, error: 'bad body' };
  let args;
  if (b.action === 'add') {
    const s = b.source;
    const gh = typeof s === 'string' && /^[A-Za-z0-9][\w.-]{0,99}\/[A-Za-z0-9][\w.-]{0,99}(#[\w./-]{1,100})?$/.test(s);
    let web = false; try { web = typeof s === 'string' && s.length <= 2000 && /^https:$/.test(new URL(s).protocol); } catch { /* not a URL */ }
    if (!gh && !web) return { code: 400, error: 'a marketplace is a GitHub owner/repo or an https URL' };
    args = ['plugin', 'marketplace', 'add', s];
  } else if (b.action === 'update' || b.action === 'remove') {
    if (typeof b.name !== 'string' || !MARKET.test(b.name)) return { code: 400, error: 'bad name' };
    args = ['plugin', 'marketplace', b.action, b.name];
  } else return { code: 400, error: 'bad action' };
  const r = await deps.run(args, deps.home, { timeout: 300_000 });
  return r.code === 0 ? { code: 200, ok: true } : { code: 409, error: cliError(r) };
}
