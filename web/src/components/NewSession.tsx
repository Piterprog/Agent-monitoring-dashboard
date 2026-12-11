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

export interface Folder { cwd: string; name: string; lastUsed: number; sessions: number; /** claude: Claude Code's own trust dialog was accepted there; here: you trusted it in this dashboard; none: neither */ trust?: 'claude' | 'here' | 'none' }
/** one folder's sub-folders, from the chat helper (it alone sees your disk) */
export interface FolderList { path: string; home: string; parent: string | null; dirs: { name: string; path: string; git: boolean; sessions: number }[]; more?: boolean }
type StartBody = { cwd: string; message: string; model: string; mode: ChatMode; effort?: ChatEffort; trust?: boolean; /** Claude Code's session name (claude --name) */ name?: string; /** Remote Control (claude --remote-control) */ remote?: boolean };
/** what the dialog hands on when you press Start: it closes at once, and PendingStart runs it, waits for the card and opens it */
export interface NewStart {
  cwd: string;
  /** a session that is continued (its name and id), else a new one */
  cont?: string;
  contId?: string;
  /** the name typed for a new session (brought back with Edit and retry) */
  name?: string;
  /** App's own key for the banner */
  key?: string;
  /** the request itself: a new session's id (or the start of it, while Claude Code has not listed it yet), and the run to follow */
  run: () => Promise<{ id?: string; short?: string; stream?: ReadableStream<Uint8Array> | null; dashboardOnly?: string }>;
  /** what you wrote, to bring back into the dialog when it cannot start */
  text: string;
}
/** the dialog opened again after a start that failed: why, and the trust question when that was it */
export interface Retry { err?: string; untrusted?: 'here' | 'cc' }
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
  start: (b: StartBody) => Promise<{ sessionId?: string; shortId?: string; dashboardOnly?: string }>;
  /** Run on: Cloud (claude --cloud): a session in Anthropic's cloud; answers when Claude Code made it (it may take a minute) */
  startCloud?: (b: { cwd: string; task: string; model: string }) => Promise<CloudSession>;
  /** a cloud session was started: show it */
  onCloud?: (c: CloudSession) => void;
  /** the live sessions (the folder's sessions are listed) */
  sessions: LiveSession[];
  /** the folder's past sessions (History), to continue one instead */
  history: (cwd: string) => Promise<SessionSummary[]>;
  /** write the next message to an existing session (Continue) */
  send: (r: ChatRequest, signal: AbortSignal) => Promise<ReadableStream<Uint8Array>>;
  /** open a live session's chat */
  onOpen: (sessionId: string) => void;
  /** a folder to start in (+ on a project, the open chat's), over the remembered / recent one */
  initialCwd?: string;
  /** a prompt handed in (Tips → Ask Claude → New session, a start that failed): fills the task box instead of the saved draft */
  initialText?: string;
  /** /clear: the session's own model, permissions and effort */
  initialModel?: string;
  initialMode?: ChatMode;
  initialEffort?: ChatEffort;
  /** opened again after a start that failed: why, and the name / the session continued then */
  retry?: Retry;
  initialName?: string;
  initialCont?: { id: string; name: string };
  /** Start: the dialog closes and this runs the start */
  submit: (j: NewStart) => void;
  onClose: () => void;
}

/** what each permission mode means, in one line */
const MODE_HELP: Record<ChatMode, string> = {
  ask: 'Claude asks before every file edit and command.',
  edits: 'Claude edits files without asking; it asks before running commands.',
  auto: 'Claude runs what it judges safe; it asks before risky actions.',
  plan: 'Claude only reads and writes a plan; it changes nothing until you approve the plan.',
};
/** a background session asks only through the hook: it is started as one only when the dashboard can answer it (Settings → Connections);
 *  else the dashboard's own run, which asks in the chat. Said in one short line, only when it is not a background session. */
const setupLine = (s: ChatStatus | null | undefined) => (!s?.available || s.background ? null
  : s.approvals
  ? 'Runs from the dashboard only (not in claude agents / /resume): the installed hook is older — run the install command in Settings → Connections again.'
  : 'Runs from the dashboard only (not in claude agents / /resume): turn on Settings → Connections → “Answer terminal prompts and questions here”.');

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

/** a start the bridge refused: the trust question, or the reason said for a person */
export function startError(e: unknown): Retry {
  const m = e instanceof Error ? e.message : String(e);
  if (m === 'folder not trusted') return { untrusted: 'here' };
  if (m === 'folder not trusted by Claude Code') return { untrusted: 'cc' };
  return { err: WHY[m] ?? m };
}
/** why a session asked for as a background one runs from the dashboard only */
const ONLY_HERE: Record<string, string> = {
  'answers-off': 'It runs from the dashboard only (not in claude agents): Settings → Connections → “Answer terminal prompts and questions here” is off.',
  'old-hook': 'It runs from the dashboard only (not in claude agents): run the install command in Settings → Connections again.',
  'old-helper': 'It runs from the dashboard only (not in claude agents): restart the chat helper to start real Claude Code sessions.',
};
const MODE_LABEL: Record<ChatMode, string> = { ask: 'Ask me', edits: 'Allow edits', auto: 'Auto mode', plan: 'Plan only' };
const shq = (f: string) => (/^[\w/.~-]+$/.test(f) ? f : `'${f.replace(/'/g, `'\\''`)}'`);

/** Start a Claude Code session on this computer (through the chat helper) in a folder of yours, then work with it in its Chat.
 *  Task first; folder, model and permissions as chips under it; the rest under More. Start closes the dialog at once. */
export function NewSession({ folders, recipes, models, defaultModel, status, browse, start, startCloud, onCloud, sessions, history, send, onOpen, initialCwd, initialText, initialModel, initialMode, initialEffort, retry, initialName, initialCont, submit, onClose }: NewSessionProps) {
  const saved = useRef(load()).current;
  const [br, setBr] = useState<{ list: FolderList | null; err: string | null; q: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // a cloud start answers only when Claude Code made it: the dialog stays until then (Esc would only hide where it went)
  useEscape(() => { if (!busy) onClose(); });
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
  const [name, setName] = useState(initialName ?? '');
  const [model, setModel] = useState(initialModel ?? saved.model ?? defaultModel ?? models[0]?.id ?? '');
  const [mode, setMode] = useState<ChatMode>(initialMode && MODE_HELP[initialMode] ? initialMode : saved.mode && MODE_HELP[saved.mode] ? saved.mode : 'ask');
  // Remote Control: only a Claude Code background session (the dashboard's own run cannot be connected)
  const [remote, setRemote] = useState(saved.remote === true);
  const canRemote = !!status?.available && !!status.background;
  // Run on: this computer, or Anthropic's cloud (claude --cloud; started by the chat helper)
  const [where, setWhere] = useState<'here' | 'cloud'>(saved.where === 'cloud' ? 'cloud' : 'here');
  const canCloud = !!startCloud && !!status?.available;
  const [effort, setEffort] = useState<ChatEffort | ''>(initialEffort ?? (EFFORTS.some(([v]) => v === saved.effort) ? saved.effort ?? '' : ''));
  // effort, Run on and Remote: folded under More (open when one of them is not the default)
  const [more, setMore] = useState(false);
  const [ideas, setIdeas] = useState<{ title: string; text: string }[]>([]);
  const [err, setErr] = useState<string | null>(retry?.err ?? null);
  // the bridge refused the folder: Claude Code's trust dialog was never accepted there. Asked here instead, for that folder only
  // 'cc': Claude Code itself never trusted it — a background session (the kind Claude Code lists) cannot ask
  const [untrusted, setUntrusted] = useState<false | 'here' | 'cc'>(retry?.untrusted ?? false);
  // a question or an error belongs to one folder: another folder takes it away (compared, so effects run twice in dev keep it)
  const shownFor = useRef(cwd);
  useEffect(() => { if (shownFor.current === cwd) return; shownFor.current = cwd; setUntrusted(false); setErr(null); }, [cwd]);
  /** Continue: the task goes to this session instead of a new one */
  const [cont, setCont] = useState<{ id: string; name: string } | null>(initialCont ?? null);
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
    try {
      const list = await browse!(p);
      // an odd answer (an older helper, a proxy page) must not take the whole page down
      if (!list || typeof list.path !== 'string' || typeof list.home !== 'string' || !Array.isArray(list.dirs)) throw new Error('The chat helper sent an answer the dashboard cannot read. Restart it (Settings → Connections).');
      setBr({ list, err: null, q: '' });
    } catch (e) { const m = e instanceof Error ? e.message : String(e); setBr(b => ({ list: b?.list ?? null, err: WHY[m] ?? m, q: '' })); }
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
  // back from the terminal (you ran `cd … && claude` and accepted the trust question): read how the folders are trusted again
  const foldersRef = useRef(folders);
  foldersRef.current = folders;
  useEffect(() => {
    const again = () => { void foldersRef.current().then(f => { setKnown(f); if (f.find(x => x.cwd === cwd.trim().replace(/\/+$/, ''))?.trust === 'claude') setUntrusted(u => (u === 'cc' ? false : u)); }).catch(() => {}); };
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  }, [cwd]);
  useEffect(() => { if (!model || (models.length && !models.some(m => m.id === model))) { const m = defaultModel ?? models[0]?.id; if (m) setModel(m); } }, [models, defaultModel, model]);
  // remember the choices and an unsent task; a folder handed in (+ on a project, the open chat's) is remembered only once you start there
  useEffect(() => { save({ ...(cwd === initialCwd ? { cwd: load().cwd } : { cwd }), model, mode, effort, draft: text, remote, where }); }, [cwd, model, mode, effort, text, remote, where]);
  // focus moves in on open and back to the opener on close
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const t = ref.current?.querySelector<HTMLTextAreaElement>('textarea');
    t?.focus(); t?.setSelectionRange(t.value.length, t.value.length);
    return () => { if (prev?.isConnected) prev.focus?.(); };
  }, []);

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
  // how the picked folder is trusted, when it is one of yours the helper checked (a typed one is found out at Start)
  const trust = known.find(f => f.cwd === folderNow)?.trust;
  // trusted for the dashboard only (you said so here before): it runs the dashboard's way, which honours that
  const hereOnly = trust === 'here';
  const go = async (trustIt = false) => {
    if (!ready) return;
    const folder = cwd.trim().replace(/\/+$/, '') || '/';
    if (cont) {
      // the next message of an existing session
      const c = cont, msg = { sessionId: c.id, message: text, model, mode, ...(effort ? { effort } : {}) };
      save({ cwd: folder, model, mode, effort, draft: '', remote, where });
      submit({ cwd: folder, cont: c.name, contId: c.id, text, run: async () => ({ id: c.id, stream: await send(msg, new AbortController().signal) }) });
      return;
    }
    if (cloud && startCloud) {
      setBusy(true); setErr(null);
      try {
        const c = await startCloud({ cwd: folder, task: text.trim(), model });
        save({ cwd: folder, model, mode, effort, draft: '', remote, where });
        onCloud?.(c);
      } catch (e) { const r = startError(e); if (r.untrusted) setUntrusted(r.untrusted); else setErr(r.err ?? null); }
      setBusy(false);
      return;
    }
    const t = trustIt || hereOnly;
    const body: StartBody = { cwd: folder, message: text, model, mode, ...(effort ? { effort } : {}), ...(t ? { trust: true } : {}), ...(name.trim() ? { name: name.trim() } : {}), ...(remote && canRemote && !t ? { remote: true } : {}) };
    save({ cwd: folder, model, mode, effort, draft: '', remote, where }); // the task is on its way: not a draft any more
    submit({ cwd: folder, text, ...(name.trim() ? { name: name.trim() } : {}), run: async () => { const r = await start(body); return { id: r.sessionId, short: r.shortId, dashboardOnly: r.dashboardOnly }; } });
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
  const pickerOpen = picking || !folderNow;
  const working = rows.filter(r => r.working).length;
  // what More holds that is not the default, said on its button
  const moreSaid = [!cloud && effort && (EFFORTS.find(([v]) => v === effort)?.[1] ?? `${effort} effort`), cloud && 'Cloud', !cloud && remote && canRemote && !cont && 'Remote'].filter(Boolean) as string[];
  const askTrust = !cloud && !cont && (untrusted || trust === 'none');
  const cmd = `cd ${shq(folderNow)} && claude`;

  return (
    <div className="modal-bg" onClick={() => { if (!busy) onClose(); }}>
      <div className="modal ns" role="dialog" aria-modal="true" aria-labelledby={`${id}-h`} tabIndex={-1} ref={ref} onKeyDown={trap} onClick={e => e.stopPropagation()}>
        <h2 id={`${id}-h`}>New session</h2>
        {off && <div className="ns-off" role="note"><b>Start the chat helper first.</b> It runs Claude Code and sees your folders on this computer (localhost only):
          <code className="mono">{bridgeCmd()}</code></div>}
        {cont && <div className="ns-cont" role="note" aria-label="Continuing"><span>↪ Continue <b>{cont.name}</b> — your message goes to that session.</span>
          <button type="button" className="ns-x" aria-label="Start a new session instead" title="Start a new session instead" onClick={() => setCont(null)}>✕</button></div>}
        <div className="ns-box">
          {/* a name for the new session, always in sight: Claude Code's own (claude --name), so the terminal and /resume show it too; rename it later from its ⋯ menu */}
          {!cont && !cloud && <input className="ns-name" aria-label="Session name (optional)" placeholder="Session name (optional) — otherwise Claude names it" maxLength={80} value={name}
            onChange={e => setName(e.target.value.replace(/[\x00-\x1f\x7f]/g, ''))} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); ref.current?.querySelector('textarea')?.focus(); } }} />}
          {/* always shown, also once the box has text: says what goes in it */}
          <label className="ns-cap" htmlFor={`${id}-msg`}>{cont ? 'Your next message' : 'What should Claude do?'}</label>
          <textarea id={`${id}-msg`} className="ns-msg" rows={4} value={text} placeholder={cont ? `Your next message to ${cont.name}. Enter sends · Shift+Enter new line` : 'e.g. “Find why the login test fails and fix it”. Enter starts · Shift+Enter new line'}
            onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void go(); } }} />
          <div className="ns-bar">
            <button type="button" className="ns-chip ns-fold" aria-expanded={pickerOpen} aria-label={folderNow ? `Folder: ${folderNow}${trust === 'none' ? ' (not trusted yet)' : ''}. Change` : 'Pick a folder'} title={folderNow || 'Pick the folder Claude works in'}
              onClick={() => { setPicking(v => !v); setBr(null); }}>
              <span className="ns-fic" aria-hidden="true" /><span className="ns-fname">{folderNow ? lastPart(folderNow) : 'Pick a folder'}</span>
              {trust === 'none' && !cloud && <span className="ns-ftrust" aria-hidden="true">not trusted</span>}
              <span className="ns-caret" aria-hidden="true" /></button>
            <select className="ns-chip" aria-label="Model" title="Model" value={model} onChange={e => setModel(e.target.value)}>{models.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}</select>
            {!cloud && <select className="ns-chip" aria-label="Permissions" title="Permissions: what Claude may do without asking" value={mode} onChange={e => setMode(e.target.value as ChatMode)}>
              <option value="ask">Ask me</option><option value="edits">Allow edits</option><option value="auto">Auto mode</option><option value="plan">Plan only</option>
            </select>}
            <button type="button" className="ns-chip ns-morebtn" aria-expanded={more} aria-controls={`${id}-more`} onClick={() => setMore(v => !v)}>
              <span className={`ns-caret${more ? ' open' : ' side'}`} aria-hidden="true" />More{moreSaid.length ? <span className="ns-moresaid"> · {moreSaid.join(' · ')}</span> : null}</button>
          </div>
          {more && <div className="ns-more-p" id={`${id}-more`}>
            <div className="ns-bar">
              {!cloud && <select className="ns-chip" aria-label="Effort" title="How hard Claude thinks before it answers (claude --effort); higher thinks longer and uses more of your limits" value={effort} onChange={e => setEffort(e.target.value as ChatEffort | '')}>
                {EFFORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>}
              {canCloud && !cont && <select className="ns-chip" aria-label="Run on" title="Where Claude runs: this computer, or Anthropic's cloud (claude --cloud; seen at claude.ai/code)" value={where} disabled={busy} onChange={e => setWhere(e.target.value as 'here' | 'cloud')}>
                <option value="here">This computer</option><option value="cloud">Cloud</option></select>}
              {canRemote && !cont && !cloud && <label className="ns-chip ns-rc" title="Remote Control: continue it on your phone or at claude.ai/code while it runs here (its conversation goes through Anthropic’s servers while connected)">
                <input type="checkbox" checked={remote} onChange={e => setRemote(e.target.checked)} aria-label="Remote Control" /> Remote</label>}
            </div>
          </div>}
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
        {rows.length > 0 && !pickerOpen && <div className="ns-past">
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
        {ideas.length > 0 && !cont && !pickerOpen && <div className="ns-ideas" aria-label="Start from a recipe" role="group">
          {ideas.map(r => <button type="button" key={r.title} className="ns-idea" title={r.text} onClick={() => addIdea(r.text)}>{r.title}</button>)}
        </div>}
        {cloud ? <p className="ns-modehelp"><b>Cloud:</b> Claude runs in Anthropic’s cloud on this folder’s GitHub branch, as it is on GitHub (push your commits first); with no GitHub remote, Claude Code uploads the committed repo (not uncommitted changes). It uses your plan’s limits. You follow it at claude.ai/code or in the Claude app; here you can send it follow-ups.</p>
        : <p className="ns-modehelp"><b>{MODE_LABEL[mode]}:</b> {MODE_HELP[mode]} You answer its questions in its Chat here.</p>}
        {!cloud && !cont && setupLine(status) && <p className="ns-setup" role="note">{setupLine(status)}</p>}
        {err && <p className="ns-err" role="alert">{err}</p>}
        {/* known before Start for a folder of yours; found out at Start for a typed one */}
        {askTrust && (untrusted === 'here'
          ? <div className="ns-trust" role="alert">
            <p><b>Claude Code has not been trusted in this folder yet.</b> Starting here loads the folder’s own settings: its hooks and MCP servers can run commands on your computer. Continue only if you know what is in it.</p>
            <button type="button" className="btn" disabled={!ready} onClick={() => void go(true)}>Trust this folder and start</button>
          </div>
          : <div className="ns-trust" role={untrusted ? 'alert' : 'note'}>
            <p><b>Claude Code has not been trusted in this folder yet.</b> New sessions run as Claude Code background sessions (you see them in <code>claude agents</code> and <code>/resume</code>), and those cannot ask. Open the folder once in a terminal and accept the question, then Start:</p>
            <div className="ns-tcmd"><code className="mono">{cmd}</code><CopyButton text={cmd} label="Copy command" /></div>
            <button type="button" className="btn" disabled={!ready} title="Trust it for the dashboard only: this session runs from here and Claude Code's own lists do not show it. Its hooks and MCP servers can run commands on your computer." onClick={() => void go(true)}>Start here only</button>
          </div>)}
        <div className="modal-f">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>Cancel</button>
          <button type="button" className="btn pri" disabled={!ready} onClick={() => void go()}>{busy ? 'Starting in the cloud…' : cont ? 'Send' : cloud ? 'Start in the cloud' : 'Start'} <kbd>↩</kbd></button>
        </div>
      </div>
    </div>
  );
}

/** each start runs once, also when React mounts its banner twice (StrictMode in dev) */
const runs = new WeakMap<NewStart, ReturnType<NewStart['run']>>();
const runOnce = (j: NewStart) => { let p = runs.get(j); if (!p) { p = j.run(); runs.set(j, p); } return p; };

/** A start handed on by New session (or Fork): it runs the request, says "Starting…" until the card exists (then opens it), or why it
 *  could not start — with Edit, which opens New session again with what you wrote. */
export function PendingStart({ job, sessions, attach, onReady, onDismiss, onEdit }: {
  job: NewStart; sessions: LiveSession[];
  attach: (id: string) => Promise<ReadableStream<Uint8Array> | null>;
  onReady: (id: string) => void; onDismiss: () => void;
  /** open New session again, with the text and why */
  onEdit?: (r: Retry) => void;
}) {
  const [got, setGot] = useState<{ id?: string; short?: string; note?: string } | null>(null);
  // a continued session is listed already: it counts as there once its run has said something (else Claude's error would be lost)
  const [spoke, setSpoke] = useState(false);
  const [fail, setFail] = useState<Retry | null>(null);
  const [slow, setSlow] = useState(false);
  const found = got && (!job.contId || spoke) ? sessions.find(s => (got.id ? s.id === got.id : !!got.short && s.id.startsWith(got.short))) : undefined;
  // a card normally shows up within seconds; after 45 s say where else to look
  useEffect(() => { const t = setTimeout(() => setSlow(true), 45_000); return () => clearTimeout(t); }, [job]);
  const readied = useRef(false);
  useEffect(() => { if (found && !fail && !readied.current) { readied.current = true; onReady(found.id); } }, [found, fail, onReady]);
  // the request, then the run: a bridge error (bad model, claude missing…) before the transcript exists is the only way to learn why
  useEffect(() => {
    let live = true;
    void (async () => {
      let r: Awaited<ReturnType<NewStart['run']>>;
      try { r = await runOnce(job); } catch (e) { if (live) setFail(startError(e)); return; }
      if (!live) return;
      setGot({ id: r.id, short: r.short, note: r.dashboardOnly && ONLY_HERE[r.dashboardOnly] });
      const s = r.stream ?? (r.id ? await attach(r.id).catch(() => null) : null);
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
          if (o?.type === 'bridge_error' && live) setFail({ err: helpFor((o.stderr ?? '').trim().split('\n').filter(Boolean).pop() || `claude exited with code ${o.code}`) });
          else if (o && live) setSpoke(true);
        }
      }
      if (live) setSpoke(true); // the run ended without an error
    })();
    return () => { live = false; };
  }, [job, attach]);
  if (found && !fail) return null;
  const where = job.cont ?? lastPart(job.cwd);
  if (fail) {
    const why = fail.untrusted ? 'Claude Code has not been trusted in this folder yet.' : fail.err;
    return <div className="banner nudge err ns-pend" role="alert"><span>{job.cont ? `Could not continue ${job.cont}` : `Claude could not start in ${lastPart(job.cwd)}`}: <code>{why}</code></span>
      {onEdit && <button className="btn" onClick={() => onEdit(fail)}>{fail.untrusted ? 'Review…' : 'Edit and retry'}</button>}
      <button className="btn" onClick={onDismiss}>Dismiss</button></div>;
  }
  return <div className="banner nudge ns-pend"><span role="status"><span className="ns-spin" aria-hidden="true" />{slow
      ? <>Claude in {where} has not shown up yet. It may still be starting; if not, look for it in Sessions, or in the chat helper’s log (Settings → Connections).</>
      : <>{job.cont ? `Continuing ${job.cont}…` : `Starting Claude in ${where}…`}{got?.note ? <> {got.note}</> : null}</>}</span><button className="btn" onClick={onDismiss}>Dismiss</button></div>;
}
