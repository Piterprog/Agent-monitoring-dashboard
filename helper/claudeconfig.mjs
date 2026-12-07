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
    if (l.text !== null) fs.writeFileSync(`${f.file}.agents-view.bak`, l.text, { mode: 0o600 });
    const tmp = `${f.file}.${process.pid}.agents-view.tmp`;
    const out = JSON.stringify(next, null, 2) + '\n';
    fs.writeFileSync(tmp, out, { mode });
    fs.renameSync(tmp, f.file);
    return view(f.file, { text: out, obj: next, isPlain: true });
  } catch (e) { return { code: 500, error: `could not write ${f.file}: ${e.message}` }; }
}
