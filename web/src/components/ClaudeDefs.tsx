import { useEffect, useMemo, useRef, useState } from 'react';
import { SCOPE_LABEL, SCOPE_SHORT } from '../ccScopes';
import { Md } from './Markdown';
import { lineDelta } from './ClaudeMemory';
import { fieldOf, simpleFields, splitDoc, withBody, withField } from '../frontMatter';

/** Claude Code → Agents & skills: your sub-agents, skills, slash commands and output styles, and one project's — the Markdown
 *  files Claude Code reads from ~/.claude and <folder>/.claude. A form for the front matter Claude Code uses (name,
 *  description, tools, model …) over the body; or the whole file as text. Saved by the chat helper with a backup; refused when
 *  the file changed meanwhile. */
export type DefType = 'agent' | 'skill' | 'command' | 'style';
export type DefScope = 'user' | 'project';
export interface DefItem { type: DefType; scope: DefScope; name: string; path: string; description: string }
export interface DefDoc { path: string; type: DefType; scope: DefScope; exists: boolean; text: string; hash: string }
export interface DefsApi {
  defsList: (cwd?: string) => Promise<{ items: DefItem[]; dirs: Record<DefType, { user: string; project?: string }> }>;
  defRead: (path: string, cwd?: string) => Promise<DefDoc>;
  defWrite: (b: { path: string; cwd?: string; hash: string; text: string }) => Promise<DefDoc>;
  defDelete: (b: { path: string; cwd?: string; hash: string }) => Promise<void>;
}

interface Field { key: string; label: string; hint: string; options?: [string, string][] }
const opt = (...v: string[]): [string, string][] => v.map(x => [x, x || 'Default']);
const TYPES: Record<DefType, { tab: string; one: string; about: string; use: (n: string) => string; fields: Field[]; nameOk: RegExp; template: (n: string) => string }> = {
  agent: {
    tab: 'Agents', one: 'agent', about: 'Sub-agents with their own instructions, tools and model. Claude hands a task to one when its description fits, or when you ask for it by name.',
    use: n => `Claude uses it on its own when the description fits — or ask: “use the ${n} agent”.`,
    fields: [{ key: 'name', label: 'Name', hint: 'lowercase-with-dashes' }, { key: 'description', label: 'When to use it', hint: 'Use this agent when … — Claude reads this to decide' },
      { key: 'tools', label: 'Tools', hint: 'Read, Grep, Glob, Bash — empty = every tool' }, { key: 'model', label: 'Model', hint: '', options: opt('', 'inherit', 'fable', 'opus', 'sonnet', 'haiku') },
      { key: 'color', label: 'Color', hint: 'how it shows in Claude Code', options: opt('', 'red', 'blue', 'green', 'yellow', 'purple', 'orange', 'pink', 'cyan') }],
    nameOk: /^[a-z0-9][a-z0-9-]{0,63}$/,
    template: n => `---\nname: ${n}\ndescription: Use this agent when …\ntools: Read, Grep, Glob\nmodel: inherit\n---\n\nYou are a … Your job is to …\n`,
  },
  skill: {
    tab: 'Skills', one: 'skill', about: 'Know-how Claude loads when a task needs it: a SKILL.md (and any files next to it) in its own folder. Claude picks a skill by its description; you can also type /name.',
    use: n => `Claude loads it when the description fits a task — or type /${n}.`,
    fields: [{ key: 'name', label: 'Name', hint: 'lowercase-with-dashes' }, { key: 'description', label: 'What it does and when', hint: 'Claude reads this to decide when to load it' },
      { key: 'allowed-tools', label: 'Allowed tools', hint: 'optional — tools it may use without asking' },
      { key: 'disable-model-invocation', label: 'Who starts it', hint: '', options: [['', 'Claude, when it fits — or you with /name'], ['true', 'Only you, with /name']] }],
    nameOk: /^[a-z0-9][a-z0-9-]{0,63}$/,
    template: n => `---\nname: ${n}\ndescription: What this skill does and when Claude should use it\n---\n\n# ${n}\n\n1. …\n`,
  },
  command: {
    tab: 'Commands', one: 'command', about: 'Your own slash commands: a prompt you start with /name, here in the chat or in the terminal. $ARGUMENTS is what you type after it.',
    use: n => `Type /${n} in a session — in the dashboard’s chat too.`,
    fields: [{ key: 'description', label: 'Description', hint: 'shown in the / menu' }, { key: 'argument-hint', label: 'Argument hint', hint: '[issue-number]' },
      { key: 'allowed-tools', label: 'Allowed tools', hint: 'optional — e.g. Bash(git status *)' }, { key: 'model', label: 'Model', hint: '', options: opt('', 'fable', 'opus', 'sonnet', 'haiku') }],
    nameOk: /^[A-Za-z0-9_][\w.-]{0,63}$/,
    template: () => `---\ndescription: …\nargument-hint: [what to pass]\n---\n\n… $ARGUMENTS\n`,
  },
  style: {
    tab: 'Output styles', one: 'output style', about: 'Change how Claude answers (its system prompt’s style) — for teaching, reviewing, or anything else you need.',
    use: n => `Pick it with /output-style ${n} — or in Settings → Output style.`,
    fields: [{ key: 'name', label: 'Name', hint: 'as shown in /output-style' }, { key: 'description', label: 'Description', hint: 'one line' },
      { key: 'keep-coding-instructions', label: 'Coding instructions', hint: '', options: [['', 'Replaced by this style'], ['true', 'Kept — this style adds to them']] }],
    nameOk: /^[A-Za-z0-9_][\w.-]{0,63}$/,
    template: n => `---\nname: ${n}\ndescription: …\nkeep-coding-instructions: true\n---\n\nYou answer …\n`,
  },
};
const ORDER: DefType[] = ['agent', 'skill', 'command', 'style'];
const SCOPES: [DefScope, string][] = [['user', SCOPE_LABEL.user], ['project', SCOPE_LABEL.project]];

const defDrafts = new Map<string, string>();

export function ClaudeDefs({ api, cwd }: { api: DefsApi; cwd?: string }) {
  const [type, setTypeState] = useState<DefType>(() => { try { const v = sessionStorage.getItem('av.config.defType'); return ORDER.includes(v as DefType) ? v as DefType : 'agent'; } catch { return 'agent'; } });
  const setType = (t: DefType) => { setTypeState(t); try { sessionStorage.setItem('av.config.defType', t); } catch { /* private mode */ } };
  const [items, setItems] = useState<DefItem[] | null>(null);
  const [dirs, setDirs] = useState<Partial<Record<DefType, { user: string; project?: string }>>>({});
  const [sel, setSel] = useState('');
  const [doc, setDoc] = useState<DefDoc | null>(null);
  const [drafts, setDraftsState] = useState<Map<string, string>>(() => new Map(defDrafts));
  // unsaved text outlives this section (another section, another screen) until saved or dropped
  const setDrafts = (f: (m: Map<string, string>) => Map<string, string>) => setDraftsState(m => { const n = f(m); defDrafts.clear(); for (const [k, v] of n) defDrafts.set(k, v); return n; });
  const [view, setView] = useState<'form' | 'text' | 'preview'>('form');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [reload, setReload] = useState(0);
  const [adding, setAdding] = useState<{ scope: DefScope; name: string } | null>(null);
  // dropping a new name: the cursor goes back to its "+ New …" (not lost on the page)
  const refocusAdd = useRef<DefScope | null>(null);
  const cancelAdd = () => { refocusAdd.current = adding?.scope ?? null; setAdding(null); };
  const [confirmDel, setConfirmDel] = useState(false);
  const T = TYPES[type];

  useEffect(() => {
    let live = true;
    setErr('');
    api.defsList(cwd || undefined).then(r => { if (live) { setItems(r.items); setDirs(r.dirs); } }).catch(e => { if (live) { setErr(String((e as Error).message || e)); setItems([]); } });
    return () => { live = false; };
  }, [api, cwd, reload]);
  const mine = useMemo(() => {
    const l = (items ?? []).filter(i => i.type === type);
    for (const p of drafts.keys()) if (!l.some(i => i.path === p) && pending.get(p)?.type === type) l.push(pending.get(p)!);
    return l;
  }, [items, type, drafts]);
  useEffect(() => { if (items && !mine.some(i => i.path === sel)) setSel(mine[0]?.path ?? ''); }, [items, mine, sel]);
  const lastRead = useRef({ sel: '', cwd: '' });
  useEffect(() => {
    if (!sel) { setDoc(null); return; }
    let live = true;
    // reading the same file again (after a save): it stays on screen until the new read is in, so nothing flashes;
    // another file or another project folder starts empty, and a failed read never leaves the old text editable
    const same = lastRead.current.sel === sel && lastRead.current.cwd === (cwd ?? '');
    lastRead.current = { sel, cwd: cwd ?? '' };
    if (!same) setDoc(null);
    setConfirmDel(false);
    api.defRead(sel, cwd || undefined).then(d => { if (live) setDoc(d); }).catch(e => { if (live) { setDoc(null); setErr(String((e as Error).message || e)); } });
    return () => { live = false; };
  }, [api, sel, cwd, reload]);

  const text = doc ? drafts.get(doc.path) ?? doc.text : '';
  const dirty = !!doc && drafts.has(doc.path) && drafts.get(doc.path) !== doc.text;
  const delta = useMemo(() => (doc && dirty ? lineDelta(doc.text, text) : null), [doc, dirty, text]);
  const formOk = simpleFields(text, T.fields.map(f => f.key));
  const edit = (t: string) => { if (!doc) return; setNote(''); setDrafts(m => new Map(m).set(doc.path, t)); };
  const drop = (p: string) => { pending.delete(p); setDrafts(m => { const n = new Map(m); n.delete(p); return n; }); };
  const save = async () => {
    if (!doc || !dirty) return;
    setBusy(true); setErr('');
    try {
      const d = await api.defWrite({ path: doc.path, cwd: cwd || undefined, hash: doc.hash, text });
      // keep it in the list (and open) until the list is read again: a new one is not in the old list yet
      const it = mine.find(i => i.path === d.path);
      if (it) setItems(l => (l && !l.some(i => i.path === d.path) ? [...l, { ...it, description: fieldOf(d.text, 'description') ?? '' }] : l));
      setDoc(d); drop(d.path); setNote(`Saved — ${T.use(cur?.name ?? '')}`); setReload(n => n + 1);
    } catch (e) { setErr(String((e as Error).message || e)); } finally { setBusy(false); }
  };
  const del = async () => {
    if (!doc) return;
    if (!doc.exists) { drop(doc.path); setSel(''); setConfirmDel(false); return; }
    setBusy(true); setErr('');
    try { await api.defDelete({ path: doc.path, cwd: cwd || undefined, hash: doc.hash }); drop(doc.path); setNote(`Deleted ${cur?.name} — a copy is kept in the helper’s backups.`); setSel(''); setReload(n => n + 1); }
    catch (e) { setErr(String((e as Error).message || e)); } finally { setBusy(false); setConfirmDel(false); }
  };
  const add = () => {
    if (!adding) return;
    const n = adding.name.trim().replace(/\.md$/, '');
    const dir = dirs[type]?.[adding.scope];
    if (!T.nameOk.test(n) || !dir) return;
    const p = type === 'skill' ? `${dir}/${n}/SKILL.md` : `${dir}/${n}.md`;
    if (mine.some(i => i.path === p)) { setSel(p); setAdding(null); return; }
    pending.set(p, { type, scope: adding.scope, name: n, path: p, description: '' });
    setDrafts(m => new Map(m).set(p, T.template(n)));
    setSel(p); setAdding(null); setView('form'); setNote('');
  };
  const stale = /changed since you opened it/.test(err);
  const cur = mine.find(i => i.path === sel);
  const { body } = splitDoc(text);

  return (
    <div className="cdefs">
      <div className="seg cdefs-types" role="tablist" aria-label="What to edit">{ORDER.map(t => <button key={t} type="button" role="tab" aria-selected={type === t} className={type === t ? 'on' : ''} onClick={() => { setType(t); setAdding(null); setNote(''); }}>
        {TYPES[t].tab}{items && <span className="cdefs-n">{items.filter(i => i.type === t).length}</span>}</button>)}</div>
      <small className="sub ccfg-tip">{T.about}</small>
      <div className="cmem">
        <nav className="cmem-list" aria-label={T.tab}>
          {!items && !err && <div className="sub">Loading…</div>}
          {items && SCOPES.map(([scope, title]) => {
            if (scope === 'project' && !cwd) return <div key={scope} className="cmem-g"><div className="cmem-gh">{title}</div><div className="sub cmem-none">Pick a project above.</div></div>;
            const list = mine.filter(i => i.scope === scope);
            return <div key={scope} className="cmem-g"><div className="cmem-gh">{title}</div>
              {!list.length && <div className="sub cmem-none">None yet.</div>}
              <ul>{list.map(i => <li key={i.path}><button type="button" aria-current={sel === i.path ? 'true' : undefined} className={`cmem-f cdefs-f${drafts.has(i.path) && drafts.get(i.path) !== undefined ? ' dirty' : ''}`} title={i.path} onClick={() => { setSel(i.path); setErr(''); setNote(''); }}>
                <span className="mono">{type === 'command' ? `/${i.name}` : i.name}</span>{i.description && <small className="cdefs-d">{i.description}</small>}</button></li>)}</ul>
              {adding?.scope === scope
                ? <div className="cmem-new"><input aria-label={`New ${T.one} name`} autoFocus value={adding.name} placeholder={type === 'command' ? 'fix-issue' : 'code-reviewer'} onChange={e => setAdding({ scope, name: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') add(); if (e.key === 'Escape') { e.stopPropagation(); cancelAdd(); } }} />
                  <button type="button" className="btn tiny cmem-x" aria-label={`Cancel new ${T.one}`} title="Cancel" onClick={cancelAdd}>×</button>
                  <button type="button" className="btn tiny" disabled={!T.nameOk.test(adding.name.trim().replace(/\.md$/, ''))} onClick={add}>Add</button></div>
                : <button type="button" className="linkbtn cmem-add" ref={el => { if (el && refocusAdd.current === scope) { refocusAdd.current = null; el.focus(); } }} onClick={() => setAdding({ scope, name: '' })}>+ New {T.one}</button>}
            </div>;
          })}
        </nav>
        <section className="cmem-doc" aria-label={`The ${T.one}`}>
          {err && !stale && <div className="ccfg-err" role="alert">{err}</div>}
          {stale && <div className="ccfg-err" role="alert">This file changed since you opened it. <button type="button" className="btn tiny" onClick={() => { if (doc) drop(doc.path); setErr(''); setReload(n => n + 1); }}>Reload</button> — your unsaved text is dropped.</div>}
          {!sel && items && <div className="sub cdefs-empty">{note ? <span className="ccfg-ok" role="status">✓ {note}</span> : `No ${T.tab.toLowerCase()} here yet — + New ${T.one} makes one from a template.`}</div>}
          {cur && <div className="cmem-h">
            <div><b className="mono">{type === 'command' ? `/${cur.name}` : cur.name}</b> <span className="cmcp-t">{SCOPE_SHORT[cur.scope]}</span><div className="sub mono cdefs-path">{cur.path}</div></div>
            <div className="seg" role="radiogroup" aria-label="View">{(['form', 'text', 'preview'] as const).map(v => <button key={v} type="button" role="radio" aria-checked={view === v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>{{ form: 'Form', text: 'Text', preview: 'Preview' }[v]}</button>)}</div>
          </div>}
          {cur && !doc && !err && <div className="card skel" style={{ height: 300 }} />}
          {doc && view === 'form' && (formOk ? <div className="cdefs-form" onKeyDown={e => { if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); void save(); } }}>
            {T.fields.map(f => <label key={f.key} className={f.key === 'description' ? 'wide' : ''}>{f.label}
              {f.options ? <select value={fieldOf(text, f.key) ?? ''} onChange={e => edit(withField(text, f.key, e.target.value))}>{f.options.map(([v, n]) => <option key={v} value={v}>{n}</option>)}{!f.options.some(o => o[0] === (fieldOf(text, f.key) ?? '')) && <option value={fieldOf(text, f.key)}>{fieldOf(text, f.key)}</option>}</select>
                : f.key === 'description' ? <textarea rows={2} value={fieldOf(text, f.key) ?? ''} placeholder={f.hint} onChange={e => edit(withField(text, f.key, e.target.value.replace(/\n/g, ' ')))} />
                : <input value={fieldOf(text, f.key) ?? ''} placeholder={f.hint} spellCheck={false} onChange={e => edit(withField(text, f.key, e.target.value))} />}</label>)}
            <label className="wide">{type === 'agent' ? 'Instructions (its system prompt)' : type === 'command' ? 'Prompt' : type === 'style' ? 'How Claude should answer' : 'Instructions'}
              <textarea className="cmem-text mono cdefs-body" aria-label="Body" value={body.replace(/^\r?\n/, '')} spellCheck={false} onChange={e => edit(withBody(text, (/^\r?\n/.test(body) ? '\n' : '') + e.target.value))} /></label>
          </div> : <div className="sub cdefs-empty">This file’s front matter has a block or a list the form would not keep — edit it in <button type="button" className="linkbtn" onClick={() => setView('text')}>Text</button>.</div>)}
          {doc && view === 'text' && <textarea className="cmem-text mono" aria-label={`Text of ${cur?.name ?? 'the file'}`} value={text} spellCheck={false} onChange={e => edit(e.target.value)} onKeyDown={e => { if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); void save(); } }} />}
          {doc && view === 'preview' && <div className="cmem-prev">{body.trim() ? <Md text={body} /> : <div className="sub">Empty.</div>}</div>}
          {doc && <div className="cmem-bar">
            {confirmDel ? <span className="cmcp-conf">Delete {cur?.name}? <button type="button" className="btn danger tiny" disabled={busy} onClick={() => void del()}>{busy ? 'Deleting…' : 'Delete'}</button><button type="button" className="btn tiny" onClick={() => setConfirmDel(false)}>Keep</button></span>
              : <button type="button" className="btn tiny cdefs-del" onClick={() => setConfirmDel(true)}>{doc.exists ? 'Delete' : 'Drop'}</button>}
            {dirty ? <><span className="sub">Unsaved · <span className="cmem-add-n">+{delta?.add ?? 0}</span> <span className="cmem-rem-n">−{delta?.rem ?? 0}</span> lines</span>
              {doc.exists && <button type="button" className="btn" disabled={busy} onClick={() => drop(doc.path)}>Discard</button>}
              <button type="button" className="btn pri" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : doc.exists ? 'Save' : 'Create'}</button></>
              : note ? <span className="ccfg-ok" role="status">✓ {note}</span>
              : <span className="sub">{cur ? T.use(cur.name) : ''} · Ctrl S saves</span>}
          </div>}
        </section>
      </div>
    </div>
  );
}
/** new files not saved yet (shown in the list until saved or dropped) */
const pending = new Map<string, DefItem>();
