import { useEffect, useMemo, useRef, useState } from 'react';
import { SCOPE_LABEL } from '../ccScopes';
import { Md } from './Markdown';

/** Claude Code → Memory: the instructions Claude reads at the start of a session — your CLAUDE.md and rules, one project's
 *  CLAUDE.md, CLAUDE.local.md and rules, and Claude's own notes for it (auto memory). Saved to the file on Save (by the chat
 *  helper; the old text is kept in its backups), refused when the file changed meanwhile. */
export type MemKind = 'user' | 'user-rule' | 'project' | 'local' | 'project-rule' | 'auto';
export interface MemFile { path: string; kind: MemKind; name: string; exists: boolean; size: number }
export interface MemDoc { path: string; kind: MemKind; exists: boolean; text: string; hash: string }
export interface MemoryApi {
  memoryList: (cwd?: string) => Promise<{ files: MemFile[]; ruleDirs: { user: string; project?: string } }>;
  memoryRead: (path: string, cwd?: string) => Promise<MemDoc>;
  memoryWrite: (b: { path: string; cwd?: string; hash: string; text: string }) => Promise<MemDoc>;
}

const ABOUT: Record<MemKind, string> = {
  user: 'Yours, loaded in every session in every project.',
  'user-rule': 'Your rule, loaded in every project — with paths: in its front matter, only when Claude works on matching files.',
  project: 'This project’s instructions, loaded in every session here — commit it to share them with your team.',
  local: 'Only yours, in this project — keep it out of git.',
  'project-rule': 'A project rule (.claude/rules) — with paths: in its front matter, only when Claude works on matching files.',
  auto: 'Claude’s own notes for this project (auto memory). MEMORY.md is loaded at the start of a session.',
};
const GROUPS: [string, MemKind[]][] = [[SCOPE_LABEL.user, ['user', 'user-rule']], ['This project', ['project', 'local', 'project-rule']], ['Auto memory', ['auto']]];
const NAME_OK = /^[A-Za-z0-9_][\w.-]{0,116}$/;

/** lines added / removed between two texts (a quick count, by line, not a full diff) */
export function lineDelta(a: string, b: string): { add: number; rem: number } {
  const x = a ? a.split('\n') : [], y = b ? b.split('\n') : [];
  const cnt = (l: string[]) => l.reduce((m, s) => m.set(s, (m.get(s) ?? 0) + 1), new Map<string, number>());
  const cx = cnt(x), cy = cnt(y);
  let add = 0, rem = 0;
  for (const [s, n] of cy) add += Math.max(0, n - (cx.get(s) ?? 0));
  for (const [s, n] of cx) rem += Math.max(0, n - (cy.get(s) ?? 0));
  return { add, rem };
}

const memDrafts = new Map<string, string>();

export function ClaudeMemory({ api, cwd }: { api: MemoryApi; cwd?: string }) {
  const [files, setFiles] = useState<MemFile[] | null>(null);
  const [dirs, setDirs] = useState<{ user: string; project?: string }>({ user: '' });
  const [sel, setSel] = useState<string>('');
  const [doc, setDoc] = useState<MemDoc | null>(null);
  const [drafts, setDraftsState] = useState<Map<string, string>>(() => new Map(memDrafts));
  // unsaved text outlives this section (another section, another screen) until saved or discarded
  const setDrafts = (f: (m: Map<string, string>) => Map<string, string>) => setDraftsState(m => { const n = f(m); memDrafts.clear(); for (const [k, v] of n) memDrafts.set(k, v); return n; });
  const [view, setView] = useState<'edit' | 'preview'>('edit');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [reload, setReload] = useState(0);
  const [newRule, setNewRule] = useState<{ where: 'user' | 'project'; name: string } | null>(null);
  const refocusAdd = useRef<'user' | 'project' | null>(null);
  const cancelRule = () => { refocusAdd.current = newRule?.where ?? null; setNewRule(null); };

  useEffect(() => {
    let live = true;
    setFiles(null); setErr('');
    api.memoryList(cwd || undefined).then(r => {
      if (!live) return;
      setFiles(r.files); setDirs(r.ruleDirs);
      setSel(s => (r.files.some(f => f.path === s) ? s : (r.files.find(f => f.kind === 'project') ?? r.files[0])?.path ?? ''));
    }).catch(e => { if (live) setErr(String((e as Error).message || e)); });
    return () => { live = false; };
  }, [api, cwd, reload]);
  useEffect(() => {
    if (!sel) { setDoc(null); return; }
    let live = true;
    setDoc(null); setSaved(false);
    api.memoryRead(sel, cwd || undefined).then(d => { if (live) setDoc(d); }).catch(e => { if (live) setErr(String((e as Error).message || e)); });
    return () => { live = false; };
  }, [api, sel, cwd, reload]);

  const text = doc ? drafts.get(doc.path) ?? doc.text : '';
  const dirty = !!doc && drafts.has(doc.path) && drafts.get(doc.path) !== doc.text;
  const delta = useMemo(() => (doc && dirty ? lineDelta(doc.text, text) : null), [doc, dirty, text]);
  const edit = (t: string) => { if (!doc) return; setSaved(false); setDrafts(m => new Map(m).set(doc.path, t)); };
  const drop = (p: string) => setDrafts(m => { const n = new Map(m); n.delete(p); return n; });
  const save = async () => {
    if (!doc || !dirty) return;
    setBusy(true); setErr('');
    try {
      const d = await api.memoryWrite({ path: doc.path, cwd: cwd || undefined, hash: doc.hash, text });
      setDoc(d); drop(d.path); setSaved(true);
      setFiles(fs => fs?.map(f => (f.path === d.path ? { ...f, exists: true, size: d.text.length } : f)) ?? fs);
    } catch (e) { setErr(String((e as Error).message || e)); } finally { setBusy(false); }
  };
  const addRule = () => {
    if (!newRule) return;
    const n = newRule.name.trim().replace(/\.md$/, '');
    const dir = newRule.where === 'user' ? dirs.user : dirs.project;
    if (!NAME_OK.test(n) || !dir) return;
    const p = `${dir}/${n}.md`;
    const kind: MemKind = newRule.where === 'user' ? 'user-rule' : 'project-rule';
    setFiles(fs => (fs && !fs.some(f => f.path === p) ? [...fs, { path: p, kind, name: `${n}.md`, exists: false, size: 0 }] : fs));
    setDrafts(m => new Map(m).set(p, `---\n# paths: src/**\n---\n\n`));
    setSel(p); setNewRule(null);
  };
  const stale = /changed since you opened it/.test(err);
  const cur = files?.find(f => f.path === sel);

  return (
    <div className="cmem">
      <nav className="cmem-list" aria-label="Memory files">
        {!files && !err && <div className="sub">Loading…</div>}
        {files && GROUPS.map(([title, kinds]) => {
          if ((kinds.includes('project') || kinds.includes('auto')) && !cwd) return <div key={title} className="cmem-g"><div className="cmem-gh">{title}</div><div className="sub cmem-none">Pick a project above.</div></div>;
          const list = files.filter(f => kinds.includes(f.kind));
          const ruleWhere = kinds.includes('user-rule') ? 'user' : kinds.includes('project-rule') ? 'project' : null;
          if (!list.length && !ruleWhere) return <div key={title} className="cmem-g"><div className="cmem-gh">{title}</div><div className="sub cmem-none">None yet — Claude writes these as it learns.</div></div>;
          return <div key={title} className="cmem-g"><div className="cmem-gh">{title}</div>
            <ul>{list.map(f => <li key={f.path}><button type="button" aria-current={sel === f.path ? 'true' : undefined} className={`cmem-f${f.exists ? '' : ' new'}${drafts.has(f.path) && drafts.get(f.path) !== undefined ? ' dirty' : ''}`} title={f.path} onClick={() => { setSel(f.path); setErr(''); }}>
              <span className="mono">{f.kind.endsWith('rule') ? `rules/${f.name}` : f.kind === 'auto' ? f.name : f.kind === 'project' && f.path.endsWith('/.claude/CLAUDE.md') ? '.claude/CLAUDE.md' : f.name}</span>
              {!f.exists && <small>create</small>}</button></li>)}</ul>
            {ruleWhere && (newRule?.where === ruleWhere
              ? <div className="cmem-new"><input aria-label="New rule name" autoFocus value={newRule.name} placeholder="testing" onChange={e => setNewRule({ where: ruleWhere, name: e.target.value })} onBlur={() => { if (!newRule.name.trim()) setNewRule(null); }} onKeyDown={e => { if (e.key === 'Enter') addRule(); if (e.key === 'Escape') { e.stopPropagation(); cancelRule(); } }} /><span className="sub">.md</span><button type="button" className="btn tiny" disabled={!NAME_OK.test(newRule.name.trim().replace(/\.md$/, ''))} onClick={addRule}>Add</button><button type="button" className="btn tiny cmem-x" aria-label="Cancel new rule" title="Cancel (Esc)" onMouseDown={e => e.preventDefault()} onClick={cancelRule}>×</button></div>
              : <button type="button" className="linkbtn cmem-add" ref={el => { if (el && refocusAdd.current === ruleWhere) { refocusAdd.current = null; el.focus(); } }} onClick={() => setNewRule({ where: ruleWhere, name: '' })}>+ New rule</button>)}
          </div>;
        })}
      </nav>
      <section className="cmem-doc" aria-label="Memory file">
        {err && !stale && <div className="ccfg-err" role="alert">{err}</div>}
        {stale && <div className="ccfg-err" role="alert">This file changed since you opened it (Claude or an editor wrote it). <button type="button" className="btn tiny" onClick={() => { if (doc) drop(doc.path); setErr(''); setReload(n => n + 1); }}>Reload</button> — your unsaved text is dropped.</div>}
        {cur && <div className="cmem-h">
          <div><b className="mono">{cur.path}</b><div className="sub">{ABOUT[cur.kind]}{!cur.exists && ' Not created yet — Save creates it.'}</div></div>
          <div className="seg" role="radiogroup" aria-label="View">{(['edit', 'preview'] as const).map(v => <button key={v} type="button" role="radio" aria-checked={view === v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>{v === 'edit' ? 'Edit' : 'Preview'}</button>)}</div>
        </div>}
        {cur && !doc && !err && <div className="card skel" style={{ height: 300 }} />}
        {doc && (view === 'edit'
          ? <textarea className="cmem-text mono" aria-label={`Text of ${cur?.name ?? 'the file'}`} value={text} spellCheck={false} onChange={e => edit(e.target.value)} onKeyDown={e => { if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); void save(); } }} />
          : <div className="cmem-prev">{text.trim() ? <Md text={text} /> : <div className="sub">Empty.</div>}</div>)}
        {doc && <div className="cmem-bar">
          {dirty ? <><span className="sub">Unsaved · <span className="cmem-add-n">+{delta?.add ?? 0}</span> <span className="cmem-rem-n">−{delta?.rem ?? 0}</span> lines</span>
            <button type="button" className="btn" disabled={busy} onClick={() => drop(doc.path)}>Discard</button>
            <button type="button" className="btn pri" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : doc.exists ? 'Save' : 'Create'}</button></>
            : saved ? <span className="ccfg-ok" role="status">✓ Saved — Claude reads it in its next session.</span>
            : <span className="sub">{doc.exists ? `${text.split('\n').length} lines` : 'Empty — type to create it.'} · Ctrl S saves</span>}
        </div>}
      </section>
    </div>
  );
}
