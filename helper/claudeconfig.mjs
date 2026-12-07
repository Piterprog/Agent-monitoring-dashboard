// Claude Code's own settings, edited from the dashboard (Claude Code → Settings). Runs on the host, inside the chat helper:
// the container only reads ~/.claude. Only the keys below are read back or written; everything else in the file (env,
// apiKeyHelper, hooks, …) is kept as it is and never sent anywhere — only its key names are listed.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
/** never bypassPermissions (nor dontAsk) from here: the dashboard does not hand out "never ask" */
const DEFAULT_MODES = ['default', 'acceptEdits', 'plan', 'auto'];
const plain = (s, max) => typeof s === 'string' && s.length > 0 && s.length <= max && !/[\u0000-\u001f\u007f]/.test(s);
/** a permission rule: a tool name (Bash, Read, mcp__server__tool, Skill …) and an optional specifier in parentheses */
const ruleOk = r => plain(r, 500) && /^[A-Za-z][\w-]*(\(.+\))?$/s.test(r);
const list = (ok, max) => v => Array.isArray(v) && v.length <= max && v.every(ok) && new Set(v).size === v.length;
const dirOk = d => plain(d, 1000) && (path.isAbsolute(d) || d.startsWith('~/'));

/** the keys the dashboard edits, by their place in the file, and what each may hold */
export const SETTINGS_KEYS = {
  model: v => plain(v, 64) && /^[a-z0-9][a-z0-9.\-[\]]*$/.test(v),
  effortLevel: v => EFFORTS.includes(v),
  outputStyle: v => plain(v, 64),
  alwaysThinkingEnabled: v => typeof v === 'boolean',
  cleanupPeriodDays: v => Number.isInteger(v) && v >= 1 && v <= 3650,
  'permissions.defaultMode': v => DEFAULT_MODES.includes(v),
  'permissions.allow': list(ruleOk, 500),
  'permissions.ask': list(ruleOk, 500),
  'permissions.deny': list(ruleOk, 500),
  'permissions.additionalDirectories': list(dirOk, 100),
};

/** where a scope's settings live: user = ~/.claude/settings.json; project / local = <folder>/.claude/settings(.local).json */
export function settingsFile(b, { claudeDir, folderError }) {
  if (!b || typeof b !== 'object') return { error: 'bad body' };
  if (b.scope === 'user') return { file: path.join(claudeDir, 'settings.json') };
  if (b.scope !== 'project' && b.scope !== 'local') return { error: 'bad scope' };
  if (typeof b.cwd !== 'string' || !path.isAbsolute(b.cwd) || b.cwd.includes('\0')) return { error: 'bad cwd' };
  const err = folderError(b.cwd);
  if (err) return { error: err };
  return { file: path.join(fs.realpathSync(b.cwd), '.claude', b.scope === 'project' ? 'settings.json' : 'settings.local.json') };
}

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
  let text = null;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') return { error: `cannot read ${file}` }; }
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
  if (f.error) return { code: 400, error: f.error };
  const l = load(f.file);
  if (l.error) return { code: 409, error: l.error };
  return view(f.file, l);
}

/** set: { 'permissions.allow': [...], model: 'opus', … } — null removes the key. Refused when the file changed since it
 *  was read (hash), or is not plain JSON. The old file is kept as <file>.agents-view.bak; the new one replaces it at once. */
export function writeSettings(b, deps) {
  const f = settingsFile(b, deps);
  if (f.error) return { code: 400, error: f.error };
  const set = b.set;
  if (!set || typeof set !== 'object' || Array.isArray(set) || !Object.keys(set).length) return { code: 400, error: 'nothing to change' };
  for (const [k, v] of Object.entries(set)) {
    if (!Object.hasOwn(SETTINGS_KEYS, k)) return { code: 400, error: `${k} cannot be changed from here` };
    if (v !== null && !SETTINGS_KEYS[k](v)) return { code: 400, error: `bad ${k}` };
  }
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
    const tmp = `${f.file}.${process.pid}.agents-view.tmp`;
    const out = JSON.stringify(next, null, 2) + '\n';
    fs.writeFileSync(tmp, out, { mode });
    fs.renameSync(tmp, f.file);
    return view(f.file, { text: out, obj: next, isPlain: true });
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
    for (const c of new Set([real, b.cwd])) dirs.push([path.join(claudeDir, 'projects', encodeCwd(c), 'memory'), 'auto']);
  }
  return { fixed, dirs, ruleDirs };
}
const isFile = p => { try { return fs.lstatSync(p).isFile(); } catch { return false; } };
const exists = p => { try { fs.lstatSync(p); return true; } catch { return false; } };

export function memoryFiles(b, deps) {
  const pl = memoryPlaces(b ?? {}, deps);
  if (pl.error) return { code: 400, error: pl.error };
  const files = [];
  for (const [p, kind] of pl.fixed) {
    // .claude/CLAUDE.md is listed only when it is there (CLAUDE.md in the folder is the usual place)
    if (p.endsWith(`${path.sep}.claude${path.sep}CLAUDE.md`) && !isFile(p)) continue;
    files.push({ path: p, kind, name: path.basename(p), exists: isFile(p), size: isFile(p) ? fs.statSync(p).size : 0 });
  }
  for (const [d, kind] of pl.dirs) {
    let names = [];
    try { names = fs.readdirSync(d).filter(n => MD_NAME.test(n) && isFile(path.join(d, n))).sort(); } catch { /* none */ }
    for (const n of names) if (!files.some(f => f.path === path.join(d, n))) files.push({ path: path.join(d, n), kind, name: n, exists: true, size: fs.statSync(path.join(d, n)).size });
  }
  return { code: 200, files, ruleDirs: pl.ruleDirs };
}

/** the file's kind when it is one of the memory files of this request, else null */
function memoryKind(p, b, deps) {
  if (typeof p !== 'string' || !path.isAbsolute(p) || p.includes('\0') || path.normalize(p) !== p) return null;
  const pl = memoryPlaces(b, deps);
  if (pl.error) return null;
  let kind = pl.fixed.find(([f]) => f === p)?.[1] ?? null;
  if (!kind && MD_NAME.test(path.basename(p))) kind = pl.dirs.find(([d]) => d === path.dirname(p))?.[1] ?? null;
  if (!kind) return null;
  if (exists(p) && !isFile(p)) return null; // a link or a folder: never followed
  return kind;
}

export function readMemory(b, deps) {
  const kind = memoryKind(b?.path, b ?? {}, deps);
  if (!kind) return { code: 400, error: 'not a memory file of yours' };
  if (!isFile(b.path)) return { code: 200, path: b.path, kind, exists: false, text: '', hash: 'none' };
  if (fs.statSync(b.path).size > MEM_MAX) return { code: 409, error: 'this file is too large to edit here' };
  const text = fs.readFileSync(b.path, 'utf8');
  return { code: 200, path: b.path, kind, exists: true, text, hash: hashOf(text) };
}

export function writeMemory(b, deps) {
  const kind = memoryKind(b?.path, b ?? {}, deps);
  if (!kind) return { code: 400, error: 'not a memory file of yours' };
  if (typeof b.text !== 'string' || b.text.length > MEM_MAX || b.text.includes('\0')) return { code: 400, error: 'bad text' };
  if (typeof b.hash !== 'string') return { code: 400, error: 'bad hash' };
  let cur = null;
  if (isFile(b.path)) cur = fs.readFileSync(b.path, 'utf8');
  if (hashOf(cur) !== b.hash) return { code: 409, error: 'the file changed since you opened it — reload and try again' };
  try {
    fs.mkdirSync(path.dirname(b.path), { recursive: true });
    if (cur !== null) backup(b.path, cur, deps);
    const tmp = `${b.path}.${process.pid}.agents-view.tmp`;
    fs.writeFileSync(tmp, b.text, { mode: cur !== null ? fs.statSync(b.path).mode & 0o777 : 0o644 });
    fs.renameSync(tmp, b.path);
  } catch (e) { return { code: 500, error: `could not write ${b.path}: ${e.message}` }; }
  return { code: 200, path: b.path, kind, exists: true, text: b.text, hash: hashOf(b.text) };
}
