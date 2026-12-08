import { useEffect, useMemo, useRef, useState } from 'react';
import type { LiveSession, SessionSummary } from '@av/shared';
import type { Tab } from './Header';
import { useEscape } from '../escStack';
import { agoShort, duration, shortPath } from '../format';
import { sessionState, STATE_ORDER } from '../sessionStatus';
import { attachCommand, resumeCommand } from '../resume';
import { copyText } from '../clipboard';
import { StatusDot } from './StatusDot';
import { SearchResults, Snippet, fetchSearch, hitLabel, type SearchFn, type SearchHit } from './SearchResults';
import '../styles/palette.css';

/** Fired on window with the session id (or a ReplayDetail) as `detail`: the History view opens that session's replay. */
export const REPLAY_EVENT = 'av:open-replay';

/** Where in a replay to land: the agent whose journal opens, and the event it scrolls to and highlights. */
export interface ReplayFocus { eventId?: string; agentId: string; ts: number; eventSessionId?: string }
export interface ReplayDetail { id: string; at?: ReplayFocus }
/** what a REPLAY_EVENT carries, read safely (a bare id, or { id, at }) */
export function readReplayDetail(d: unknown): ReplayDetail | null {
  if (typeof d === 'string') return { id: d };
  if (!d || typeof d !== 'object' || typeof (d as ReplayDetail).id !== 'string') return null;
  const at = (d as ReplayDetail).at;
  return at && typeof at.agentId === 'string' && typeof at.ts === 'number' ? { id: (d as ReplayDetail).id, at } : { id: (d as ReplayDetail).id };
}

export interface PaletteActions {
  /** open a live session's side panel ('main') or one of its agents; the caller reveals the card (revealFilter) */
  open: (sessionId: string, agentId: string) => void;
  /** open a History session's replay; `at`: open the journal at that event (a conversation search hit) */
  replay: (sessionId: string, at?: ReplayFocus) => void;
  tab: (t: Tab) => void;
  settings: (focus?: 'limits') => void;
  theme: () => void;
  help: () => void;
  /** + New: start a session in a folder of yours */
  newSession?: () => void;
}

interface Props {
  open: boolean; onClose: () => void;
  sessions: LiveSession[];
  /** History sessions: fetched on the first open, then reused for a minute */
  loadHistory: () => Promise<SessionSummary[]>;
  theme: 'light' | 'dim';
  on: PaletteActions;
  /** full-text search over the kept conversations (GET /api/search); injectable for tests */
  searchConversations?: SearchFn;
}

type GroupKey = 'recent' | 'sessions' | 'agents' | 'history' | 'tabs' | 'actions' | 'search';
const GROUP_LABEL: Record<GroupKey, string> = { recent: 'Recent', sessions: 'Live sessions', agents: 'Sub-agents', history: 'Past sessions', tabs: 'Go to', actions: 'Actions', search: 'Search conversations' };
const GROUP_ORDER: GroupKey[] = ['sessions', 'agents', 'history', 'tabs', 'actions'];
const CAP = 8;
const RECENT_KEY = 'av-palette-recent';
const HISTORY_TTL = 60_000;
/** conversation search: from this many characters, after this pause */
const SEARCH_MIN = 3;
const SEARCH_DEBOUNCE = 200;

interface Field { t: string; w: number; /** scattered-letter matches allowed (not for ids) */ fuzzy: boolean }
export interface PaletteItem {
  id: string; group: Exclude<GroupKey, 'recent'>; label: string; sub?: string; dot?: string; meta?: string;
  fields: Field[];
  /** ordering among equal scores (lower first) */ rank: number;
  /** what Enter does */ run: { kind: 'open'; sid: string; aid: string } | { kind: 'replay'; sid: string } | { kind: 'tab'; tab: Tab } | { kind: 'link'; hash: string } | { kind: 'settings'; focus?: 'limits' } | { kind: 'theme' } | { kind: 'help' } | { kind: 'new' } | { kind: 'copy' }
    | { kind: 'hit'; hit: SearchHit } | { kind: 'all'; q: string };
  /** a conversation search hit: its highlighted snippet (escaped HTML) */ snippet?: string;
  /** the terminal command that continues this session (sessions only) */ resume?: string;
}
export interface PaletteGroup { key: GroupKey; label: string; items: PaletteItem[] }

/** How well `q` matches `text` (both lower-case): exact > prefix > word start > substring > scattered letters; -1 = no match. */
export function fuzzyScore(q: string, text: string, fuzzy = true): number {
  if (!q) return 0;
  if (text === q) return 100;
  const len = Math.min(5, text.length / 40);
  const i = text.indexOf(q);
  if (i === 0) return 90 - len;
  if (i > 0) {
    let best = /[^a-z0-9]/.test(text[i - 1]) ? 75 : 60;
    if (best < 75) { // a later word-start occurrence is better than this mid-word one
      for (let j = text.indexOf(q, i + 1); j > 0; j = text.indexOf(q, j + 1)) if (/[^a-z0-9]/.test(text[j - 1])) { best = 75; break; }
    }
    return best - len;
  }
  if (!fuzzy) return -1;
  let first = -1, at = 0;
  for (const c of q) {
    if (c === ' ') continue;
    const k = text.indexOf(c, at);
    if (k < 0) return -1;
    if (first < 0) first = k;
    at = k + 1;
  }
  const spread = at - first;
  if (spread > q.length * 4 + 4) return -1; // letters strewn across a long text: noise
  return Math.max(1, 40 - (spread - q.length) * 2 - len);
}

function scoreItem(it: PaletteItem, tokens: string[], whole: string): number {
  let sum = 0;
  for (const tok of tokens) {
    let best = -1;
    for (const f of it.fields) { const s = fuzzyScore(tok, f.t, f.fuzzy); if (s >= 0 && s * f.w > best) best = s * f.w; }
    if (best < 0) return -1;
    sum += best;
  }
  const label = it.fields[0]?.t ?? '';
  return sum / tokens.length + (tokens.length > 1 && label.includes(whole) ? 10 : 0);
}

function resumeFor(cwd: string, id: string, resumeId: string | undefined, bg: boolean): string | undefined {
  // the same command as the panel's "Open in terminal": a background session is attached (resuming would fork it)
  try { return bg ? attachCommand(id) : resumeCommand(cwd, resumeId ?? id); } catch { return undefined; }
}

const lc = (s: string | undefined) => (s ?? '').toLowerCase();

export function buildIndex({ sessions, history, theme, now }: { sessions: LiveSession[]; history: SessionSummary[]; theme: 'light' | 'dim'; now: number }): PaletteItem[] {
  const items: PaletteItem[] = [];
  const liveIds = new Set<string>();
  for (const s of sessions) {
    liveIds.add(s.id);
    const st = sessionState(s, now);
    items.push({
      id: `s:${s.id}`, group: 'sessions', label: s.name || s.id.slice(0, 8), sub: [shortPath(s.cwd), s.branch].filter(Boolean).join(' · '),
      dot: st.dot, meta: `${st.label.split(' · ')[0]} · ${duration(Math.max(0, now - st.since)) /* how long, like the card */}`,
      fields: [{ t: lc(s.name), w: 1, fuzzy: true }, { t: lc(shortPath(s.cwd)), w: 0.85, fuzzy: true }, { t: lc(s.branch), w: 0.85, fuzzy: true }, { t: lc(s.id), w: 0.8, fuzzy: false }],
      rank: STATE_ORDER[st.key] * 1e13 - s.lastEventAt, run: { kind: 'open', sid: s.id, aid: 'main' },
      resume: s.hasConversation === false ? undefined : resumeFor(s.cwd, s.id, s.resumeId, s.kind === 'bg'),
    });
    for (const a of s.agents) {
      if (a.id === 'main') continue;
      items.push({
        id: `a:${s.id}/${a.id}`, group: 'agents', label: a.description || a.type, sub: `${a.type} · in ${s.name || s.id.slice(0, 8)}`,
        dot: a.status, meta: a.status === 'running' ? `Working · ${duration(Math.max(0, now - a.startedAt))}` : `${a.status} · ${agoShort(now - (a.endedAt ?? a.last?.ts ?? a.startedAt))}`,
        fields: [{ t: lc(a.description), w: 1, fuzzy: true }, { t: lc(a.type), w: 0.9, fuzzy: true }, { t: lc(s.name), w: 0.6, fuzzy: false }],
        rank: (a.status === 'running' ? 0 : 1) * 1e13 - a.startedAt, run: { kind: 'open', sid: s.id, aid: a.id },
      });
    }
  }
  for (const h of history) {
    if (liveIds.has(h.id)) continue;
    items.push({
      id: `h:${h.id}`, group: 'history', label: h.name || h.id.slice(0, 8), sub: [shortPath(h.cwd), h.branch].filter(Boolean).join(' · '),
      dot: 'ended', meta: agoShort(now - h.lastEventAt),
      fields: [{ t: lc(h.name), w: 0.95, fuzzy: true }, { t: lc(shortPath(h.cwd)), w: 0.8, fuzzy: true }, { t: lc(h.branch), w: 0.8, fuzzy: true }, { t: lc(h.id), w: 0.75, fuzzy: false }],
      rank: -h.lastEventAt, run: { kind: 'replay', sid: h.id }, resume: resumeFor(h.cwd, h.id, h.resumeId, false),
    });
  }
  const tab = (t: Tab, label: string, kw: string, rank: number): PaletteItem => ({ id: `t:${t}`, group: 'tabs', label, fields: [{ t: lc(label), w: 1, fuzzy: true }, { t: kw, w: 0.8, fuzzy: false }], rank, run: { kind: 'tab', tab: t } });
  items.push(tab('graph', 'Agents', 'tab view sessions agents graph live', 1), tab('chats', 'Chats', 'tab chat chats conversation reply message write', 1), tab('usage', 'Usage', 'tab cost tokens spend', 2), tab('analysis', 'Analysis', 'tab charts limit pace rhythm autonomy delegation', 3), tab('toolkit', 'Extensions', 'tab toolkit mcp skills plugins hooks models', 4), tab('history', 'Sessions', 'tab history past sessions replay', 5), tab('config', 'Claude Code settings', 'tab config settings permissions rules allow deny model effort claude code memory', 5), tab('scheduled', 'Scheduled tasks', 'tab scheduled cron loop timer next run', 6), tab('tips', 'Tips', 'tab tips advice habits library plugins skills compact sub-agents models', 7));
  // the parts of the Claude Code screen, each opened at once (#/claude-code/<section>[/<kind>])
  const cc = (part: string, label: string, kw: string, rank: number): PaletteItem => ({ id: `c:${part}`, group: 'tabs', label, sub: 'Claude Code', fields: [{ t: lc(label), w: 1, fuzzy: true }, { t: kw, w: 0.8, fuzzy: false }], rank, run: { kind: 'link', hash: `#/claude-code/${part}` } });
  items.push(
    cc('mcp', 'MCP servers', 'claude code mcp server add remove connect', 6), cc('plugins', 'Plugins', 'claude code plugin marketplace install', 6),
    cc('defs/skill', 'Skills', 'claude code skill create edit', 6), cc('defs/agent', 'Custom agents', 'claude code subagent agent definition create', 6),
    cc('defs/command', 'Slash commands', 'claude code command slash custom', 6), cc('defs/style', 'Output styles', 'claude code output style', 6),
    cc('memory', 'Memory (CLAUDE.md)', 'claude code memory claude.md rules instructions', 6),
    cc('hooks', 'Hooks & statusline', 'claude code hook hooks statusline status line pretooluse posttooluse', 6),
  );
  items.push({ id: 't:settings', group: 'tabs', label: 'Settings', fields: [{ t: 'settings', w: 1, fuzzy: true }, { t: 'preferences notifications name retention', w: 0.8, fuzzy: false }], rank: 6, run: { kind: 'settings' } });
  const next = theme === 'dim' ? 'light' : 'dim';
  items.push(
    { id: 'x:theme', group: 'actions', label: `Switch to ${next} theme`, fields: [{ t: `switch to ${next} theme`, w: 1, fuzzy: true }, { t: 'toggle theme dark light dim mode', w: 0.8, fuzzy: false }], rank: 1, run: { kind: 'theme' } },
    { id: 'x:limits', group: 'actions', label: 'Plan & limits', sub: 'Analysis', fields: [{ t: 'plan & limits', w: 1, fuzzy: true }, { t: 'analysis plan limits 5-hour weekly session week forecast', w: 0.8, fuzzy: false }], rank: 2, run: { kind: 'tab', tab: 'analysis' } }, // the bars and warnings live in Analysis
    { id: 'x:new', group: 'actions', label: 'New session', sub: 'start Claude Code in a folder of yours', fields: [{ t: 'new session', w: 1, fuzzy: true }, { t: 'start claude run task folder', w: 0.8, fuzzy: false }], rank: 4, run: { kind: 'new' } },
    { id: 'x:help', group: 'actions', label: 'Keyboard shortcuts', fields: [{ t: 'keyboard shortcuts', w: 1, fuzzy: true }, { t: 'help keys ?', w: 0.8, fuzzy: false }], rank: 3, run: { kind: 'help' } },
    { id: 'x:copy', group: 'actions', label: 'Copy resume command', fields: [{ t: 'copy resume command', w: 1, fuzzy: true }, { t: 'claude --resume terminal attach', w: 0.8, fuzzy: false }], rank: 4, run: { kind: 'copy' } },
  );
  return items;
}

/** Grouped results: with a query the best match comes first (groups ordered by their best score); without one, recent picks first. */
export function searchPalette(index: PaletteItem[], query: string, recent: string[]): PaletteGroup[] {
  const q = query.trim().toLowerCase();
  const by = new Map<GroupKey, { it: PaletteItem; s: number }[]>();
  const add = (k: GroupKey, it: PaletteItem, s: number) => { let l = by.get(k); if (!l) by.set(k, l = []); l.push({ it, s }); };
  if (!q) {
    const byId = new Map(index.map(i => [i.id, i]));
    const rec = recent.map(id => byId.get(id)).filter((x): x is PaletteItem => !!x).slice(0, CAP);
    const taken = new Set(rec.map(i => i.id));
    const out: PaletteGroup[] = rec.length ? [{ key: 'recent', label: GROUP_LABEL.recent, items: rec }] : [];
    for (const it of index) {
      if (taken.has(it.id) || it.group === 'history' || (it.group === 'agents' && it.dot !== 'running')) continue;
      add(it.group, it, 0);
    }
    for (const k of GROUP_ORDER) { const l = by.get(k); if (l) out.push({ key: k, label: GROUP_LABEL[k], items: l.sort((a, b) => a.it.rank - b.it.rank).slice(0, CAP).map(x => x.it) }); }
    return out;
  }
  const tokens = q.split(/\s+/).filter(Boolean);
  for (const it of index) { const s = scoreItem(it, tokens, q); if (s >= 0) add(it.group, it, s); }
  const groups: { g: PaletteGroup; top: number; order: number }[] = [];
  for (const k of GROUP_ORDER) {
    const l = by.get(k); if (!l) continue;
    l.sort((a, b) => b.s - a.s || a.it.rank - b.it.rank);
    groups.push({ g: { key: k, label: GROUP_LABEL[k], items: l.slice(0, CAP).map(x => x.it) }, top: l[0].s, order: GROUP_ORDER.indexOf(k) });
  }
  return groups.sort((a, b) => b.top - a.top || a.order - b.order).map(x => x.g);
}

function readRecent(): string[] {
  try { const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]'); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 8) : []; } catch { return []; }
}
function pushRecent(id: string) {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...readRecent().filter(x => x !== id)].slice(0, 8))); } catch { /* private mode: no recents */ }
}

/** Ctrl+K: jump to any session, agent, History replay, tab or action. */
/** a conversation search hit → the replay it opens */
export const focusOf = (h: SearchHit): ReplayFocus => ({ ...(h.eventId ? { eventId: h.eventId } : {}), agentId: h.agentId, ts: h.ts, eventSessionId: h.eventSessionId });

export function CommandPalette({ open, onClose, sessions, loadHistory, theme, on, searchConversations = fetchSearch }: Props) {
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const [status, setStatus] = useState<string | null>(null);
  const [recent, setRecent] = useState<string[]>([]);
  const [history, setHistory] = useState<SessionSummary[]>([]);
  const [histState, setHistState] = useState<'idle' | 'loading' | 'error'>('idle');
  const histAt = useRef(0);
  const onRef = useRef(on); onRef.current = on;
  const closeRef = useRef(onClose); closeRef.current = onClose;
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const lastTarget = useRef<PaletteItem | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** conversation search: the hits for `found.q`; 'error' when the server could not answer */
  const [found, setFound] = useState<{ q: string; hits: SearchHit[]; state: 'loading' | 'done' | 'error' }>({ q: '', hits: [], state: 'done' });
  /** "Show all results" dialog, open for this query */
  const [allFor, setAllFor] = useState<string | null>(null);
  const searchRef = useRef(searchConversations); searchRef.current = searchConversations;

  useEscape(onClose, open);
  // conversation search: debounced, the previous request aborted when the query changes
  const sq = open ? q.trim() : '';
  useEffect(() => {
    if (sq.length < SEARCH_MIN) { setFound({ q: '', hits: [], state: 'done' }); return; }
    setFound(f => ({ q: sq, hits: f.q && sq.startsWith(f.q) ? f.hits : [], state: 'loading' }));
    const ac = new AbortController();
    const t = setTimeout(() => {
      searchRef.current({ q: sq, limit: CAP, order: 'rank' }, ac.signal).then(
        p => { if (!ac.signal.aborted) setFound({ q: sq, hits: p.hits.slice(0, CAP), state: 'done' }); },
        () => { if (!ac.signal.aborted) setFound({ q: sq, hits: [], state: 'error' }); });
    }, SEARCH_DEBOUNCE);
    return () => { clearTimeout(t); ac.abort(); };
  }, [sq]);
  // a fresh start on every open; History is fetched lazily and kept for a minute
  useEffect(() => {
    if (!open) return;
    const back = document.activeElement as HTMLElement | null; // what had focus before (the input has no autoFocus, which would take it first)
    setQ(''); setActive(0); setStatus(null); setRecent(readRecent()); lastTarget.current = null;
    inputRef.current?.focus();
    if (Date.now() - histAt.current > HISTORY_TTL) {
      histAt.current = Date.now(); setHistState('loading');
      loadHistory().then(h => { setHistory(h); setHistState('idle'); }, () => { histAt.current = 0; setHistState('error'); });
    }
    return () => { clearTimeout(timer.current); if (back?.isConnected) back.focus?.(); };
  }, [open]);

  // the clock moves in minute steps, so the index is not rebuilt on every render
  const minute = Math.floor(Date.now() / 60_000);
  const index = useMemo(() => (open ? buildIndex({ sessions, history, theme, now: Date.now() }) : []), [open, sessions, history, theme, minute]);
  const local = useMemo(() => searchPalette(index, q, recent), [index, q, recent]);
  const groups = useMemo(() => {
    if (sq.length < SEARCH_MIN) return local;
    const items: PaletteItem[] = found.hits.map((h, i) => ({
      id: `q:${h.eventSessionId}:${h.eventId ?? h.agentId}:${h.ts}:${i}`, group: 'search', label: h.sessionName || h.sessionId.slice(0, 8), snippet: h.snippet,
      meta: `${hitLabel(h)} · ${agoShort(Date.now() - h.ts)}`, fields: [], rank: i, run: { kind: 'hit', hit: h },
    }));
    items.push({ id: `q:all`, group: 'search', label: `Show all results for “${sq}”`, sub: found.state === 'error' ? 'Conversation search is unavailable right now' : found.state === 'loading' ? 'Searching…' : found.hits.length ? undefined : 'No conversation matches yet',
      fields: [], rank: 1e9, run: { kind: 'all', q: sq } });
    return [...local, { key: 'search' as const, label: GROUP_LABEL.search, items }];
  }, [local, found, sq]);
  const flat = useMemo(() => groups.flatMap(g => g.items), [groups]);
  const cur = flat[Math.min(active, flat.length - 1)] as PaletteItem | undefined;
  if (cur?.resume) lastTarget.current = cur;
  const copyTarget = cur?.resume ? cur : lastTarget.current ?? flat.find(i => i.resume) ?? null;

  // keep the highlighted row in view (by hand: scrollIntoView could scroll the app under the header)
  useEffect(() => {
    const list = listRef.current, el = cur && document.getElementById(optId(cur.id));
    if (!list || !el) return;
    if (el.offsetTop < list.scrollTop) list.scrollTop = el.offsetTop - 28;
    else if (el.offsetTop + el.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = el.offsetTop + el.offsetHeight - list.clientHeight;
  }, [cur?.id]);

  const results = allFor !== null && (
    <SearchResults query={allFor} search={searchConversations} onClose={() => setAllFor(null)}
      onOpen={h => { setAllFor(null); onRef.current.replay(h.sessionId, focusOf(h)); }} />
  );
  if (!open) return results || null;

  const copy = (target: PaletteItem | null) => {
    if (!target?.resume) { setStatus('Highlight a session first, then copy its resume command'); return; }
    pushRecent(target.id);
    const cmd = target.resume;
    void copyText(cmd).then(ok => {
      setStatus(ok ? `Copied: ${cmd}` : 'Could not copy — the browser blocked the clipboard');
      if (ok) { clearTimeout(timer.current); timer.current = setTimeout(() => closeRef.current(), 900); }
    });
  };
  const run = (it: PaletteItem | undefined) => {
    if (!it) return;
    const r = it.run, a = onRef.current;
    if (r.kind === 'copy') { copy(copyTarget); return; }
    if (r.kind === 'hit') { onClose(); a.replay(r.hit.sessionId, focusOf(r.hit)); return; }
    if (r.kind === 'all') { setAllFor(r.q); onClose(); return; }
    pushRecent(it.id);
    onClose();
    if (r.kind === 'open') a.open(r.sid, r.aid);
    else if (r.kind === 'replay') a.replay(r.sid);
    else if (r.kind === 'tab') a.tab(r.tab);
    else if (r.kind === 'link') location.hash = r.hash; // the route opens the screen, the screen its part
    else if (r.kind === 'settings') a.settings(...(r.focus ? [r.focus] as const : []));
    else if (r.kind === 'theme') a.theme();
    else if (r.kind === 'help') a.help();
    else if (r.kind === 'new') a.newSession?.();
  };
  const onKey = (e: React.KeyboardEvent) => {
    const n = flat.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (n) setActive(i => (Math.min(i, n - 1) + (e.key === 'ArrowDown' ? 1 : -1) + n) % n);
    } else if (e.key === 'Home' && n) { e.preventDefault(); setActive(0); }
    else if (e.key === 'End' && n) { e.preventDefault(); setActive(n - 1); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      if (e.metaKey || e.ctrlKey) copy(cur?.resume ? cur : copyTarget);
      else run(cur);
    } else if (e.key === 'Tab') e.preventDefault(); // the field is the only stop: focus stays in the dialog
  };

  let at = -1;
  const loadingNote = q && histState === 'loading' ? 'Loading past sessions…' : q && histState === 'error' ? 'Past sessions are unavailable right now' : null;
  return (
    <>{results}<div className="cmdk-bg" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="cmdk" role="dialog" aria-modal="true" aria-label="Command palette">
        <div className="cmdk-in">
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M10.5 10.5 14 14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
          <input ref={inputRef} role="combobox" aria-expanded="true" aria-controls="cmdk-list" aria-autocomplete="list" aria-haspopup="listbox"
            aria-activedescendant={cur ? optId(cur.id) : undefined} aria-label="Search sessions, agents, tabs and actions"
            placeholder="Search sessions, agents, past sessions, tabs, actions…" value={q} spellCheck={false} autoComplete="off"
            onChange={e => { setQ(e.target.value); setActive(0); setStatus(null); }} onKeyDown={onKey} />
          <kbd className="kbd">Esc</kbd>
        </div>
        <div className="cmdk-list" id="cmdk-list" role="listbox" aria-label="Results" ref={listRef}>
          {!local.length && q.trim() && <div className="cmdk-empty">No {sq.length >= SEARCH_MIN ? 'session, tab or action' : 'match'} for “{q}”{histState === 'loading' ? ' yet — past sessions are still loading' : ''}</div>}
          {groups.map(g => (
            <div key={g.key} role="group" aria-labelledby={`cmdk-g-${g.key}`}>
              <div className="cmdk-gh" id={`cmdk-g-${g.key}`} role="presentation">{g.label}</div>
              {g.items.map(it => {
                const i = ++at, on = i === Math.min(active, flat.length - 1);
                const sub = it.run.kind === 'copy' ? (copyTarget ? `for ${copyTarget.label}` : 'highlight a session first') : it.sub;
                return (
                  <div key={it.id} id={optId(it.id)} role="option" aria-selected={on} className={`cmdk-o ${on ? 'on' : ''} ${it.run.kind === 'all' ? 'cmdk-all' : ''}`}
                    onMouseMove={() => { if (!on) setActive(i); }} onMouseDown={e => e.preventDefault()} onClick={() => run(it)}>
                    {it.dot ? <StatusDot status={it.dot} /> : <span className="cmdk-ic" aria-hidden="true">{it.group === 'tabs' ? '→' : it.run.kind === 'hit' ? '¶' : '›'}</span>}
                    <span className="cmdk-m"><span className="cmdk-l">{it.label}</span>{it.snippet !== undefined ? <Snippet className="cmdk-snip" html={it.snippet} /> : sub && <span className="cmdk-s">{sub}</span>}</span>
                    {it.meta && <span className="cmdk-t mono">{it.meta}</span>}
                  </div>
                );
              })}
            </div>
          ))}

        </div>
        <div className="cmdk-f" aria-live="polite">
          {status ?? loadingNote ?? <><span><kbd className="kbd">↑</kbd><kbd className="kbd">↓</kbd> move</span><span><kbd className="kbd">Enter</kbd> open</span><span><kbd className="kbd">Ctrl</kbd><kbd className="kbd">Enter</kbd> copy resume command</span><span><kbd className="kbd">Esc</kbd> close</span></>}
        </div>
      </div>
    </div></>
  );
}

const optId = (id: string) => `cmdk-o-${id.replace(/[^A-Za-z0-9_-]/g, '_')}`;
