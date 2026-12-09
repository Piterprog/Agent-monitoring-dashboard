import { useEffect, useMemo, useState, type ReactNode } from 'react';
import '../styles/config.css';
import { shortPath } from '../format';
import { ClaudeMemory, type MemoryApi } from '../components/ClaudeMemory';
import { ClaudeMcp, type McpApi } from '../components/ClaudeMcp';
import { ClaudePlugins, type PluginsApi } from '../components/ClaudePlugins';
import { ClaudeDefs, type DefsApi } from '../components/ClaudeDefs';
import { ClaudeHooks, type HooksApi } from '../components/ClaudeHooks';

/** A project in the picker: its path with home as ~, and its name only when the folder is called otherwise. */
export const folderLabel = (f: { cwd: string; name: string }) => {
  const path = shortPath(f.cwd);
  return f.cwd.split('/').pop() === f.name ? path : `${f.name} — ${path}`;
};

/** Claude Code → Settings: Claude Code's own settings.json, edited here and written to its file only on Apply (by the chat
 *  helper on your computer; the old file is kept as <file>.agents-view.bak). Only these keys are read or written; anything
 *  else in the file (env, hooks, apiKeyHelper …) stays as it is and never leaves it — only its names are listed. */
export interface CCValues {
  model?: string; effortLevel?: string; outputStyle?: string; alwaysThinkingEnabled?: boolean; cleanupPeriodDays?: number;
  permissions?: { defaultMode?: string; allow?: string[]; ask?: string[]; deny?: string[]; additionalDirectories?: string[] };
}
export interface CCFile { file: string; exists: boolean; plain: boolean; hash: string; values: CCValues; otherKeys: string[] }
export type CCScope = { scope: 'user' } | { scope: 'project' | 'local'; cwd: string };
export interface ConfigApi extends MemoryApi, McpApi, PluginsApi, DefsApi, HooksApi {
  readSettings: (s: CCScope) => Promise<CCFile>;
  writeSettings: (s: CCScope & { hash: string; set: Record<string, unknown> }) => Promise<CCFile>;
  folders: () => Promise<{ cwd: string; name: string }[]>;
}

type Key = 'model' | 'effortLevel' | 'outputStyle' | 'alwaysThinkingEnabled' | 'cleanupPeriodDays' | 'autoMemoryEnabled' | 'remoteControlAtStartup' | 'language' | 'permissions.defaultMode' | 'permissions.allow' | 'permissions.ask' | 'permissions.deny' | 'permissions.additionalDirectories';
const KEYS: Key[] = ['model', 'effortLevel', 'alwaysThinkingEnabled', 'permissions.defaultMode', 'permissions.allow', 'permissions.ask', 'permissions.deny', 'permissions.additionalDirectories', 'outputStyle', 'language', 'autoMemoryEnabled', 'remoteControlAtStartup', 'cleanupPeriodDays'];
type Flat = Partial<Record<Key, unknown>>;
const flat = (v: CCValues): Flat => {
  const o: Flat = {};
  for (const k of KEYS) { const [a, b] = k.split('.') as [string, string?]; const x = b ? (v as Record<string, Record<string, unknown> | undefined>)[a]?.[b] : (v as Record<string, unknown>)[a]; if (x !== undefined) o[k] = x; }
  return o;
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const LABEL: Record<Key, string> = {
  model: 'Model', effortLevel: 'Effort', alwaysThinkingEnabled: 'Thinking', autoMemoryEnabled: 'Auto memory', remoteControlAtStartup: 'Remote Control', language: 'Language', outputStyle: 'Output style', cleanupPeriodDays: 'Keep transcripts',
  'permissions.defaultMode': 'Default mode', 'permissions.allow': 'Allow rules', 'permissions.ask': 'Ask rules', 'permissions.deny': 'Deny rules', 'permissions.additionalDirectories': 'Extra folders',
};
const MODES: [string, string][] = [['default', 'Ask me'], ['acceptEdits', 'Accept edits'], ['plan', 'Plan'], ['auto', 'Auto']];
/** effortLevel in a settings file (max is only for a session: --effort, /effort), named as the chat names them */
const EFFORTS: [string, string][] = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['xhigh', 'Extra high']];
const MODELS = ['default', 'fable', 'opus', 'sonnet', 'haiku', 'opusplan', 'opus[1m]', 'sonnet[1m]'];
const STYLES = ['Default', 'Explanatory', 'Learning'];
/** a permission rule: a tool name (Bash, Read, mcp__server__tool, Skill …), then an optional specifier in parentheses */
export const ruleOk = (r: string) => r.length <= 500 && !/[\u0000-\u001f\u007f]/.test(r) && /^[A-Za-z][\w-]*(\(.+\))?$/s.test(r);
const dirOk = (d: string) => d.length > 0 && d.length <= 1000 && !/[\u0000-\u001f\u007f]/.test(d);
/** rules that let Claude run anything of a kind without asking */
const broad = (r: string) => /^(Bash|Write|Edit)(\(\*?\))?$/.test(r) || r === 'Bash(*)';

const SCOPES: [CCScope['scope'], string, string][] = [
  ['user', 'User', 'Every project on this computer (~/.claude/settings.json)'],
  ['project', 'Project', 'One project, shared with your team: .claude/settings.json (commit it)'],
  ['local', 'Local', 'One project, only you: .claude/settings.local.json (not committed)'],
];

function show(k: Key, v: unknown): string {
  if (v === undefined) return 'not set';
  if (k === 'permissions.defaultMode') return MODES.find(m => m[0] === v)?.[1] ?? String(v);
  if (k === 'alwaysThinkingEnabled') return v ? 'on' : 'off';
  if (k === 'cleanupPeriodDays') return `${v} days`;
  return String(v);
}
/** one line per change, as Apply will write it */
function changeText(k: Key, a: unknown, b: unknown): string {
  if (Array.isArray(a) || Array.isArray(b)) {
    const x = (a as string[] | undefined) ?? [], y = (b as string[] | undefined) ?? [];
    const add = y.filter(r => !x.includes(r)), rem = x.filter(r => !y.includes(r));
    return `${LABEL[k]}: ${[add.length ? `+ ${add.join(', ')}` : '', rem.length ? `− ${rem.join(', ')}` : ''].filter(Boolean).join(' · ') || 'reordered'}`;
  }
  return `${LABEL[k]}: ${show(k, a)} → ${show(k, b)}`;
}

type Section = 'settings' | 'memory' | 'defs' | 'hooks' | 'mcp' | 'plugins';

/** the chat helper on this computer reads and writes Claude Code's files: without it the screen says what to do (one notice,
 *  the same as the chat's) and asks for nothing; `notice` alone (ok) is a warning, e.g. a helper started from an older version */
export interface HelperState { ok: boolean; notice?: ReactNode }

/** unsaved Settings changes per file (scope + folder), kept while you look at another section; dropped if the file changed */
const keptDrafts = new Map<string, { hash: string; draft: Flat }>();
const CWD_KEY = 'av.config.cwd';
/** tests: start from nothing kept */
export const forgetConfigDrafts = () => keptDrafts.clear();

/** #/claude-code/<section>[/<kind>] → that section (kept for the tab, with the kind for Agents & skills); else null */
function fromLink(): Section | null {
  const m = /^#\/(?:claude-code|config)\/(settings|memory|defs|hooks|mcp|plugins)(?:\/(agent|skill|command|style))?/.exec(typeof location === 'undefined' ? '' : location.hash);
  if (!m) return null;
  try { sessionStorage.setItem('av.config.section', m[1]!); if (m[2]) sessionStorage.setItem('av.config.defType', m[2]); } catch { /* private mode */ }
  return m[1] as Section;
}

export function ClaudeConfig({ api, helper }: { api: ConfigApi; helper?: HelperState }) {
  const off = !!helper && !helper.ok;
  const [section, setSectionState] = useState<Section>(() => {
    // a link to one section (#/claude-code/defs/skill, from Extensions) wins over the one you had open
    const m = fromLink();
    if (m) return m;
    try { const v = sessionStorage.getItem('av.config.section'); return v === 'memory' || v === 'defs' || v === 'hooks' || v === 'mcp' || v === 'plugins' ? v : 'settings'; } catch { return 'settings'; } });
  const setSection = (v: Section) => { setSectionState(v); try { sessionStorage.setItem('av.config.section', v); } catch { /* private mode */ } };
  const [linkN, setLinkN] = useState(0); // a link followed while open (Ctrl K) opens its part too
  useEffect(() => {
    const h = () => { const m = fromLink(); if (m) { setSectionState(m); setLinkN(n => n + 1); } };
    window.addEventListener('hashchange', h); return () => window.removeEventListener('hashchange', h);
  }, []);
  const [scope, setScope] = useState<CCScope['scope']>('user');
  const [cwd, setCwdState] = useState(() => { try { return sessionStorage.getItem(CWD_KEY) ?? ''; } catch { return ''; } });
  const setCwd = (v: string | ((c: string) => string)) => setCwdState(c => { const n = typeof v === 'function' ? v(c) : v; try { sessionStorage.setItem(CWD_KEY, n); } catch { /* private mode */ } return n; });
  const [folders, setFolders] = useState<{ cwd: string; name: string }[]>([]);
  const [styles, setStyles] = useState<string[]>([]);
  const [file, setFile] = useState<CCFile | null>(null);
  const [draft, setDraft] = useState<Flat>({});
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [reload, setReload] = useState(0);
  const target: CCScope | null = scope === 'user' ? { scope } : cwd ? { scope, cwd } : null;
  const tkey = scope === 'user' ? 'user' : `${scope}:${cwd}`; // the folder matters only for project / local

  // your own output styles (Agents & skills) are offered next to Claude Code's built-in ones
  useEffect(() => { if (off || section !== 'settings') return; api.defsList(cwd || undefined).then(r => setStyles(r.items.filter(i => i.type === 'style').map(i => i.name))).catch(() => {}); }, [api, cwd, off, section]);
  useEffect(() => { api.folders().then(f => { setFolders(f); setCwd(c => (c && f.some(x => x.cwd === c) ? c : f[0]?.cwd || '')); }).catch(() => setFolders([])); }, [api]);
  useEffect(() => {
    if (!target || off) { setFile(null); return; }
    let live = true;
    setErr(''); setFile(null);
    api.readSettings(target).then(f => { if (live) { const k = keptDrafts.get(tkey); setFile(f); setDraft(k && k.hash === f.hash ? k.draft : flat(f.values)); } }).catch(e => { if (live) setErr(String((e as Error).message || e)); });
    return () => { live = false; };
  }, [api, tkey, reload, off]); // eslint-disable-line react-hooks/exhaustive-deps

  const orig = useMemo(() => (file ? flat(file.values) : {}), [file]);
  const changes = KEYS.filter(k => !same(orig[k], draft[k]));
  useEffect(() => { if (!file) return; if (changes.length) keptDrafts.set(tkey, { hash: file.hash, draft }); else keptDrafts.delete(tkey); }, [draft, file]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: Key, v: unknown) => { setSaved(false); setDraft(d => { const n = { ...d }; if (v === undefined || v === '' || (Array.isArray(v) && !v.length && orig[k] === undefined)) delete n[k]; else n[k] = v; return n; }); };
  const readOnly = !!file && !file.plain;

  const apply = async () => {
    if (!file || !target || !changes.length) return;
    setBusy(true); setErr('');
    try {
      const f = await api.writeSettings({ ...target, hash: file.hash, set: Object.fromEntries(changes.map(k => { const v = draft[k]; return [k, v === undefined || (Array.isArray(v) && !v.length) ? null : v]; })) });
      setFile(f); setDraft(flat(f.values)); setSaved(true);
    } catch (e) { setErr(String((e as Error).message || e)); } finally { setBusy(false); }
  };
  const stale = /changed since you opened it/.test(err);
  const mode = draft['permissions.defaultMode'] as string | undefined;

  const scopeBar = (
      <div className="ccfg-scope">
      <div className="seg" role="radiogroup" aria-label="Where the settings apply">{SCOPES.map(([id, name, tip]) => <button key={id} type="button" role="radio" aria-checked={scope === id} className={scope === id ? 'on' : ''} title={tip} onClick={() => { setScope(id); setSaved(false); }}>{name}</button>)}</div>
      {scope !== 'user' && (folders.length
        ? <label className="ccfg-folder">Project <select aria-label="Project folder" title={cwd} value={cwd} onChange={e => { setCwd(e.target.value); setSaved(false); }}>{folders.map(f => <option key={f.cwd} value={f.cwd}>{folderLabel(f)}</option>)}</select></label>
        : <span className="sub">No project folders yet — start a session in one first.</span>)}
      <small className="sub ccfg-tip">{SCOPES.find(s => s[0] === scope)![2]}. {section === 'hooks' ? 'Hooks from user, project and local files all run.' : 'Project and local settings win over user settings; rule lists add up.'}</small>
    </div>
  );

  return (
    <div className="ccfg">
      <div className="hf"><div className="ptitle" style={{ marginRight: 'auto' }}><h1>Claude Code</h1>
        <div className="psub">Claude Code’s own config — the same files its /config, /memory, /agents, /hooks, /mcp and /plugin change. The chat helper writes them on this computer and keeps the old version as a backup; most changes reach running sessions at once, the rest the next session.</div></div></div>
      <div className="seg ccfg-sec" role="tablist" aria-label="Claude Code">{([['settings', 'Settings'], ['memory', 'Memory'], ['defs', 'Agents & skills'], ['hooks', 'Hooks'], ['mcp', 'MCP servers'], ['plugins', 'Plugins']] as const).map(([id, name]) => <button key={id} type="button" role="tab" aria-selected={section === id} className={section === id ? 'on' : ''} onClick={() => setSection(id)}>{name}</button>)}</div>
      {helper?.notice && <div className="ccfg-helper">{off && <p className="sub">Claude Code’s files are read and written on this computer by the chat helper — the dashboard in Docker only reads them. This section opens as soon as it runs.</p>}{helper.notice}</div>}
      {off ? null : section === 'defs' ? <>
        <div className="ccfg-scope">{folders.length ? <label className="ccfg-folder">Project <select aria-label="Project folder" title={cwd} value={cwd} onChange={e => setCwd(e.target.value)}>{folders.map(f => <option key={f.cwd} value={f.cwd}>{folderLabel(f)}</option>)}</select></label> : null}</div>
        <ClaudeDefs key={linkN} api={api} cwd={cwd || undefined} />
      </> : section === 'hooks' ? <>
        {scopeBar}
        {target && <ClaudeHooks api={api} target={target} where={scope === 'user' ? '~/.claude/settings.json' : `.claude/${scope === 'project' ? 'settings.json' : 'settings.local.json'}`} />}
      </> : section === 'plugins' ? <>
        <div className="ccfg-scope">{folders.length ? <label className="ccfg-folder">Project <select aria-label="Project folder" title={cwd} value={cwd} onChange={e => setCwd(e.target.value)}>{folders.map(f => <option key={f.cwd} value={f.cwd}>{folderLabel(f)}</option>)}</select></label> : null}
          <small className="sub ccfg-tip">Plugins bring skills, agents, commands, hooks and MCP servers in one package. Everything here runs Claude Code’s own <code>claude plugin</code>.</small></div>
        <ClaudePlugins api={api} cwd={cwd || undefined} />
      </> : section === 'mcp' ? <>
        <div className="ccfg-scope">{folders.length ? <label className="ccfg-folder">Project <select aria-label="Project folder" title={cwd} value={cwd} onChange={e => setCwd(e.target.value)}>{folders.map(f => <option key={f.cwd} value={f.cwd}>{folderLabel(f)}</option>)}</select></label> : null}</div>
        <ClaudeMcp api={api} cwd={cwd || undefined} />
      </> : section === 'memory' ? <>
        <div className="ccfg-scope">{folders.length ? <label className="ccfg-folder">Project <select aria-label="Project folder" title={cwd} value={cwd} onChange={e => { setCwd(e.target.value); setSaved(false); }}>{folders.map(f => <option key={f.cwd} value={f.cwd}>{folderLabel(f)}</option>)}</select></label> : <span className="sub">No project folders yet — your own files are below; start a session in a project to see its files.</span>}
          <small className="sub ccfg-tip">What Claude reads at the start of every session: your CLAUDE.md and rules, this project’s, and Claude’s own notes for it. <code>@path</code> imports another file.</small></div>
        <ClaudeMemory api={api} cwd={cwd || undefined} />
      </> : <>
      {scopeBar}
      {err && !stale && <div className="ccfg-err" role="alert">{err}</div>}
      {stale && <div className="ccfg-err" role="alert">The file changed since you opened it (Claude Code or an editor wrote it). <button type="button" className="btn tiny" onClick={() => setReload(n => n + 1)}>Reload</button> — your unsaved changes are dropped.</div>}
      {file && (changes.length > 0 || saved) && <div className="ccfg-bar" role="region" aria-label="Changes to apply">
        {changes.length ? <>
          <div className="ccfg-diff"><b>{changes.length === 1 ? '1 change' : `${changes.length} changes`}</b> to {scope === 'user' ? 'your user settings' : scope === 'project' ? 'the project\'s shared settings' : 'your local project settings'} (<span className="mono">{shortPath(file.file)}</span>)
            <ul>{changes.map(k => <li key={k}>{changeText(k, orig[k], draft[k])}</li>)}</ul></div>
          <button type="button" className="btn" onClick={() => setDraft(flat(file.values))} disabled={busy}>Discard</button>
          <button type="button" className="btn pri" onClick={() => void apply()} disabled={busy || readOnly}>{busy ? 'Applying…' : 'Apply'}</button>
        </> : <span className="ccfg-ok" role="status">✓ Saved — new Claude Code sessions use it.</span>}
      </div>}
      {!file && !err && target && <div className="card skel" style={{ height: 240 }} />}
      {file && <>
        <div className="ccfg-file sub"><span className="mono">{file.file}</span>{!file.exists && ' · not created yet — Apply creates it'}
          {file.otherKeys.length > 0 && <> · also in this file, left as they are: <span className="mono">{file.otherKeys.join(', ')}</span></>}</div>
        {readOnly && <div className="ccfg-err" role="status">This file is not plain JSON (comments or a typo), so it is shown read-only — fix it in an editor or with /config in Claude Code.</div>}
        <fieldset className="ccfg-grid" disabled={readOnly || busy}>
          <section className="card"><h3 aria-level={2}>Model & thinking</h3>
            <label className="ccfg-row"><span>Model</span>
              <input list="ccfg-models" value={(draft.model as string) ?? ''} placeholder="Claude Code’s default" onChange={e => set('model', e.target.value.trim())} aria-label="Model" spellCheck={false} />
              <datalist id="ccfg-models">{MODELS.map(m => <option key={m} value={m} />)}</datalist></label>
            <label className="ccfg-row"><span>Effort</span>
              <select aria-label="Effort" value={(draft.effortLevel as string) ?? ''} onChange={e => set('effortLevel', e.target.value || undefined)}><option value="">Claude Code’s default</option>{EFFORTS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}{typeof draft.effortLevel === 'string' && !EFFORTS.some(e => e[0] === draft.effortLevel) && <option value={draft.effortLevel as string} disabled>{draft.effortLevel as string} (Claude Code skips it here)</option>}</select></label>
            <label className="ccfg-row"><span>Thinking</span>
              <select aria-label="Thinking" value={draft.alwaysThinkingEnabled === undefined ? '' : draft.alwaysThinkingEnabled ? 'on' : 'off'} onChange={e => set('alwaysThinkingEnabled', e.target.value === '' ? undefined : e.target.value === 'on')}><option value="">Claude Code’s default</option><option value="on">Always on</option><option value="off">Off</option></select></label>
          </section>
          <section className="card"><h3 aria-level={2}>Output & history</h3>
            <label className="ccfg-row"><span>Output style</span>
              <input list="ccfg-styles" value={(draft.outputStyle as string) ?? ''} placeholder="Default" onChange={e => set('outputStyle', e.target.value.trim())} aria-label="Output style" spellCheck={false} />
              <datalist id="ccfg-styles">{[...STYLES, ...styles.filter(x => !STYLES.includes(x))].map(m => <option key={m} value={m} />)}</datalist></label>
            <label className="ccfg-row"><span>Language</span>
              <input value={(draft.language as string) ?? ''} placeholder="Claude Code’s default" onChange={e => set('language', e.target.value.trim() || undefined)} aria-label="Language" title="The language Claude answers in, e.g. russian or japanese" /></label>
            <label className="ccfg-row"><span>Auto memory</span>
              <select aria-label="Auto memory" value={draft.autoMemoryEnabled === undefined ? '' : draft.autoMemoryEnabled ? 'on' : 'off'} onChange={e => set('autoMemoryEnabled', e.target.value === '' ? undefined : e.target.value === 'on')}><option value="">Claude Code’s default</option><option value="on">On — Claude keeps notes per project</option><option value="off">Off</option></select></label>
            {scope === 'user' && <>
              <label className="ccfg-row"><span>Remote Control</span>
                <select aria-label="Remote Control" value={draft.remoteControlAtStartup === undefined ? '' : draft.remoteControlAtStartup ? 'on' : 'off'} onChange={e => set('remoteControlAtStartup', e.target.value === '' ? undefined : e.target.value === 'on')}><option value="">Claude Code’s default (off)</option><option value="on">On for every session</option><option value="off">Off</option></select></label>
              {draft.remoteControlAtStartup === true && <small className="sub">Every session you start in a terminal can be continued at claude.ai/code or in the Claude app; its conversation goes through Anthropic’s servers while connected. Needs a claude.ai login.</small>}
            </>}
            <label className="ccfg-row"><span>Keep transcripts</span>
              <span className="ccfg-num"><input type="number" min={1} max={3650} aria-label="Keep transcripts (days)" value={(draft.cleanupPeriodDays as number) ?? ''} placeholder="30" onChange={e => { const n = Number(e.target.value); set('cleanupPeriodDays', e.target.value === '' ? undefined : Number.isInteger(n) && n >= 1 && n <= 3650 ? n : draft.cleanupPeriodDays); }} /> days</span></label>
            <small className="sub">Claude Code deletes older transcripts at start — sessions then leave this dashboard’s history too.</small>
          </section>
          <section className="card ccfg-perm"><h3 aria-level={2}>Permissions</h3>
            <label className="ccfg-row"><span>Default mode</span>
              <select aria-label="Default mode" value={mode ?? ''} onChange={e => set('permissions.defaultMode', e.target.value || undefined)}>
                <option value="">Claude Code’s default</option>
                {MODES.map(([v, n]) => <option key={v} value={v} disabled={v === 'auto' && scope !== 'user' && mode !== 'auto'}>{v === 'auto' && scope !== 'user' ? 'Auto — only in User settings' : n}</option>)}
                {mode && !MODES.some(m => m[0] === mode) && <option value={mode} disabled>{mode} (set outside the dashboard)</option>}
              </select></label>
            {mode === 'auto' && scope !== 'user' && <small className="sub warnc">Claude Code ignores Auto in a project’s files — set it in User, or pick another mode here.</small>}
            {mode && !MODES.some(m => m[0] === mode) && <small className="sub warnc">This file starts sessions in {mode}. The dashboard never sets that mode; pick another one to replace it.</small>}
            <div className="ccfg-rules">
              <RuleList k="permissions.allow" title="Allow" hint="Runs without asking" value={draft['permissions.allow'] as string[] | undefined} onChange={v => set('permissions.allow', v)} />
              <RuleList k="permissions.ask" title="Ask" hint="Always asks, even if allowed elsewhere" value={draft['permissions.ask'] as string[] | undefined} onChange={v => set('permissions.ask', v)} />
              <RuleList k="permissions.deny" title="Deny" hint="Never allowed — wins over everything" value={draft['permissions.deny'] as string[] | undefined} onChange={v => set('permissions.deny', v)} />
            </div>
            <RuleList k="permissions.additionalDirectories" title="Extra folders" hint="Folders outside the project Claude may read and edit" placeholder="../docs, ~/shared or /opt/data" check={dirOk} value={draft['permissions.additionalDirectories'] as string[] | undefined} onChange={v => set('permissions.additionalDirectories', v)} />
          </section>
        </fieldset>
      </>}
      </>}
    </div>
  );
}

function RuleList({ k, title, hint, value, onChange, placeholder = 'Bash(npm test *) · Read(./src/**) · mcp__github', check = ruleOk }: { k: string; title: string; hint: string; value?: string[]; onChange: (v: string[]) => void; placeholder?: string; check?: (s: string) => boolean }) {
  const [text, setText] = useState('');
  const list = value ?? [];
  const t = text.trim();
  const bad = t !== '' && (!check(t) || list.includes(t));
  const add = () => { if (!t || bad) return; onChange([...list, t]); setText(''); };
  return (
    <div className="ccfg-list" data-key={k}>
      <div className="ccfg-lh"><b>{title}</b> <small className="sub">{hint}</small></div>
      {list.length ? <ul aria-label={`${title} rules`}>{list.map(r => <li key={r} className={broad(r) && k === 'permissions.allow' ? 'broad' : ''}>
        <code title={broad(r) && k === 'permissions.allow' ? 'Lets Claude do this anywhere without asking' : undefined}>{r}</code>
        <button type="button" className="ccfg-x" aria-label={`Remove ${r}`} onClick={() => onChange(list.filter(x => x !== r))}>×</button></li>)}</ul>
        : <div className="sub ccfg-none">None</div>}
      <div className="ccfg-add"><input aria-label={`New ${title.toLowerCase()} rule`} value={text} placeholder={placeholder} spellCheck={false} aria-invalid={bad} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
        <button type="button" className="btn tiny" onClick={add} disabled={!t || bad}>Add</button></div>
      {bad && <small className="bad">{list.includes(t) ? 'Already in the list.' : check === ruleOk ? 'A rule is a tool name, then what it applies to in parentheses — e.g. Bash(git diff *).' : 'An absolute folder, or one under ~/.'}</small>}
      {k === 'permissions.allow' && list.some(broad) && <small className="sub warnc">A rule without a specifier lets Claude use that tool anywhere without asking.</small>}
    </div>
  );
}
