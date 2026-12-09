import { bridgeCmd } from '../installCmd';
import { helpFor } from '../chatStream';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { ChatEffort, CloudSession, LiveSession, SessionSummary } from '@av/shared';
import { sessionState } from '../sessionStatus';
import { agoShort } from '../format';
import { useEscape } from '../escStack';
import { CopyButton } from './CopyButton';
import { EFFORTS, type ChatMode, type ChatRequest, type ChatStatus } from './ChatBox';

/** + on a project (or anything else) asks App to open New session; detail: { cwd?: string } */
export { NEW_SESSION_EVENT } from '../newSessionEvent';

export interface Folder { cwd: string; name: string; lastUsed: number; sessions: number }
/** one folder's sub-folders, from the chat helper (it alone sees your disk) */
export interface FolderList { path: string; home: string; parent: string | null; dirs: { name: string; path: string; git: boolean; sessions: number }[]; more?: boolean }
export interface NewSessionProps {
  folders: () => Promise<Folder[]>;
  recipes: () => Promise<{ title: string; text: string }[]>;
  models: { id: string; label: string }[];
  /** the model used most lately (preselected when nothing is remembered) */
  defaultModel?: string;
  status: ChatStatus | null;
  /** list a folder's sub-folders (undefined = home) */
  browse?: (path?: string) => Promise<FolderList>;
  /** `trust`: you said in this dialog that you trust the folder (Claude Code's own trust dialog was never accepted there) */
  start: (b: { cwd: string; message: string; model: string; mode: ChatMode; effort?: ChatEffort; trust?: boolean; /** Claude Code's session name (claude --name) */ name?: string; /** Remote Control (claude --remote-control) */ remote?: boolean }) => Promise<{ sessionId: string }>;
  /** Run on: Cloud (claude --cloud): a session in Anthropic's cloud; answers when Claude Code made it (it may take a minute) */
  startCloud?: (b: { cwd: string; task: string; model: string }) => Promise<CloudSession>;
  /** a cloud session was started: show it */
  onCloud?: (c: CloudSession) => void;
  /** the live sessions: the dialog waits until the new one is among them */
  sessions: LiveSession[];
  attach: (id: string) => Promise<ReadableStream<Uint8Array> | null>;
  /** the folder's past sessions (History), to continue one instead */
  history: (cwd: string) => Promise<SessionSummary[]>;
  /** write the next message to an existing session (Continue) */
  send: (r: ChatRequest, signal: AbortSignal) => Promise<ReadableStream<Uint8Array>>;
  /** open a live session's chat */
  onOpen: (sessionId: string) => void;
  /** a folder to start in (+ on a project), over the remembered / recent one */
  initialCwd?: string;
  /** a prompt handed in (Tips → Ask Claude → New session): fills the task box instead of the saved draft */
  initialText?: string;
  /** the new session exists: open it */
  onStarted: (sessionId: string, cwd: string) => void;
  /** Hide while it starts: it goes on, shown as a small notice */
  onBackground: (sessionId: string, cwd: string) => void;
  onClose: () => void;
}

/** what each permission mode means, in one line */
const MODE_HELP: Record<ChatMode, string> = {
  ask: 'Claude asks before every file edit and command.',
  edits: 'Claude edits files without asking; it asks before running commands.',
  auto: 'Claude runs what it judges safe; it asks before risky actions.',
  plan: 'Claude only reads and writes a plan; it changes nothing until you approve the plan.',
};
/** a background session asks only through the hook: it is started as one only when the dashboard can answer it (Settings → Connections); else the dashboard's own run, which asks in the chat */
const askWhere = (s: ChatStatus | null | undefined) => (s?.available && s.background
  ? 'It runs as a Claude Code background session (claude agents, /resume); you answer its questions in its Chat here.'
  : s?.available && s.approvals
  ? 'You answer its questions in its Chat here. To have it as a Claude Code background session (claude agents, /resume), run the install command in Settings → Connections again: the installed hook is from an older version.'
  : 'You answer its questions in its Chat here. To have it as a Claude Code background session (claude agents, /resume), turn on Settings → Connections → “Answer terminal prompts and questions here”.');

/** what the dialog remembers for next time, in this browser only */
const KEY = 'av.newSession';
interface Saved { cwd?: string; model?: string; mode?: ChatMode; effort?: ChatEffort | ''; draft?: string; remote?: boolean; where?: 'here' | 'cloud' }
const load = (): Saved => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Saved; } catch { return {}; } };
const save = (s: Saved) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode */ } };

/** /Users/<you>/x or /home/<you>/x → ~/x (only for showing) */
const homeish = (p: string) => p.replace(/^\/(Users|home)\/[^/]+(?=\/|$)/, '~');

/** the bridge's short reasons, said for a person */
const WHY: Record<string, string> = {
  'folder outside your home': 'That folder is outside your home folder. Pick a project inside it.',
  'not a project folder': 'That is a hidden or system folder (Claude Code’s, the dashboard’s or another app’s). Pick a project folder.',
  'home folder': 'That is your whole home folder. Pick a project folder inside it.',
  'not a folder': 'That path is a file, not a folder.',
  'session folder no longer exists': 'There is no folder at that path.',
  get 'chat helper is not running'() { return `The chat helper is not running. Start it with ${bridgeCmd()}`; },
};

/** home first (as ~), then each folder down to `p` */
function crumbs(p: string, home: string): { name: string; path: string }[] {
  const inside = p === home || p.startsWith(home + '/');
  const root = inside ? home : '/';
  const out = [{ name: inside ? '~' : '/', path: root }];
  let at = root;
  for (const part of p.slice(root.length).split('/').filter(Boolean)) { at = at === '/' ? `/${part}` : `${at}/${part}`; out.push({ name: part, path: at }); }
  return out;
}

const lastPart = (p: string) => p.split('/').filter(Boolean).pop() ?? p;

/** Start a Claude Code session on this computer (through the chat helper) in a folder of yours, then work with it in its Chat. */
export function NewSession({ folders, recipes, models, defaultModel, status, browse, start, startCloud, onCloud, sessions, attach, history, send, onOpen, initialCwd, initialText, onStarted, onBackground, onClose }: NewSessionProps) {
  const saved = useRef(load()).current;
  const [br, setBr] = useState<{ list: FolderList | null; err: string | null; q: string } | null>(null);
  // while it starts, Esc hides it like Hide and a click outside do: the start goes on in the banner, never dropped unseen
  useEscape(() => (run ? onBackground(run.id, run.cwd) : onClose()));
  const brBtn = useRef<HTMLButtonElement>(null);
  // the browser first, then the folder picker, then the dialog; the cursor goes back to Browse (not lost on the page)
  const refocusBr = useRef(false);
  useEscape(() => { refocusBr.current = true; setBr(null); }, !!br);
  useEffect(() => { if (!br && refocusBr.current) { refocusBr.current = false; brBtn.current?.focus(); } }, [br]);
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const [known, setKnown] = useState<Folder[]>([]);
  const [cwd, setCwd] = useState(initialCwd ?? saved.cwd ?? '');
  const [text, setText] = useState(initialText ?? saved.draft ?? '');
  const [name, setName] = useState('');
  const [model, setModel] = useState(saved.model ?? defaultModel ?? models[0]?.id ?? '');
  const [mode, setMode] = useState<ChatMode>(saved.mode && MODE_HELP[saved.mode] ? saved.mode : 'ask');
  // Remote Control: only a Claude Code background session (the dashboard's own run cannot be connected)
  const [remote, setRemote] = useState(saved.remote === true);
  const canRemote = !!status?.available && !!status.background;
  // Run on: this computer, or Anthropic's cloud (claude --cloud; started by the chat helper)
  const [where, setWhere] = useState<'here' | 'cloud'>(saved.where === 'cloud' ? 'cloud' : 'here');
  const canCloud = !!startCloud && !!status?.available;
  const [effort, setEffort] = useState<ChatEffort | ''>(EFFORTS.some(([v]) => v === saved.effort) ? saved.effort ?? '' : '');
  const [ideas, setIdeas] = useState<{ title: string; text: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // the bridge refused the folder: Claude Code's trust dialog was never accepted there. Asked here instead, for that folder only
  // 'cc': Claude Code itself never trusted it — a background session (the kind Claude Code lists) cannot ask
  const [untrusted, setUntrusted] = useState<false | 'here' | 'cc'>(false);
  useEffect(() => setUntrusted(false), [cwd]);
  /** the run started; waiting for its session to exist (a Continue brings its own stream) */
  const [run, setRun] = useState<{ id: string; cwd: string; name?: string; stream?: ReadableStream<Uint8Array> } | null>(null);
  /** Continue: the task goes to this session instead of a new one */
  const [cont, setCont] = useState<{ id: string; name: string } | null>(null);
  const [past, setPast] = useState<SessionSummary[]>([]);
  /** the folder picker (recent folders, a path, Browse) opens from the folder chip under the task */
  const [picking, setPicking] = useState(false);
  /** the folder's earlier sessions stay folded into one line until asked for */
  const [showSess, setShowSess] = useState(false);
  useEscape(() => setPicking(false), picking && !br);
  const folderNow = cwd.trim().replace(/\/+$/, '');
  // reloaded only when the folder changes (the parent hands a new function on every render)
  const historyRef = useRef(history);
  historyRef.current = history;
  useEffect(() => {
    setPast([]);
    if (!folderNow.startsWith('/')) return;
    let live = true;
    const t = setTimeout(() => { void historyRef.current(folderNow).then(h => live && setPast(Array.isArray(h) ? h : [])).catch(() => {}); }, 200);
    return () => { live = false; clearTimeout(t); };
  }, [folderNow]);
  const filterRef = useRef<HTMLInputElement>(null);

  const openAt = async (p?: string) => {
    setBr(b => ({ list: b?.list ?? null, err: null, q: '' }));
    try { const list = await browse!(p); setBr({ list, err: null, q: '' }); }
    catch (e) { const m = e instanceof Error ? e.message : String(e); setBr(b => ({ list: b?.list ?? null, err: WHY[m] ?? m, q: '' })); }
  };
  // the filter takes the keys as soon as the browser opens or moves to another folder
  const brOpen = !!br, brAt = br?.list?.path;
  useEffect(() => { if (brOpen) filterRef.current?.focus(); }, [brOpen, brAt]);
  const tilde = (p: string, home: string) => (p === home ? '~' : p.startsWith(home + '/') ? '~' + p.slice(home.length) : p);

  useEffect(() => {
    let live = true;
    void folders().then(f => { if (!live) return; setKnown(f); setCwd(c => (!c || (!initialCwd && c === saved.cwd && f.length && !f.some(x => x.cwd === c)) ? f[0]?.cwd || c : c)); }).catch(() => {});
    void recipes().then(r => live && setIdeas(r.slice(0, 4))).catch(() => {});
    return () => { live = false; };
  }, [folders, recipes]);
  useEffect(() => { if (!model || (models.length && !models.some(m => m.id === model))) { const m = defaultModel ?? models[0]?.id; if (m) setModel(m); } }, [models, defaultModel, model]);
  // remember the choices and an unsent task
  useEffect(() => { if (!run) save({ cwd, model, mode, effort, draft: text, remote, where }); }, [cwd, model, mode, effort, text, run, remote, where]);
  // focus moves in on open and back to the opener on close
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const t = ref.current?.querySelector<HTMLTextAreaElement>('textarea');
    t?.focus(); t?.setSelectionRange(t.value.length, t.value.length);
    return () => { if (prev?.isConnected) prev.focus?.(); };
  }, []);
  // the new session exists → hand it on
  const here = !!run && sessions.some(x => x.id === run.id);
  useEffect(() => { if (run && here) onStarted(run.id, run.cwd); }, [here, run, onStarted]);
  // follow the run: Claude may stop before it writes anything (bad model, claude missing…) — say why here
  useEffect(() => {
    if (!run) return;
    let live = true;
    void (async () => {
      const st = run.stream ?? await attach(run.id).catch(() => null);
      if (!st) return;
      const rd = st.getReader(), dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await rd.read().catch(() => ({ value: undefined, done: true as const }));
        if (done || !live) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 1);
          let o: { type?: string; stderr?: string; code?: number } | null = null;
          try { o = JSON.parse(line); } catch { /* not JSON */ }
          if (o?.type === 'bridge_error' && live) {
            setErr(`Claude stopped${run.name ? '' : ' before it started'}: ${(o.stderr ?? '').trim().split('\n').slice(-3).join('\n') || `exit code ${o.code}`}`);
            setRun(null); setBusy(false);
          }
        }
      }
    })();
    return () => { live = false; };
  }, [run, attach]);

  const trap = (e: KeyboardEvent) => {
    if (e.key !== 'Tab' || !ref.current) return;
    const f = [...ref.current.querySelectorAll<HTMLElement>('input,select,textarea,button')].filter(x => !(x as HTMLButtonElement).disabled);
    if (!f.length) return;
    const i = f.indexOf(document.activeElement as HTMLElement);
    const next = e.shiftKey ? (i <= 0 ? f[f.length - 1] : null) : (i === f.length - 1 ? f[0] : null);
    if (next) { e.preventDefault(); next.focus(); }
  };

  const off = !!status && !status.available;
  const cloud = where === 'cloud' && canCloud && !cont;
  const ready = !off && !busy && cwd.trim().startsWith('/') && !!text.trim();
  const go = async (trust = false) => {
    if (!ready) return;
    setBusy(true); setErr(null); setUntrusted(false);
    try {
      const folder = cwd.trim().replace(/\/+$/, '') || '/';
      if (cont) {
        // the next message of an existing session; the stream is read here until the run ends (nobody else follows it yet)
        const stream = await send({ sessionId: cont.id, message: text, model, mode, ...(effort ? { effort } : {}) }, new AbortController().signal);
        save({ cwd: folder, model, mode, effort, draft: '' });
        setRun({ id: cont.id, cwd: folder, name: cont.name, stream });
        return;
      }
      if (cloud && startCloud) {
        const c = await startCloud({ cwd: folder, task: text.trim(), model });
        save({ cwd: folder, model, mode, effort, draft: '', remote, where });
        setBusy(false);
        onCloud?.(c);
        return;
      }
      const r = await start({ cwd: folder, message: text, model, mode, ...(effort ? { effort } : {}), ...(trust ? { trust: true } : {}), ...(name.trim() ? { name: name.trim() } : {}), ...(remote && canRemote && !trust ? { remote: true } : {}) });
      save({ cwd: folder, model, mode, effort, draft: '', remote }); // the task is on its way: not a draft any more
      setRun({ id: r.sessionId, cwd: folder, ...(name.trim() ? { name: name.trim() } : {}) });
    } catch (e) { const m = e instanceof Error ? e.message : String(e); if (m === 'folder not trusted') setUntrusted('here'); else if (m === 'folder not trusted by Claude Code') setUntrusted('cc'); else setErr(WHY[m] ?? m); setBusy(false); }
  };
  // the folder's sessions: live ones first (newest), then older ones from History — each once, five at most
  const liveHere = sessions.filter(x => x.cwd.replace(/\/+$/, '') === folderNow).sort((a, b) => (b.lastEventAt ?? 0) - (a.lastEventAt ?? 0));
  const liveIds = new Set(liveHere.map(x => x.id));
  const rows: { id: string; name: string; when: string; live: boolean; working: boolean }[] = [
    ...liveHere.map(x => { const st = sessionState(x, Date.now()); return { id: x.id, name: x.name, when: `${st.label} · ${agoShort(Date.now() - st.since)}`, live: true, working: st.key === 'working' }; }),
    ...past.filter(x => !liveIds.has(x.id)).sort((a, b) => b.lastEventAt - a.lastEventAt).map(x => ({ id: x.id, name: x.name, when: agoShort(Date.now() - x.lastEventAt), live: false, working: false })),
  ].slice(0, 5);
  const addIdea = (t: string) => { setText(cur => (cur.trim() ? `${cur.replace(/\s+$/, '')}\n\n${t}` : t)); ref.current?.querySelector('textarea')?.focus(); };
  const shown = br?.list ? br.list.dirs.filter(d => d.name.toLowerCase().includes(br.q.trim().toLowerCase())) : [];
  const pick = (p: string) => { setCwd(p); setCont(null); setBr(null); setPicking(false); setShowSess(false); ref.current?.querySelector('textarea')?.focus(); };
  // no folder yet (first use, nothing recent): the picker is open from the start
  const pickerOpen = picking || (!folderNow && !run);
  const working = rows.filter(r => r.working).length;

  return (
    <div className="modal-bg" onClick={() => (run ? onBackground(run.id, run.cwd) : onClose())}>
      <div className="modal ns" role="dialog" aria-modal="true" aria-labelledby={`${id}-h`} tabIndex={-1} ref={ref} onKeyDown={trap} onClick={e => e.stopPropagation()}>
        <h2 id={`${id}-h`}>New session</h2>
        {off && <div className="ns-off" role="note"><b>Start the chat helper first.</b> It runs Claude Code and sees your folders on this computer (localhost only):
          <code className="mono">{bridgeCmd()}</code></div>}
        {cont && <div className="ns-cont" role="note" aria-label="Continuing"><span>↪ Continue <b>{cont.name}</b> — your message goes to that session.</span>
          <button type="button" className="ns-x" aria-label="Start a new session instead" title="Start a new session instead" onClick={() => setCont(null)}>✕</button></div>}
        <div className="ns-box">
          {/* a name for the new session: Claude Code's own (claude --name), so the terminal and /resume show it too; rename it later from its ⋯ menu */}
          {!cont && !cloud && <input className="ns-name" aria-label="Session name (optional)" placeholder="Session name (optional) — otherwise Claude names it" maxLength={80} value={name} readOnly={!!run}
            onChange={e => setName(e.target.value.replace(/[\x00-\x1f\x7f]/g, ''))} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); ref.current?.querySelector('textarea')?.focus(); } }} />}
          {/* always shown, also once the box has text: says what goes in it */}
          <label className="ns-cap" htmlFor={`${id}-msg`}>{cont ? 'Your next message' : 'What should Claude do?'}</label>
          <textarea id={`${id}-msg`} className="ns-msg" rows={4} value={text} placeholder={cont ? `Your next message to ${cont.name}. Enter sends · Shift+Enter new line` : 'First task for Claude — e.g. “Find why the login test fails and fix it”. Enter starts · Shift+Enter new line'} readOnly={!!run}
            onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void go(); } }} />
          <div className="ns-bar">
            <button type="button" className="ns-chip ns-fold" aria-expanded={pickerOpen} aria-label={folderNow ? `Folder: ${folderNow}. Change` : 'Pick a folder'} title={folderNow || 'Pick the folder Claude works in'} disabled={!!run}
              onClick={() => { setPicking(v => !v); setBr(null); }}>
              <span className="ns-fic" aria-hidden="true" /><span className="ns-fname">{folderNow ? lastPart(folderNow) : 'Pick a folder'}</span><span className="ns-caret" aria-hidden="true" /></button>
            <select className="ns-chip" aria-label="Model" title="Model" value={model} disabled={!!run} onChange={e => setModel(e.target.value)}>{models.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}</select>
            {canCloud && !cont && <select className="ns-chip" aria-label="Run on" title="Where Claude runs: this computer, or Anthropic's cloud (claude --cloud; seen at claude.ai/code)" value={where} disabled={!!run || busy} onChange={e => setWhere(e.target.value as 'here' | 'cloud')}>
              <option value="here">This computer</option><option value="cloud">Cloud</option></select>}
            {!cloud && <>
            <select className="ns-chip" aria-label="Permissions" title="Permissions: what Claude may do without asking" value={mode} disabled={!!run} onChange={e => setMode(e.target.value as ChatMode)}>
              <option value="ask">Ask me</option><option value="edits">Allow edits</option><option value="auto">Auto mode</option><option value="plan">Plan only</option>
            </select>
            <select className="ns-chip" aria-label="Effort" title="How hard Claude thinks before it answers (claude --effort); higher thinks longer and uses more of your limits" value={effort} disabled={!!run} onChange={e => setEffort(e.target.value as ChatEffort | '')}>
              {EFFORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            {canRemote && !cont && <label className="ns-chip ns-rc" title="Remote Control: continue it on your phone or at claude.ai/code while it runs here (its conversation goes through Anthropic’s servers while connected)">
              <input type="checkbox" checked={remote} disabled={!!run} onChange={e => setRemote(e.target.checked)} aria-label="Remote Control" /> Remote</label>}
            </>}
          </div>
        </div>
        {pickerOpen && <div className="ns-pick">
          {known.length > 0 && !br /* browsing: the folder list gets the room */ && <div className="ns-recs" role="group" aria-label="Recent projects">
            {known.slice(0, 6).map(f => <button type="button" key={f.cwd} className="ns-rec" aria-pressed={cwd === f.cwd} title={f.cwd} onClick={() => pick(f.cwd)}>
              <b>{f.name}</b><span className="mono">{homeish(f.cwd)}</span></button>)}
          </div>}
          <div className="ns-frow">
            <label className="ns-vh" htmlFor={`${id}-in`}>Folder</label>
            <input id={`${id}-in`} className="ns-in mono" value={cwd} spellCheck={false} autoComplete="off" placeholder="/Users/you/project — or Browse" onChange={e => { setCwd(e.target.value); setCont(null); }}
              onKeyDown={e => { if (e.key === 'Enter' && folderNow.startsWith('/')) { e.preventDefault(); pick(folderNow); } }} />
            {browse && <button ref={brBtn} type="button" className="btn ns-brbtn" aria-expanded={!!br} disabled={off} title={off ? 'Needs the chat helper: it alone sees the folders of this computer' : 'Pick a folder of your home'} onClick={() => (br ? setBr(null) : void openAt(cwd.trim().startsWith('/') ? cwd.trim() : undefined))}>Browse</button>}
          </div>
          {br && <div className="ns-br">
            <div className="ns-brh">
              <button type="button" className="btn ns-up" disabled={!br.list?.parent} onClick={() => br.list?.parent && void openAt(br.list.parent)} aria-label={br.list?.parent ? `Up to ${tilde(br.list.parent, br.list.home)}` : 'Up'}>↑ Up</button>
              <nav className="ns-crumbs" aria-label="Path">{br.list ? crumbs(br.list.path, br.list.home).map((c, i, a) => <span key={c.path} className="ns-cr">
                {i > 0 && <span className="ns-sep" aria-hidden="true">›</span>}
                {i === a.length - 1 ? <b aria-current="location">{c.name}</b> : <button type="button" className="ns-crb" onClick={() => void openAt(c.path)}>{c.name}</button>}
              </span>) : '…'}</nav>
              <button type="button" className="btn pri ns-use" disabled={!br.list} onClick={() => br.list && pick(br.list.path)}>Use this folder</button>
            </div>
            <input ref={filterRef} className="ns-filt" aria-label="Filter folders" placeholder="Type to filter · Enter opens · ⌫ goes up" value={br.q} spellCheck={false}
              onChange={e => setBr(b => (b ? { ...b, q: e.target.value } : b))}
              onKeyDown={e => {
                if (e.key === 'Enter' && shown[0]) { e.preventDefault(); void openAt(shown[0].path); }
                else if (e.key === 'Backspace' && !br.q && br.list?.parent) { e.preventDefault(); void openAt(br.list.parent); }
              }} />
            {br.err && <p className="ns-err" role="alert">{br.err}</p>}
            {br.list && <div className="ns-brl" role="group" aria-label={`Folders in ${tilde(br.list.path, br.list.home)}`}>
              {shown.length === 0 && <p className="ns-bre">{br.q ? 'No folder matches.' : 'No folders here. Use this folder, or go up.'}</p>}
              {shown.map(d => <button type="button" key={d.path} className="ns-dir" onClick={() => void openAt(d.path)} onDoubleClick={() => pick(d.path)}>
                <span className="ns-dn">{d.name}</span>
                {d.git && <span className="ns-tag">git</span>}
                {d.sessions > 0 && <span className="ns-tag ses">{d.sessions} session{d.sessions === 1 ? '' : 's'}</span>}
                <span className="ns-chev" aria-hidden="true">›</span>
              </button>)}
              {br.list.more && <p className="ns-bre">Showing the first 500 folders.</p>}
            </div>}
          </div>}
        </div>}
        {rows.length > 0 && !run && !pickerOpen && <div className="ns-past">
          <button type="button" className="ns-more" aria-expanded={showSess} onClick={() => setShowSess(v => !v)}>
            <span className={`ns-caret${showSess ? ' open' : ' side'}`} aria-hidden="true" />
            {rows.length === 5 ? '5+' : rows.length} session{rows.length === 1 ? '' : 's'} already in {lastPart(folderNow)}{working ? ` · ${working} working` : ''} — open or continue one instead</button>
          {showSess && <ul className="ns-sess" aria-label={`Sessions in ${lastPart(folderNow)}`}>
            {rows.map(r => <li key={r.id} className={cont?.id === r.id ? 'on' : ''}>
              <span className={`ns-dot${r.working ? ' run' : r.live ? ' live' : ''}`} aria-hidden="true" />
              <b title={r.name}>{r.name}</b><span className="ns-when">{r.when}</span>
              {r.live
                ? <button type="button" className="btn ns-go" aria-label={`Open ${r.name}`} onClick={() => onOpen(r.id)}>Open</button>
                : <button type="button" className="btn ns-go" aria-label={`Continue ${r.name}`} aria-pressed={cont?.id === r.id} onClick={() => { setCont({ id: r.id, name: r.name }); setShowSess(false); ref.current?.querySelector('textarea')?.focus(); }}>Continue</button>}
            </li>)}
          </ul>}
        </div>}
        {ideas.length > 0 && !run && !cont && !pickerOpen && <div className="ns-ideas" aria-label="Start from a recipe" role="group">
          {ideas.map(r => <button type="button" key={r.title} className="ns-idea" title={r.text} onClick={() => addIdea(r.text)}>{r.title}</button>)}
        </div>}
        {cloud ? <p className="ns-modehelp"><b>Cloud:</b> Claude runs in Anthropic’s cloud on this folder’s GitHub branch, as it is on GitHub (push your commits first); with no GitHub remote, Claude Code uploads the committed repo (not uncommitted changes). It uses your plan’s limits. You follow it at claude.ai/code or in the Claude app; here you can send it follow-ups.</p>
        : <p className="ns-modehelp"><b>{({ ask: 'Ask me', edits: 'Allow edits', auto: 'Auto mode', plan: 'Plan only' } as Record<string, string>)[mode]}:</b> {MODE_HELP[mode]} {askWhere(status)}</p>}
        {err && <p className="ns-err" role="alert">{err}</p>}
        {untrusted === 'cc' && !run && (() => { const f = cwd.trim().replace(/\/+$/, ''); const cmd = `cd ${/^[\w/.~-]+$/.test(f) ? f : `'${f.replace(/'/g, `'\\''`)}'`} && claude`;
          return <div className="ns-trust" role="alert">
            <p><b>Claude Code has not been trusted in this folder yet.</b> {cloud ? 'A cloud session reads the folder’s settings to start.' : <>New sessions run as Claude Code background sessions (you see them in <code>claude agents</code> and <code>/resume</code>), and those cannot ask.</>} Open the folder once in a terminal and accept the question, then Start again:</p>
            <div className="ns-tcmd"><code className="mono">{cmd}</code><CopyButton text={cmd} label="Copy command" /></div>
            {!cloud && <button type="button" className="btn" disabled={!ready} title="Trust it for the dashboard only: this session runs from here and Claude Code's own lists do not show it" onClick={() => void go(true)}>Start here only</button>}
          </div>; })()}
        {untrusted === 'here' && !run && <div className="ns-trust" role="alert">
          <p><b>Claude Code has not been trusted in this folder yet.</b> Starting here loads the folder’s own settings: its hooks and MCP servers can run commands on your computer. Continue only if you know what is in it.</p>
          <button type="button" className="btn" disabled={!ready} onClick={() => void go(true)}>Trust this folder and start</button>
        </div>}
        <div className="modal-f">
          {run
            ? <><span className="ns-starting" role="status"><span className="ns-spin" aria-hidden="true" />{run.name ? `Continuing ${run.name}…` : `Starting Claude in ${lastPart(run.cwd)}…`}</span>
              <button type="button" className="btn" onClick={() => onBackground(run.id, run.cwd)}>Hide</button></>
            : <><button type="button" className="btn" onClick={onClose}>Cancel</button>
              <button type="button" className="btn pri" disabled={!ready} onClick={() => void go()}>{busy ? (cont ? 'Sending…' : cloud ? 'Starting in the cloud…' : 'Starting…') : cont ? 'Send' : cloud ? 'Start in the cloud' : 'Start'} <kbd>↩</kbd></button></>}
        </div>
      </div>
    </div>
  );
}

/** A session just started from the dashboard: "Starting…" until its card exists (then it opens), or why Claude stopped. */
export function PendingStart({ id, cwd, sessions, attach, onReady, onDismiss }: {
  id: string; cwd: string; sessions: LiveSession[];
  attach: (id: string) => Promise<ReadableStream<Uint8Array> | null>;
  onReady: (id: string) => void; onDismiss: () => void;
}) {
  const [err, setErr] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  const here = sessions.some(s => s.id === id);
  // a card normally shows up within seconds; after 45 s say where else to look
  useEffect(() => { const t = setTimeout(() => setSlow(true), 45_000); return () => clearTimeout(t); }, [id]);
  useEffect(() => { if (here) onReady(id); }, [here, id, onReady]);
  // follow the run: a bridge error (bad model, claude missing…) before the transcript exists is the only way to learn why
  useEffect(() => {
    let live = true;
    void (async () => {
      const s = await attach(id).catch(() => null);
      if (!s) return;
      const rd = s.getReader(), dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await rd.read().catch(() => ({ value: undefined, done: true as const }));
        if (done || !live) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 1);
          let o: { type?: string; stderr?: string; code?: number } | null = null;
          try { o = JSON.parse(line); } catch { /* not JSON */ }
          if (o?.type === 'bridge_error' && live) setErr(helpFor((o.stderr ?? '').trim().split('\n').filter(Boolean).pop() || `claude exited with code ${o.code}`));
        }
      }
    })();
    return () => { live = false; };
  }, [id, attach]);
  if (here) return null;
  return err
    ? <div className="banner err ns-pend" role="alert"><span>Claude stopped before it started in {lastPart(cwd)}: <code>{err}</code></span><button className="btn" onClick={onDismiss}>Dismiss</button></div>
    : <div className="banner ns-pend"><span role="status"><span className="ns-spin" aria-hidden="true" />{slow
        ? <>Claude in {lastPart(cwd)} has not shown up yet. It may still be starting; if not, look for it in Sessions, or in the chat helper’s log (Settings → Connections).</>
        : <>Starting Claude in {lastPart(cwd)}…</>}</span><button className="btn" onClick={onDismiss}>Dismiss</button></div>;
}
