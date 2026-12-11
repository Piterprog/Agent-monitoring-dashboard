import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CHAT_FOLDER_COLORS, type AvEvent, type ChatFolder, type ChatFolderColor, type ChatFolders, type CloudSession as Cloud, type LiveSession } from '@av/shared';
import { AgentDrawer } from '../components/AgentDrawer';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { NEW_SESSION_EVENT } from '../components/NewSession';
import { askFork, askRemote, CLOUD_OPEN_KEY, CLOUD_SESSION_EVENT } from '../newSessionEvent';
import { CloudSession } from '../components/CloudSession';
import { useEscape } from '../escStack';
import { sessionState } from '../sessionStatus';
import { agoShort } from '../format';
import { useTick } from '../useTick';
import { Icon } from '../components/icons';
import type { Focus } from '../Views';
import '../styles/chats.css';
import { loadEndedSession } from '../endedSession';
import { CopyButton } from '../components/CopyButton';
import { api } from '../api';
import { attachCommand } from '../resume';
import { Menu } from '../components/Menu';

/** chats a project shows before "Show N more" */
const FIRST = 5;
const OPEN_KEY = 'av.chats.open';
const SIDE_KEY = 'av.chats.side';
const LIST_KEY = 'av.chats.list';
/** the Details column needs room next to the chat */
const WIDE = '(min-width: 1320px)'; // list (≤300) + Details (≤360) still leave the chat ~650 px to read
/** what a dragged chat carries */
const DRAG = 'text/x-av-session';
const COLOR_NAME: Record<ChatFolderColor, string> = { red: 'Red', orange: 'Orange', yellow: 'Yellow', green: 'Green', teal: 'Teal', blue: 'Blue', purple: 'Purple', pink: 'Pink', gray: 'Gray' };

export interface Project { cwd: string; name: string; last: number; sessions: LiveSession[] }

/** the Chats screen's folders, on the server (the dashboard DB) */
export interface FolderApi {
  load: () => Promise<ChatFolders>;
  add: (name: string, color: ChatFolderColor) => Promise<ChatFolder>;
  update: (id: string, p: Partial<Pick<ChatFolder, 'name' | 'color'>>) => Promise<unknown>;
  remove: (id: string) => Promise<unknown>;
  move: (sessionId: string, folderId: string | null) => Promise<unknown>;
  /** a project's color (null: none) */
  projectColor?: (cwd: string, color: ChatFolderColor | null) => Promise<unknown>;
}

const folderName = (cwd: string) => cwd.replace(/\/+$/, '').split('/').pop() || cwd || 'No folder';
const newest = (a: LiveSession, b: LiveSession) => (b.lastEventAt ?? 0) - (a.lastEventAt ?? 0);
const matcher = (q: string) => { const n = q.trim().toLowerCase(); return (s: LiveSession) => !n || [s.name, s.cwd, s.branch].some(v => (v ?? '').toLowerCase().includes(n)); };

/** The sessions as projects (by folder): newest activity first, and the newest chat first inside each. */
export function projectsOf(sessions: LiveSession[], q: string): Project[] {
  const hit = matcher(q);
  const by = new Map<string, Project>();
  for (const s of sessions) {
    if (!hit(s)) continue;
    const p = by.get(s.cwd) ?? { cwd: s.cwd, name: folderName(s.cwd), last: 0, sessions: [] };
    p.sessions.push(s); p.last = Math.max(p.last, s.lastEventAt ?? 0);
    by.set(s.cwd, p);
  }
  const out = [...by.values()];
  for (const p of out) p.sessions.sort(newest);
  return out.sort((a, b) => b.last - a.last);
}

const newIn = (cwd?: string) => window.dispatchEvent(new CustomEvent(NEW_SESSION_EVENT, { detail: cwd ? { cwd } : {} }));

const LIST_W_KEY = 'av.chats.listW';
/** the chat list moves a little, never far: between these widths (px) */
const LIST_MIN = 260, LIST_MAX = 420; // under 260 the search box shrinks to a few letters
const clampListW = (w: number) => Math.round(Math.max(LIST_MIN, Math.min(LIST_MAX, w)));

/** the chat list's width: dragged by its right edge (arrow keys too), remembered, double-click back to the default */
function useListWidth() {
  const ref = useRef<HTMLElement>(null);
  const drag = useRef<{ x: number; w: number } | null>(null);
  const [width, setWidthState] = useState<number | null>(() => { try { const v = Number(localStorage.getItem(LIST_W_KEY)); return v > 0 ? clampListW(v) : null; } catch { return null; } });
  // the default width is fluid (CSS clamp): measured, so the separator can always say its value
  const [measured, setMeasured] = useState(LIST_MIN);
  useLayoutEffect(() => {
    if (width) return;
    const read = () => setMeasured(clampListW(ref.current?.offsetWidth ?? 0));
    read(); window.addEventListener('resize', read); return () => window.removeEventListener('resize', read);
  }, [width]);
  const setWidth = (w: number | null) => { setWidthState(w); try { if (w) localStorage.setItem(LIST_W_KEY, String(w)); else localStorage.removeItem(LIST_W_KEY); } catch { /* private mode */ } };
  const endDrag = () => { drag.current = null; document.body.classList.remove('dragging-x'); };
  // a zoomed page: pointer moves are in screen px, widths in layout px
  const zoom = () => { const n = ref.current; const r = n?.getBoundingClientRect().width ?? 0; return n && n.offsetWidth > 0 && r > 0 ? r / n.offsetWidth : 1; };
  const at = (x: number) => clampListW(drag.current!.w + (x - drag.current!.x) / zoom());
  const grip = <div className="ch-grip" role="separator" aria-orientation="vertical" aria-label="Resize the chat list" tabIndex={0}
    aria-valuemin={LIST_MIN} aria-valuemax={LIST_MAX} aria-valuenow={width ?? measured} title="Drag to resize · double-click to reset"
    onPointerDown={e => { if (e.button !== 0) return; e.currentTarget.setPointerCapture?.(e.pointerId); drag.current = { x: e.clientX, w: width ?? ref.current?.offsetWidth ?? 280 }; document.body.classList.add('dragging-x'); }}
    onPointerMove={e => { if (drag.current) setWidthState(at(e.clientX)); }}
    onPointerUp={e => { if (!drag.current) return; const w = at(e.clientX); endDrag(); setWidth(w); }}
    onPointerCancel={endDrag} onLostPointerCapture={endDrag}
    onKeyDown={e => { if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return; e.preventDefault(); const cur = width ?? ref.current?.offsetWidth ?? 280; setWidth(clampListW(cur + (e.key === 'ArrowRight' ? 24 : -24))); }}
    onDoubleClick={() => setWidth(null)} />;
  return { ref, width, grip };
}

function useWide() {
  const mq = useMemo(() => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(WIDE) : null), []);
  const [wide, setWide] = useState(() => mq?.matches ?? true);
  useEffect(() => {
    if (!mq) return;
    const h = () => setWide(mq.matches);
    mq.addEventListener?.('change', h);
    return () => mq.removeEventListener?.('change', h);
  }, [mq]);
  return wide;
}

function Swatches({ value, onPick, item }: { value?: ChatFolderColor; onPick: (c: ChatFolderColor) => void; item?: boolean }) {
  return <div className="ch-sw" role={item ? 'group' : 'radiogroup'} aria-label="Folder color">
    {CHAT_FOLDER_COLORS.map(c => <button key={c} type="button" role={item ? 'menuitemradio' : 'radio'} aria-checked={value === c} aria-label={COLOR_NAME[c]} title={COLOR_NAME[c]} data-color={c} className="ch-swc" onClick={() => onPick(c)} />)}
  </div>;
}

/** name + color, for a new folder or a rename */
function FolderForm({ initial, onDone, onCancel }: { initial?: { name: string; color: ChatFolderColor }; onDone: (name: string, color: ChatFolderColor) => void; onCancel: () => void }) {
  const [name, setName] = useState(initial?.name ?? '');
  const [color, setColor] = useState<ChatFolderColor>(initial?.color ?? 'blue');
  const ok = name.trim().length > 0 && name.trim().length <= 40;
  useEscape(onCancel);
  const done = () => { if (ok) onDone(name.trim(), color); };
  return <div className="ch-ff" data-color={color}>
    <input className="ch-q" aria-label="Folder name" placeholder="Folder name" maxLength={40} autoFocus value={name} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); done(); } }} />
    {!initial && <Swatches value={color} onPick={setColor} />}
    <div className="ch-ffb">
      <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      <button type="button" className="btn pri" disabled={!ok} onClick={done}>{initial ? 'Save' : 'Create'}</button>
    </div>
  </div>;
}

/** Rename a chat: Claude Code's own name, so /resume and the terminal show it too. A session open in a terminal keeps the name
 *  its process holds (and writes it again), so there the form gives the /rename command to type instead. */
function RenameForm({ session: s, onSave, onCancel }: { session: LiveSession; onSave: (name: string) => Promise<void>; onCancel: () => void }) {
  const [name, setName] = useState(s.name);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEscape(onCancel);
  const v = name.trim(), ok = v.length >= 1 && v.length <= 80 && v !== s.name;
  const inTerminal = s.status !== 'ended' && !!s.pid && ['interactive', 'bg'].includes(s.kind ?? '');
  const save = () => {
    if (!ok || busy || inTerminal) return;
    setBusy(true); setErr(null);
    onSave(v).catch((e: unknown) => { setErr(e instanceof Error ? e.message : 'could not rename'); setBusy(false); });
  };
  return <div className="ch-ff ch-ren">
    <input className="ch-q" aria-label={`New name for ${s.name}`} maxLength={80} autoFocus value={name} onFocus={e => e.currentTarget.select()}
      onChange={e => setName(e.target.value.replace(/[\x00-\x1f\x7f]/g, ''))} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); save(); } }} />
    {inTerminal && (s.kind === 'bg'
      // a background session has no terminal window: attach to it first, then rename it there
      ? <p className="ch-ren-t">It runs in the background, and Claude Code keeps the name it holds there. Attach to it in a terminal, then type the rename:
        <span className="cmdrow"><code className="cmd">{attachCommand(s.id)}</code><CopyButton text={attachCommand(s.id)} label="Copy the attach command" /></span>
        <span className="cmdrow"><code className="cmd">/rename {v || '…'}</code>{v && <CopyButton text={`/rename ${v}`} label="Copy the rename command" />}</span></p>
      : <p className="ch-ren-t">It is open in a terminal, and Claude Code keeps the name it holds there. Type this in its terminal:
        <span className="cmdrow"><code className="cmd">/rename {v || '…'}</code>{v && <CopyButton text={`/rename ${v}`} label="Copy the rename command" />}</span></p>)}
    {err && <p className="ch-err" role="alert">{err}</p>}
    <div className="ch-ffb">
      <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      {!inTerminal && <button type="button" className="btn pri" disabled={!ok || busy} onClick={save}>Save</button>}
    </div>
  </div>;
}

interface Props {
  sessions: LiveSession[]; events: AvEvent[];
  loadEvents: (q: { sessionId: string; agentId: string; limit: number }) => Promise<AvEvent[]>;
  /** the open chat (shared with the Agents screen's panel); none → the newest */
  focus: Focus | null; onFocus: (f: Focus | null) => void;
  /** your folders (absent: the list shows projects only) */
  folders?: FolderApi;
  /** archive a chat: hidden from the dashboard (its transcript stays in ~/.claude, its cost in Usage) */
  onArchive?: (sessionId: string) => Promise<void>;
  /** Ask Claude: a prompt for the open chat's box, never sent by itself */
  draft?: { id: string; text: string; onSent?: () => void };
  /** a session the live list no longer holds (opened from Sessions): loaded to continue it here */
  loadSession?: (id: string) => Promise<LiveSession>;
  /** Rename: Claude Code's own session name (the chat helper writes it); rejects with the reason */
  rename?: (sessionId: string, name: string) => Promise<unknown>;
  /** cloud sessions started here (claude --cloud): listed over the projects, opened in place of the chat */
  cloud?: CloudApi;
}
export interface CloudApi { list: () => Promise<Cloud[]>; send: (id: string, message: string) => Promise<unknown>; remove: (id: string) => Promise<unknown> }

type Group = { key: string; name: string; title: string; sessions: LiveSession[]; folder?: ChatFolder; cwd?: string; /** the pinned group of chats waiting for you */ needs?: true };

/** `#/chats`: your folders and the projects with their chats on the left, the open one on the rest of the screen (the side panel as a page). */
export function Chats({ sessions: live, events, loadEvents, focus, onFocus, folders, onArchive, draft, loadSession = loadEndedSession, rename = api.renameSession, cloud }: Props) {
  // a closed session opened from Sessions: not in the live list any more, so it is loaded and listed until the live model has it
  const [extra, setExtra] = useState<LiveSession | null>(null);
  const want = focus?.sessionId;
  const known = !!want && live.some(s => s.id === want);
  useEffect(() => {
    if (!want || known) return;
    let on = true;
    void loadSession(want).then(s => { if (on) setExtra(s); }, () => {});
    return () => { on = false; };
  }, [want, known, loadSession]);
  const everyone = useMemo(() => (extra && !live.some(s => s.id === extra.id) ? [extra, ...live] : live), [live, extra]);
  // archived here: gone at once, before the live snapshot drops it
  const [gone, setGone] = useState<Set<string>>(() => new Set());
  // renamed here: the new name at once, until the transcript says it too
  const [names, setNames] = useState<Map<string, string>>(() => new Map());
  useEffect(() => { setNames(m => { if (!m.size) return m; const n = new Map(m); for (const s of everyone) if (n.get(s.id) === s.name) n.delete(s.id); return n.size === m.size ? m : n; }); }, [everyone]);
  const sessions = useMemo(() => {
    const kept = gone.size ? everyone.filter(s => !gone.has(s.id)) : everyone;
    return names.size ? kept.map(s => (names.has(s.id) ? { ...s, name: names.get(s.id)! } : s)) : kept;
  }, [everyone, gone, names]);
  const [renamingChat, setRenamingChat] = useState<string | null>(null);
  const [sure, setSure] = useState<string | null>(null);
  const now = useTick(15_000);
  const [q, setQ] = useState('');
  const [more, setMore] = useState<Set<string>>(new Set());
  const [sidePref, setSidePref] = useState(() => { try { return localStorage.getItem(SIDE_KEY) === 'on'; } catch { return false; } });
  const [listOpen, setListOpen] = useState(() => { try { return localStorage.getItem(LIST_KEY) !== 'off'; } catch { return true; } });
  const toggleList = () => setListOpen(v => { try { localStorage.setItem(LIST_KEY, v ? 'off' : 'on'); } catch { /* private mode */ } return !v; });
  const list = useListWidth();
  const wide = useWide();
  const [fold, setFold] = useState<ChatFolders>({ folders: [], items: {} });
  const [err, setErr] = useState<string | null>(null);
  const [making, setMaking] = useState<{ thenMove?: string } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ kind: 'row' | 'folder' | 'project'; id: string } | null>(null);
  const [dropOn, setDropOn] = useState<string | null>(null);
  // cloud sessions: the dashboard's own list; one open shows in place of the chat until a chat is picked
  const [clouds, setClouds] = useState<Cloud[]>([]);
  // the one open in this tab (also after a reload, or started from New session before Chats was shown)
  const [cloudOpen, setCloudOpen] = useState<string | null>(() => { try { return sessionStorage.getItem(CLOUD_OPEN_KEY); } catch { return null; } });
  useEffect(() => { try { if (cloudOpen) sessionStorage.setItem(CLOUD_OPEN_KEY, cloudOpen); else sessionStorage.removeItem(CLOUD_OPEN_KEY); } catch { /* private mode */ } }, [cloudOpen]);
  const reloadCloud = useCallback(() => (cloud ? cloud.list().then(setClouds, () => {}) : Promise.resolve()), [cloud]);
  useEffect(() => { void reloadCloud(); window.addEventListener('focus', reloadCloud); return () => window.removeEventListener('focus', reloadCloud); }, [reloadCloud]);
  useEffect(() => {
    const on = (e: Event) => { const id = (e as CustomEvent<{ id: string }>).detail?.id; void reloadCloud().then(() => { if (id) setCloudOpen(id); }); };
    window.addEventListener(CLOUD_SESSION_EVENT, on); return () => window.removeEventListener(CLOUD_SESSION_EVENT, on);
  }, [reloadCloud]);
  const cloudShown = cloudOpen ? clouds.find(c => c.id === cloudOpen) ?? null : null;
  const pickChat = (f: Focus) => { setCloudOpen(null); onFocus(f); };

  const reload = useCallback(() => { if (folders) void folders.load().then(setFold).catch(() => {}); }, [folders]);
  useEffect(() => { reload(); }, [reload]);
  // folders live on the server and are shared by every open tab: pick up changes made elsewhere when this tab comes back
  useEffect(() => { window.addEventListener('focus', reload); return () => window.removeEventListener('focus', reload); }, [reload]);
  const act = (p: Promise<unknown>) => { setErr(null); void p.then(reload, (e: Error) => { setErr(`Could not save: ${e.message}`); reload(); }); };
  const archive = (s: LiveSession) => {
    setMenu(null); setSure(null); setErr(null);
    setGone(g => new Set(g).add(s.id));
    if (focus?.sessionId === s.id) onFocus(null);
    void onArchive!(s.id).catch((e: Error) => { setGone(g => { const n = new Set(g); n.delete(s.id); return n; }); setErr(`Could not archive ${s.name}: ${e.message}`); });
  };
  const move = (sid: string, fid: string | null) => { setMenu(null); setFold(f => { const items = { ...f.items }; if (fid) items[sid] = fid; else delete items[sid]; return { ...f, items }; }); if (folders) act(folders.move(sid, fid)); };

  // a chat waiting for you (a question or an approval) is pinned on top, out of its folder or project, never behind Show more
  const needsYou = useMemo(() => sessions.filter(s => sessionState(s, Date.now()).key === 'approval').sort(newest), [sessions]);
  // the folded strip keeps the working chats one click away (the newest few)
  const working = useMemo(() => sessions.filter(s => sessionState(s, Date.now()).key === 'working').sort(newest).slice(0, 6), [sessions]);
  const groups = useMemo(() => {
    const hit = matcher(q), byId = new Map(fold.folders.map(f => [f.id, f])), pinned = new Set(needsYou.map(s => s.id));
    const inFolder = (s: LiveSession) => { const id = fold.items[s.id]; return id && byId.has(id) ? id : null; };
    const needs = needsYou.filter(hit);
    const out: Group[] = needs.length ? [{ key: 'needs', name: 'Needs you', title: 'Chats waiting for your answer or approval', sessions: needs, needs: true }] : [];
    out.push(...fold.folders.map(f => ({ key: `f:${f.id}`, name: f.name, title: `${f.name} — your folder`, folder: f, sessions: sessions.filter(s => !pinned.has(s.id) && inFolder(s) === f.id && hit(s)).sort(newest) }))
      .filter(g => !q.trim() || g.sessions.length > 0));
    for (const p of projectsOf(sessions.filter(s => !inFolder(s) && !pinned.has(s.id)), q)) out.push({ key: `p:${p.cwd}`, name: p.name, title: p.cwd, cwd: p.cwd, sessions: p.sessions });
    return out;
  }, [sessions, q, fold, needsYou]);
  const newestS = useMemo(() => [...sessions].sort(newest)[0], [sessions]);
  // the chat you had open (this tab, also after a reload), else the newest one
  const last = (() => { try { return sessionStorage.getItem(OPEN_KEY); } catch { return null; } })();
  const open = (focus && sessions.find(s => s.id === focus.sessionId)) || (last && sessions.find(s => s.id === last)) || newestS;
  useEffect(() => { if (open) try { sessionStorage.setItem(OPEN_KEY, open.id); } catch { /* private mode */ } }, [open?.id]);
  const agent = open && (open.agents.find(a => a.id === (focus?.sessionId === open.id ? focus.agentId : 'main')) ?? open.agents.find(a => a.id === 'main'));
  const toggleSide = () => setSidePref(v => { try { localStorage.setItem(SIDE_KEY, v ? 'off' : 'on'); } catch { /* private mode */ } return !v; });
  const closeMenu = useCallback(() => setMenu(null), []);

  if (!sessions.length) return (
    <div className="chats empty">
      <div className="view-empty"><div>
        <h2>No chats yet</h2>
        <p>Start Claude Code in one of your folders and talk to it here.</p>
        <button type="button" className="btn pri" onClick={() => newIn()}>New session</button>
      </div></div>
    </div>
  );

  // drop a chat on a folder (in it) or on a project (back out of its folder)
  const dropProps = (g: Group) => folders ? {
    onDragOver: (e: React.DragEvent) => { if (![...(e.dataTransfer?.types ?? [])].includes(DRAG)) return; e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'; setDropOn(g.key); },
    onDragLeave: (e: React.DragEvent) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setDropOn(k => (k === g.key ? null : k)); },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault(); setDropOn(null);
      const sid = e.dataTransfer?.getData(DRAG); if (!sid) return;
      const s = sessions.find(x => x.id === sid); if (!s) return;
      if (g.folder) { if (fold.items[sid] !== g.folder.id) move(sid, g.folder.id); }
      else if (g.cwd === s.cwd && fold.items[sid]) move(sid, null);
    },
  } : {};

  return (
    <div className={`chats${listOpen ? '' : ' folded'}`} style={listOpen && list.width ? { '--chlw': `${list.width}px` } as React.CSSProperties : undefined}>
      {!listOpen ? <nav className="ch-list ch-strip" aria-label="Chats">
        <button type="button" className="ch-plus ch-tog" aria-label="Show chat list" title="Show the chat list" aria-expanded="false" onClick={toggleList}>»</button>
        <button type="button" className="ch-plus" aria-label="New session" title="New session: start Claude Code in a folder of yours (N · Alt+N)" onClick={() => newIn()}>+</button>
        {needsYou.length > 0 && <button type="button" className="ch-plus ch-need" aria-label={`${needsYou.length} chat${needsYou.length === 1 ? '' : 's'} need${needsYou.length === 1 ? 's' : ''} you`}
          title={`Needs you: ${needsYou.map(s => s.name).join(', ')}`} onClick={() => onFocus({ sessionId: needsYou[0].id, agentId: 'main', pane: 'chat' })}>{needsYou.length}</button>}
        {working.map(s => <button key={s.id} type="button" className="ch-plus ch-mini" aria-label={`${s.name} — Working`} title={`${s.name} — Working`} aria-current={open?.id === s.id ? 'true' : undefined}
          onClick={() => onFocus({ sessionId: s.id, agentId: 'main', pane: 'chat' })}>{(s.name.trim()[0] ?? '·').toUpperCase()}<i className="ch-mdot" aria-hidden /></button>)}
      </nav> : <nav ref={list.ref} className="ch-list" aria-label="Chats">
        {list.grip}
        <div className="ch-top">
          <button type="button" className="ch-plus ch-tog" aria-label="Hide chat list" title="Hide the chat list" aria-expanded="true" onClick={toggleList}>«</button>
          <input type="search" className="ch-q" data-search aria-label="Search chats" placeholder="Search chats…  /" value={q} onChange={e => setQ(e.target.value)} />
          <button type="button" className="btn ch-new" onClick={() => newIn()} title="Start Claude Code in a folder of yours and chat with it here (N · Alt+N)">New session</button>
        </div>
        <div className="ch-projects">
          {folders && <div className="ch-fh">
            <span>Folders</span>
            <button type="button" className="ch-plus" aria-label="New folder" title="New folder: sort chats your way" onClick={() => setMaking({})}>+</button>
          </div>}
          {making && folders && <FolderForm onCancel={() => setMaking(null)} onDone={(name, color) => {
            const then = making.thenMove; setMaking(null); setErr(null);
            void folders.add(name, color).then(f => (then ? folders.move(then, f.id) : undefined)).then(reload, (e: Error) => setErr(`Could not save: ${e.message}`));
          }} />}
          {folders && !making && fold.folders.length === 0 && !q && <p className="ch-hint">Make folders to sort chats your way: drag a chat onto one, or use its ⋯ menu.</p>}
          {err && <p className="ch-err" role="alert">{err}</p>}
          {groups.length === 0 && <p className="ch-none">No chat matches “{q}”.</p>}
          {groups.map(g => {
            // one hidden chat is no "Show 1 more": it is simply shown
            const all = more.has(g.key) || g.needs || g.sessions.length <= FIRST + 1, shown = all ? g.sessions : g.sessions.slice(0, FIRST);
            const f = g.folder;
            return <section key={g.key} className={`ch-proj${f ? ' ch-fold' : ''}${g.needs ? ' ch-needs' : ''}${dropOn === g.key ? ' drop' : ''}`} data-color={f?.color ?? (g.cwd && !g.needs ? fold.projects?.[g.cwd] : undefined)} {...dropProps(g)}>
              {f && renaming === f.id
                ? <FolderForm initial={{ name: f.name, color: f.color }} onCancel={() => setRenaming(null)} onDone={name => { setRenaming(null); if (name !== f.name) act(folders!.update(f.id, { name })); }} />
                : <div className="ch-ph">
                  {f ? <span className="ch-fi" aria-hidden="true" /> : <span className="ch-dir" aria-hidden="true"><Icon name="folder" /></span>}
                  <span className="ch-pn" title={g.title}>{g.name}</span>
                  <span className="ch-pc">{g.sessions.length}</span>
                  {f
                    ? <span className="ch-mw"><button type="button" className="ch-plus ch-dots" aria-label={`Folder ${f.name}: actions`} aria-haspopup="menu" aria-expanded={menu?.kind === 'folder' && menu.id === f.id} onClick={() => setMenu(m => (m?.kind === 'folder' && m.id === f.id ? null : { kind: 'folder', id: f.id }))}>⋯</button>
                      {menu?.kind === 'folder' && menu.id === f.id && <Menu label={`Folder ${f.name}`} onClose={closeMenu}>
                        <button type="button" role="menuitem" onClick={() => { setMenu(null); setRenaming(f.id); }}>Rename</button>
                        <Swatches item value={f.color} onPick={c => { setMenu(null); setFold(x => ({ ...x, folders: x.folders.map(y => (y.id === f.id ? { ...y, color: c } : y)) })); act(folders!.update(f.id, { color: c })); }} />
                        <button type="button" role="menuitem" className="danger" title="The chats in it go back to their projects" onClick={() => { setMenu(null); act(folders!.remove(f.id)); }}><Icon name="trash" /><span><b>Delete folder</b><small>its chats go back to their projects</small></span></button>
                      </Menu>}</span>
                    : g.needs || !g.cwd ? null : (() => { const cwd = g.cwd, pc = fold.projects?.[cwd], on = menu?.kind === 'project' && menu.id === cwd;
                      // a project's color: yours to pick, kept on the server like your folders
                      const paint = (c: ChatFolderColor | null) => { setMenu(null); setFold(x => { const p = { ...x.projects }; if (c) p[cwd] = c; else delete p[cwd]; return { ...x, projects: p }; }); act(folders!.projectColor!(cwd, c)); };
                      return <>{folders?.projectColor && <span className="ch-mw"><button type="button" className="ch-plus ch-dots ch-pdots" aria-label={`Project ${g.name}: color`} title="Project color" aria-haspopup="menu" aria-expanded={on} onClick={() => setMenu(m => (m?.kind === 'project' && m.id === cwd ? null : { kind: 'project', id: cwd }))}>⋯</button>
                        {on && <Menu label={`Project ${g.name}`} onClose={closeMenu}>
                          <Swatches item value={pc} onPick={paint} />
                          {pc && <button type="button" role="menuitem" onClick={() => paint(null)}>No color</button>}
                        </Menu>}</span>}
                        <button type="button" className="ch-plus" aria-label={`New session in ${g.name}`} title={`New session in ${cwd}`} onClick={() => newIn(cwd)}>+</button></>; })()}
                </div>}
              <ul aria-label={g.name}>
                {f && g.sessions.length === 0 && <li className="ch-empty">Drag chats here</li>}
                {shown.map(s => {
                  const st = sessionState(s, now), cur = s.id === open?.id, inF = fold.items[s.id] && fold.folders.some(x => x.id === fold.items[s.id]) ? fold.items[s.id] : null;
                  const flag = st.key === 'approval' ? (s.job?.state === 'blocked' || s.permissionAsk?.tool === 'AskUserQuestion' ? 'Needs you' : 'Approval') : null;
                  const mOpen = menu?.kind === 'row' && menu.id === s.id;
                  if (renamingChat === s.id) return <li key={s.id} className="ch-li"><RenameForm session={s} onCancel={() => setRenamingChat(null)}
                    onSave={async n => { await rename(s.id, n); setNames(m => new Map(m).set(s.id, n)); setRenamingChat(null); }} /></li>;
                  return <li key={s.id} className={`ch-li${mOpen ? ' menu' : ''}${cur ? ' cur' : ''}`}>
                    <button type="button" className={`ch-row ${st.key}`} aria-current={cur ? 'true' : undefined} draggable={!!folders}
                      onDragStart={e => { e.dataTransfer?.setData(DRAG, s.id); if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'; }}
                      onContextMenu={folders || onArchive ? e => { e.preventDefault(); setSure(null); setMenu({ kind: 'row', id: s.id }); } : undefined}
                      onClick={() => pickChat({ sessionId: s.id, agentId: 'main', pane: 'chat' })} title={`${s.name} · ${st.label}${f || g.needs ? ` · ${folderName(s.cwd)}` : ''}`}>
                      <span className={`sd ${st.dot}`} aria-hidden="true" />
                      <span className="ch-n">{s.name}</span>
                      {flag ? <span className="ch-flag">{flag}</span> : <span className="ch-t">{st.key === 'working' ? 'now' : agoShort(Math.max(0, now - (s.lastEventAt ?? now)))}</span>}
                    </button>
                    {(folders || onArchive) && <button type="button" className="ch-mv" aria-label={`Actions for ${s.name}`} title={folders ? 'Move to a folder or archive' : 'Archive'} aria-haspopup="menu" aria-expanded={mOpen} onClick={() => { setSure(null); setMenu(m => (m?.kind === 'row' && m.id === s.id ? null : { kind: 'row', id: s.id })); }}>⋯</button>}
                    {mOpen && <Menu label={`Actions for ${s.name}`} onClose={closeMenu}>
                      {sure === s.id
                        ? <>
                          <p className="ch-sure">Archive “{s.name}”? It leaves the dashboard; its transcript stays in ~/.claude and its cost in Usage; Sessions → Archived brings it back.</p>
                          <button type="button" role="menuitem" className="danger" onClick={() => archive(s)}>Yes, archive</button>
                          <button type="button" role="menuitem" onClick={() => setSure(null)}>Cancel</button>
                        </>
                        : <>
                          <button type="button" role="menuitem" onClick={() => { setMenu(null); setRenamingChat(s.id); }}><Icon name="edit" /><span><b>Rename…</b><small>its name in Claude Code too</small></span></button>
                          <button type="button" role="menuitem" onClick={() => { setMenu(null); askFork(s); }}><Icon name="branch" /><span><b>Fork…</b><small>a new session from this conversation</small></span></button>
                          <button type="button" role="menuitem" onClick={() => { setMenu(null); askRemote(s.id); }}><Icon name="phone" /><span><b>Remote Control…</b><small>{s.remoteUrl ? 'connected · open it on your phone' : 'continue it on your phone'}</small></span></button>
                          {folders && fold.folders.filter(x => x.id !== inF).map(x => <button key={x.id} type="button" role="menuitem" data-color={x.color} onClick={() => move(s.id, x.id)}><span className="ch-fi" aria-hidden="true" />{x.name}</button>)}
                          {folders && <button type="button" role="menuitem" onClick={() => { setMenu(null); setMaking({ thenMove: s.id }); }}><Icon name="folder" />New folder…</button>}
                          {folders && inF && <button type="button" role="menuitem" onClick={() => move(s.id, null)}>Back to {folderName(s.cwd)}</button>}
                          {onArchive && (() => { const busy = st.key === 'working'; return <button type="button" role="menuitem" className="danger" disabled={busy} title={busy ? 'Claude is working in it: archive it when it is done' : 'Hide it from the dashboard; the transcript stays'} onClick={() => setSure(s.id)}><Icon name="trash" /><span><b>Archive chat</b><small>{busy ? 'when it is done' : 'hide it from the dashboard'}</small></span></button>; })()}
                        </>}
                    </Menu>}
                  </li>;
                })}
              </ul>
              {!g.needs && g.sessions.length > FIRST + 1 && <button type="button" className="ch-more" aria-expanded={all} onClick={() => setMore(m => { const n = new Set(m); if (all) n.delete(g.key); else n.add(g.key); return n; })}>
                {all ? 'Show fewer' : `Show ${g.sessions.length - FIRST} more`}</button>}
            </section>;
          })}
          {/* cloud sessions: last, under your projects (the chats waiting for you stay on top) */}
          {(() => { const hit = q.trim().toLowerCase(), cs = clouds.filter(c => !hit || c.title.toLowerCase().includes(hit) || c.cwd.toLowerCase().includes(hit));
            return cs.length > 0 && <section className="ch-proj ch-cloud">
              <div className="ch-ph"><span className="ch-dir" aria-hidden="true"><Icon name="cloud" /></span><span className="ch-pn" title="Sessions you started in Anthropic’s cloud (claude --cloud)">Cloud</span><span className="ch-pc">{cs.length}</span></div>
              <ul aria-label="Cloud">{cs.map(c => <li key={c.id} className={`ch-li${c.id === cloudOpen ? ' cur' : ''}`}>
                <button type="button" className="ch-row" aria-current={c.id === cloudOpen ? 'true' : undefined} title={`${c.title} · in the cloud · ${folderName(c.cwd)}`} onClick={() => setCloudOpen(c.id)}>
                  <span className="sd cloud" aria-hidden="true" /><span className="ch-n">{c.title}</span><span className="ch-t">{agoShort(Math.max(0, now - (c.lastMessageAt ?? c.createdAt)))}</span>
                </button></li>)}</ul>
            </section>; })()}
        </div>
      </nav>}
      <div className="ch-conv">
        {cloudShown && cloud ? <CloudSession key={cloudShown.id} session={cloudShown} send={(id, m) => cloud.send(id, m).then(r => { void reloadCloud(); return r; })}
          remove={id => cloud.remove(id).then(() => { setCloudOpen(null); return reloadCloud(); })} />
        : open && agent && <ErrorBoundary key={`eb-${open.id}/${agent.id}`} label="chat">
          <AgentDrawer key={`${open.id}/${agent.id}`} layout="page" side={sidePref} sideOver={!wide} session={open} agent={agent} liveEvents={events} loadEvents={loadEvents}
            onClose={() => {}} onOpenAgent={id => onFocus({ sessionId: open.id, agentId: id })} pane={focus?.sessionId === open.id ? focus.pane : undefined} draft={focus?.sessionId === open.id ? draft : undefined} onToggleSide={toggleSide} />
        </ErrorBoundary>}
      </div>
    </div>
  );
}
