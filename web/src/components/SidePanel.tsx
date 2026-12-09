import { WorkflowRuns } from './WorkflowRuns';
import { askRemote } from '../newSessionEvent';
import { currentPhase, RUN_STATUS, runTip } from '../workflows';
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useEscape } from '../escStack';
import { api } from '../api';
import type { AvEvent, FileChangesResponse, PrRef, GitChangesResponse, LiveAgent, LiveSession } from '@av/shared';
import { GitChanges } from './GitChanges';
import { copyText } from '../clipboard';
import { Icon } from './icons';
import { Md } from './Markdown';
import { CopyButton } from './CopyButton';
import { attachCommand, resumeCommand } from '../resume';
import { agoShort, ktok } from '../format';
import '../styles/sidepanel.css';

/** The column beside the chat on the Chats screen, like Claude Desktop's: a menu of what this conversation made
 *  (changes, tasks, plan, links) and how to open it in a terminal. Only what the dashboard already reads from the
 *  transcript, plus Changes → Uncommitted (git through the chat helper, never stored); no file contents. */
export type SideView = 'details' | 'activity' | 'changes' | 'workflow' | 'tasks' | 'plan' | 'prs' | 'links' | 'terminal';
const VIEW_KEY = 'av.chats.sideView';
const W_KEY = 'av.chats.sideW';
/** the panel's width: at least 320 px, at most 70% of the window, and the chat beside it keeps at least 420 px (`room` = the page's width) */
const clampSideW = (w: number, room = 0) => Math.round(Math.max(320, Math.min(w, window.innerWidth * 0.7, room > 0 ? room - 420 : Infinity)));
const VIEWS: SideView[] = ['details', 'activity', 'changes', 'workflow', 'tasks', 'plan', 'prs', 'links', 'terminal'];

export type TaskStatus = 'pending' | 'in_progress' | 'completed';
export interface TaskItem { text: string; status: TaskStatus }

const MARK: Record<string, TaskStatus> = { '[x]': 'completed', '[>]': 'in_progress', '[ ]': 'pending' };
const asStatus = (s: string | undefined): TaskStatus | 'deleted' => (s === 'completed' || s === 'in_progress' || s === 'deleted' ? s : 'pending');

/** Event order within one moment: the line, then the part of the message (`uuid:2` before `uuid:10`). */
const part = (e: AvEvent) => Number(/:(\d+)$/.exec(e.id)?.[1] ?? 0);
const oldestFirst = (a: AvEvent, b: AvEvent) => a.ts - b.ts || (a.id.replace(/:\d+$/, '') === b.id.replace(/:\d+$/, '') ? part(a) - part(b) : 0);

/** The task list as it stands: the latest TodoWrite list (an emptied one too), else the TaskCreate tasks with their
 *  latest TaskUpdate status. Claude Code numbers tasks per session in creation order; a failed TaskCreate takes no
 *  number. `events` are newest first. */
export function tasksOf(events: AvEvent[]): { items: TaskItem[]; ts?: number } {
  const todo = events.find(e => e.tool === 'TodoWrite' && e.snippet !== undefined);
  if (todo) return {
    ts: todo.ts,
    items: todo.snippet!.split('\n').map(l => ({ text: l.slice(4), status: MARK[l.slice(0, 3)] ?? 'pending' })).filter(t => t.text),
  };
  const failed = new Set(events.filter(e => e.kind === 'tool_result' && e.ok === false && e.callId).map(e => e.callId!));
  const old = events.filter(e => e.tool === 'TaskCreate' || e.tool === 'TaskUpdate').sort(oldestFirst);
  const made = old.filter(e => e.tool === 'TaskCreate' && e.target && !(e.callId && failed.has(e.callId)));
  if (!made.length) return { items: [] };
  const status = new Map<string, TaskStatus | 'deleted'>();
  for (const e of old) if (e.tool === 'TaskUpdate' && e.target && e.snippet) status.set(`${e.sessionId}:${e.target}`, asStatus(e.snippet));
  const items: TaskItem[] = [], n = new Map<string, number>();
  for (const e of made) {
    const id = (n.get(e.sessionId) ?? 0) + 1; n.set(e.sessionId, id);
    const st = status.get(`${e.sessionId}:${id}`) ?? 'pending';
    if (st !== 'deleted') items.push({ text: e.target!, status: st });
  }
  return { items, ts: old[old.length - 1]!.ts };
}

/** Plans Claude proposed (ExitPlanMode), newest first. */
export function plansOf(events: AvEvent[]): { id: string; ts: number; text: string }[] {
  return events.filter(e => e.tool === 'ExitPlanMode' && e.snippet).map(e => ({ id: e.id, ts: e.ts, text: e.snippet! }));
}

export interface LinkItem { url: string; label: string; pr?: boolean; ts: number; /** what was last done to a pull request in this conversation */ state?: NonNullable<PrRef['action']> }
const URL_RE = /\bhttps?:\/\/[^\s<>[\]{}"'`|\\^]+/g;
/** A link's end as people write it: sentence punctuation and an unpaired ")" (prose, a markdown link) are not part of it;
 *  a trailing "_" or "~" is, unless the link was wrapped in it (_https://…_). */
function trimUrl(raw: string, before: string): string {
  let u = raw;
  for (;;) {
    const was = u;
    u = u.replace(/[.,;:!?*]+$/, '');
    if (u.endsWith(')') && (u.match(/\(/g)?.length ?? 0) < (u.match(/\)/g)?.length ?? 0)) u = u.slice(0, -1);
    if ((before === '_' || before === '~') && u.endsWith(before)) u = u.slice(0, -1);
    if (u === was) return u;
  }
}
const GH_PR = /^https?:\/\/(?:www\.)?github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/;
/** GitLab projects sit in nested groups: the label keeps the last two parts */
const GL_MR = /^https?:\/\/gitlab\.[^/]+\/(?:[^/]+\/)*?([^/]+\/[^/]+)\/-\/merge_requests\/(\d+)/;
/** the number first: rows of one repository differ there */
const prLabel = (url: string) => { const g = GH_PR.exec(url); if (g) return `#${g[2]} · ${g[1]}`; const m = GL_MR.exec(url); return m ? `!${m[2]} · ${m[1]}` : null; };
/** one pull request, whatever page of it was linked (its files, a comment): cut after its number */
function prCanon(url: string): string {
  const m = /^(https?:\/\/(?:www\.)?github\.com\/[^/]+\/[^/]+\/pull\/\d+|https?:\/\/gitlab\.[^/]+\/(?:[^/]+\/)+-\/merge_requests\/\d+)(?=$|[/?#])/.exec(url);
  return m ? m[1] : url;
}

/** Links in the conversation (answers, your prompts, what commands printed, pages fetched): pull requests first, then newest first, each once. */
export function linksOf(events: AvEvent[]): LinkItem[] {
  const seen = new Map<string, LinkItem>();
  for (const e of events) {
    const texts = e.kind === 'narration' || e.kind === 'command_output' ? [e.snippet] : e.kind === 'prompt' ? [e.snippet ?? e.target] : e.tool === 'WebFetch' ? [e.target] : [];
    for (const t of texts) for (const hit of (t ?? '').matchAll(URL_RE)) {
      // a secret in it was masked when stored (a webhook's sig=[REDACTED]): it would not open, so it is not offered
      const rest = (t ?? '').slice(hit.index! + hit[0].length, hit.index! + hit[0].length + 12);
      if (/^(?:\[|%5B)REDACTED/i.test(rest) || /REDACTED/i.test(hit[0])) continue;
      const url = prCanon(trimUrl(hit[0], (t ?? '')[hit.index! - 1] ?? ''));
      if (seen.has(url) || seen.size >= 100) continue;
      const pr = prLabel(url);
      let label = url;
      // the page route (#/chats) and the query tell apart links to one host
      try { const u = new URL(url); label = u.host + (u.pathname === '/' && !u.search && !u.hash ? '' : u.pathname) + u.search + u.hash; } catch { continue; }
      seen.set(url, { url, ts: e.ts, label: pr ?? label, ...(pr ? { pr: true } : {}) });
    }
  }
  // pull requests a command made or printed, and what was last done to them (Claude Code names a merged or closed one
  // by its number only)
  const acts: { url?: string; number?: number; action: NonNullable<PrRef['action']>; ts: number }[] = [];
  for (const e of events) for (const p of e.kind === 'tool_result' ? e.prs ?? [] : []) {
    const url = p.url ? prCanon(p.url) : undefined;
    if (url && !seen.has(url) && seen.size < 100) { const label = prLabel(url); if (label) seen.set(url, { url, ts: e.ts, label, pr: true }); }
    if (p.action) acts.push({ url, number: p.number, action: p.action, ts: e.ts });
  }
  const all = [...seen.values()].sort((a, b) => b.ts - a.ts);
  const numOf = (u: string) => Number(/\/(?:pull|merge_requests)\/(\d+)/.exec(u)?.[1]);
  for (const l of all) if (l.pr) {
    const n = numOf(l.url);
    // a number alone names this PR only when no other listed PR has that number (a GitHub #51 and a GitLab !51)
    const sole = all.filter(o => o.pr && numOf(o.url) === n).length === 1;
    const last = acts.filter(a => (a.url ? a.url === l.url : sole && a.number === n)).sort((a, b) => b.ts - a.ts)[0];
    if (last) l.state = last.action;
  }
  return [...all.filter(l => l.pr), ...all.filter(l => !l.pr)];
}

/** what was last done to a pull request, as its row says it (an edit or a comment says nothing new) */
const PR_STATE: Partial<Record<NonNullable<PrRef['action']>, string>> = { created: 'opened here', merged: 'merged', closed: 'closed', reopened: 'reopened' };

const TERM_NOTE = 'Paste it into a terminal: the same conversation opens there, with its whole history.';
function termOf(session: LiveSession): { cmd: string; note: string } | null {
  if (session.hasConversation === false) return null;
  const bg = session.kind === 'bg' && !!session.pid;
  try {
    return bg ? { cmd: attachCommand(session.id), note: 'Running in the background: this opens it, like Enter in claude agents.' }
      : { cmd: resumeCommand(session.cwd, session.resumeId ?? session.id), note: TERM_NOTE };
  } catch { return null; }
}

/** A section with nothing in it yet: what it is for, said once, in the middle of the panel. */
function Empty({ icon, title, text, loading }: { icon: string; title: string; text?: string; loading?: boolean }) {
  if (loading) return <div className="sp-blank" role="status"><span className="sp-blank-i"><Icon name={icon} /></span><p>Loading…</p></div>;
  return <div className="sp-blank"><span className="sp-blank-i"><Icon name={icon} /></span><b>{title}</b>{text && <p>{text}</p>}</div>;
}

/** The Terminal card's own copy button: the command in one click, without opening the section. */
function QuickCopy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return <button type="button" className={`sp-qc${done ? ' ok' : ''}`} aria-label={done ? 'Copied' : 'Copy the terminal command'} title={done ? 'Copied' : `Copy: ${text}`}
    onClick={() => void copyText(text).then(ok => { if (ok) { setDone(true); setTimeout(() => setDone(false), 1600); } })}>{done ? '✓' : <Icon name="copy" />}</button>;
}

const STATUS_WORD: Record<TaskStatus, string> = { completed: 'Done', in_progress: 'In progress', pending: 'To do' };

interface Props {
  session: LiveSession;
  agent: LiveAgent;
  /** this conversation's events, newest first */
  events: AvEvent[];
  details: ReactNode;
  /** the journal of every step (on Chats it lives here, not in a tab) */
  activity?: ReactNode;
  changes: ReactNode;
  /** you just opened it: it animates in (not on a reload or a chat switch) */
  opening?: boolean;
  /** it covers the chat (narrow window): focus moves into it */
  focusOnOpen?: boolean;
  onClose?: () => void;
  /** closing: it plays its slide-out before the drawer drops it */
  leaving?: boolean;
  /** a column beside the chat: its left edge can be dragged (not while it slides over the chat) */
  resizable?: boolean;
  now?: number;
  get?: <T>(url: string) => Promise<T>;
  /** what git shows as uncommitted (POST through the chat helper) */
  git?: (sessionId: string) => Promise<GitChangesResponse>;
  /** Changes → Ask Claude to commit / open a PR: a draft for the chat box (only when the session can chat) */
  onDraft?: (text: string) => void;
  /** a Workflow agent's row opens that agent */
  onOpenAgent?: (agentId: string) => void;
}

export function SidePanel({ session, agent, events: live, details, activity, changes, onClose, opening = false, focusOnOpen = false, leaving = false, resizable = false, now = Date.now(), get = api.get, git = api.gitChanges, onDraft, onOpenAgent }: Props) {
  // its width: the default (CSS) until you drag its left edge; remembered per browser
  const [width, setWidthState] = useState<number | null>(() => { try { const v = Number(localStorage.getItem(W_KEY)); return v > 0 ? v : null; } catch { return null; } });
  const asideRef = useRef<HTMLElement>(null);
  const drag = useRef<{ x: number; w: number } | null>(null);
  const setWidth = (w: number | null) => { setWidthState(w); try { if (w) localStorage.setItem(W_KEY, String(w)); else localStorage.removeItem(W_KEY); } catch { /* private mode */ } };
  const room = () => asideRef.current?.parentElement?.offsetWidth ?? 0;
  const endDrag = () => { drag.current = null; document.body.classList.remove('dragging-x'); };
  // a zoomed page: pointer moves are in screen px, widths in layout px
  const zoom = () => { const a = asideRef.current; const r = a?.getBoundingClientRect().width ?? 0; return a && a.offsetWidth > 0 && r > 0 ? r / a.offsetWidth : 1; };
  // a smaller window shrinks the remembered width at once (it is clamped on every render)
  const [, reflow] = useState(0);
  useEffect(() => {
    if (!resizable) return;
    const on = () => reflow(n => n + 1);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, [resizable]);
  // it slides open once: after the animation the class goes, so a drag (which pauses animations) never replays it
  const [grown, setGrown] = useState(false);
  useEffect(() => { if (opening) setGrown(false); }, [opening]);
  useEffect(() => {
    const a = asideRef.current; if (!a) return;
    const done = (e: Event) => { if (e.target === a && (e as AnimationEvent).animationName === 'sp-grow') setGrown(true); };
    a.addEventListener('animationend', done);
    return () => a.removeEventListener('animationend', done);
  }, []);
  useEffect(() => { window.addEventListener('blur', endDrag); return () => { window.removeEventListener('blur', endDrag); endDrag(); }; }, []);
  // the journal holds only the newest 500 events: the task list, plans and links come from the whole conversation
  const [older, setOlder] = useState<AvEvent[]>([]);
  // until the whole conversation's data is in, an empty section says "Loading", not "nothing yet"
  const [loaded, setLoaded] = useState(false);
  // the edited files as the Changes section lists them (the journal's newest 500 events may miss older edits)
  const [edited, setEdited] = useState<string[] | null>(null);
  // how many files git shows as uncommitted in the folder (the main conversation only: sub-agents share it); null = unknown
  const [gitN, setGitN] = useState<number | null>(null);
  const [changesTab, setChangesTab] = useState<'git' | 'claude' | null>(null);
  const evSession = agent.sessionId ?? session.id;
  // a conversation continued under a new id (moved to the background) keeps its plan and links under the old one
  const before = agent.id === 'main' && !agent.sessionId ? session.continuesFrom : undefined;
  useEffect(() => {
    let on = true;
    setOlder([]); setLoaded(false); setEdited(null); setGitN(null); setChangesTab(null);
    const q = agent.id !== 'main' ? `?agent=${encodeURIComponent(agent.id)}` : '';
    const ask = (sid: string) => get<AvEvent[]>(`/api/sessions/${encodeURIComponent(sid)}/side${q}`).then(e => (Array.isArray(e) ? e : []), () => []);
    void Promise.all([evSession, ...(before ? [before] : [])].map(ask)).then(lists => { if (on) { setOlder(lists.flat()); setLoaded(true); } });
    void get<FileChangesResponse>(`/api/sessions/${encodeURIComponent(evSession)}/files${q}`)
      .then(r => { if (on && Array.isArray(r?.files)) setEdited([...r.files].sort((a, b) => b.lastTs - a.lastTs).map(f => f.path)); }).catch(() => {});
    if (agent.id === 'main') void Promise.resolve().then(() => git(evSession))
      .then(r => { if (on && Array.isArray(r?.files)) setGitN(r.files.length); }).catch(() => {});
    return () => { on = false; };
  }, [evSession, before, agent.id, get, git]);
  const events = useMemo(() => {
    if (!older.length) return live;
    const seen = new Set(live.map(e => e.id));
    return [...live, ...older.filter(e => !seen.has(e.id))].sort((a, b) => b.ts - a.ts);
  }, [live, older]);
  const [view, setView0] = useState<SideView | null>(() => { try { const v = localStorage.getItem(VIEW_KEY) as SideView | null; return v && VIEWS.includes(v) ? v : null; } catch { return null; } });
  // a section slides in from the right, the menu comes back from the left
  const [dir, setDir] = useState<'in' | 'back' | null>(null);
  // focus follows the reader: a section opens on its heading, going back lands on the card it came from
  const head = useRef<HTMLHeadingElement>(null);
  const rowRefs = useRef<Partial<Record<SideView, HTMLButtonElement | null>>>({});
  const last = useRef<SideView | null>(null);
  useEffect(() => {
    if (!dir) return; // not on mount: opening the panel does not steal focus from the chat box
    if (view) head.current?.focus();
    else if (last.current) rowRefs.current[last.current]?.focus();
    last.current = view;
  }, [view, dir]);
  const titleId = useId();
  useEffect(() => { if (focusOnOpen) head.current?.focus(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Esc steps back like the arrow, then closes the panel (dialogs above it close first: the Esc stack)
  useEscape(() => { if (view) setView(null); else onClose?.(); }, !leaving);
  const setView = (v: SideView | null) => { setDir(v ? 'in' : 'back'); setView0(v); try { if (v) localStorage.setItem(VIEW_KEY, v); else localStorage.removeItem(VIEW_KEY); } catch { /* private mode */ } };
  // these scan every event: once per change of the events, not on every tick of the clock
  const tasks = useMemo(() => tasksOf(events), [events]), plans = useMemo(() => plansOf(events), [events]), links = useMemo(() => linksOf(events), [events]);
  // pull requests (and merge requests) have their own section; Links keeps the rest
  const prs = useMemo(() => links.filter(l => l.pr), [links]), pages = useMemo(() => links.filter(l => !l.pr), [links]);
  const term = agent.id === 'main' ? termOf(session) : null;
  // newest first: the files most recently edited lead
  const fromEvents = useMemo(() => [...new Set(events.filter(e => (e.tool === 'Edit' || e.tool === 'Write' || e.tool === 'MultiEdit' || e.tool === 'NotebookEdit') && e.target).map(e => e.target!))], [events]);
  const files = edited ?? fromEvents;
  const done = tasks.items.filter(t => t.status === 'completed').length;
  const doing = tasks.items.find(t => t.status === 'in_progress');
  const base = (p: string) => p.split('/').filter(Boolean).pop() ?? p;
  const planTitle = plans[0] ? (plans[0].text.split('\n').map(l => l.replace(/^#+\s*/, '').trim()).find(Boolean) ?? 'Plan') : '';
  // the same count as Details (the whole session), not the journal's newest events
  const calls = agent.toolCalls ?? 0;
  const subs = agent.id === 'main' ? (session.agents ?? []).filter(a => a.id !== 'main').length : 0;
  // what each section holds, said in its row: a preview, not only a count
  const rows: { v: SideView; icon: string; label: string; hint: ReactNode; title?: string; n?: number; empty?: string }[] = [
    { v: 'details', icon: 'info', label: 'Details', hint: `${ktok((agent.id === 'main' ? session.tokens : agent.tokens) ?? 0)} tokens · ${agent.toolCalls ?? 0} tool calls${subs ? ` · ${subs} sub-agent${subs === 1 ? '' : 's'}` : ''}` },
    ...(activity ? [calls || live.length
      ? { v: 'activity' as const, icon: 'history', label: 'Activity', hint: calls ? `${calls} tool call${calls === 1 ? '' : 's'}, newest first` : 'Every step, newest first' }
      : { v: 'activity' as const, icon: 'history', label: 'Activity', hint: '', empty: 'Every step Claude takes (commands, edits, searches) shows here.' }] : []),
    files.length || gitN
      ? { v: 'changes', icon: 'edit', label: 'Changes', ...(files.length ? { n: files.length } : {}), title: files.join('\n'), hint: <>{gitN ? `${gitN} uncommitted${files.length ? ' · ' : ''}` : ''}<span className="mono">{files.slice(0, 3).map(base).join(' · ')}{files.length > 3 ? ` +${files.length - 3}` : ''}</span></> }
      : { v: 'changes', icon: 'edit', label: 'Changes', hint: '', empty: 'Files Claude edits, and what git shows as uncommitted, show here with their diffs.' },
    // Workflow runs (Claude Code's multi-agent tool): only for a conversation that started one
    ...(agent.id === 'main' && session.workflows?.length ? [(() => { const r = session.workflows![0], ph = currentPhase(r);
      return { v: 'workflow' as const, icon: 'graph', label: 'Workflow', ...(session.workflows!.length > 1 ? { n: session.workflows!.length } : {}), title: runTip(r),
        hint: <><span className="sp-mini" aria-hidden="true"><i style={{ width: `${r.agents ? (r.agentsDone / r.agents) * 100 : 0}%` }} /></span>{r.name} · {r.status === 'running' ? `${ph ? `phase ${ph.index + 1}/${r.phases.length} · ` : ''}${r.agentsDone}/${r.agents} agents` : RUN_STATUS[r.status].toLowerCase()}</> }; })()] : []),
    tasks.items.length
      ? { v: 'tasks', icon: 'tasks', label: 'Tasks', hint: <><span className="sp-mini" aria-hidden="true"><i style={{ width: `${(done / tasks.items.length) * 100}%` }} /></span>{done}/{tasks.items.length} done{doing ? ` · ${doing.text}` : ''}</> }
      : { v: 'tasks', icon: 'tasks', label: 'Tasks', hint: '', empty: 'When Claude works from a to-do list, its steps and progress show here.' },
    plans.length
      ? { v: 'plan', icon: 'plan', label: 'Plan', title: planTitle, hint: `${planTitle} · ${agoShort(Math.max(0, now - plans[0]!.ts))}` }
      : { v: 'plan', icon: 'plan', label: 'Plan', hint: '', empty: 'A plan Claude writes in plan mode shows here.' },
    prs.length
      ? { v: 'prs', icon: 'branch', label: 'Pull requests', n: prs.length, title: prs.map(l => l.url).join('\n'), hint: `${prs[0]!.label}${prs.length > 1 ? ` +${prs.length - 1}` : ''}` }
      : { v: 'prs', icon: 'branch', label: 'Pull requests', hint: '', empty: 'Pull requests and merge requests from the conversation show here.' },
    pages.length
      ? { v: 'links', icon: 'link', label: 'Links', n: pages.length, title: pages[0]!.url, hint: pages[0]!.label }
      : { v: 'links', icon: 'link', label: 'Links', hint: '', empty: 'Links in the conversation (pages, docs, local servers) show here.' },
    ...(term ? [{ v: 'terminal' as const, icon: 'term', label: 'Terminal', title: term.cmd, hint: <span className="mono">{term.cmd.replace(/^cd '[^']*' && /, '')}</span> }] : []),
  ];
  const full = rows.filter(r => !r.empty), empty = rows.filter(r => r.empty);
  const cur = view && rows.find(r => r.v === view);
  return (
    <aside ref={asideRef} id="av-side-panel" className={`dscroll dside sp${opening && !grown ? ' opening' : ''}${leaving ? ' leaving' : ''}`} aria-label="Side panel"
      style={resizable && width ? { '--spw': `${clampSideW(width, room())}px` } as CSSProperties : undefined}>
      {resizable && <div className="sp-grip" role="separator" aria-orientation="vertical" aria-label="Resize the side panel" tabIndex={0} aria-valuemin={320} aria-valuemax={clampSideW(Infinity, room())} aria-valuenow={clampSideW(width ?? asideRef.current?.offsetWidth ?? 400, room())} aria-valuetext={`${clampSideW(width ?? asideRef.current?.offsetWidth ?? 400, room())} px wide`}
        title="Drag to resize · double-click to reset"
        onPointerDown={e => { if (e.button !== 0) return; e.currentTarget.setPointerCapture?.(e.pointerId); drag.current = { x: e.clientX, w: width ?? asideRef.current?.offsetWidth ?? 400 }; document.body.classList.add('dragging-x'); }}
        onPointerMove={e => { if (drag.current) setWidthState(clampSideW(drag.current.w + (drag.current.x - e.clientX) / zoom(), room())); }}
        onPointerUp={e => { if (!drag.current) return; const w = clampSideW(drag.current.w + (drag.current.x - e.clientX) / zoom(), room()); endDrag(); setWidth(w); }}
        onPointerCancel={endDrag} onLostPointerCapture={endDrag}
        onKeyDown={e => { if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return; e.preventDefault(); const cur = width ?? asideRef.current?.offsetWidth ?? 400; setWidth(clampSideW(cur + (e.key === 'ArrowLeft' ? 24 : -24), room())); }}
        onDoubleClick={() => setWidth(null)} />}
      <div className="sp-h">
        {cur ? <button type="button" className="sp-back" aria-label="All sections" title="All sections (Esc)" onClick={() => setView(null)}><span className="sp-chev" aria-hidden="true" /></button> : null}
        <h2 ref={head} id={titleId} tabIndex={-1} className="sp-title">{cur ? cur.label : 'This conversation'}</h2>
        {onClose && <button type="button" className="sp-x" aria-label="Close the side panel" title="Close the side panel" onClick={onClose}><Icon name="close" /></button>}
      </div>
      {!cur ? <nav key="menu" className={`sp-menu${dir === 'back' ? ' sp-slide-back' : ''}`} aria-label="Sections">
        {full.map(r => <div key={r.v} className="sp-rw"><button ref={el => { rowRefs.current[r.v] = el; }} type="button" className="sp-row" title={r.title} onClick={() => setView(r.v)}
          aria-label={r.n !== undefined ? `${r.label}, ${r.n}` : r.label} aria-describedby={`${titleId}-${r.v}`}>
          <span className="sp-ic"><Icon name={r.icon} /></span>
          <span className="sp-rl"><span className="sp-rt">{r.label}{r.n !== undefined && <span className="sp-count" aria-hidden="true">{r.n}</span>}</span><small id={`${titleId}-${r.v}`}>{r.hint}</small></span>
          <span className="sp-chev fwd" aria-hidden="true" />
        </button>{r.v === 'terminal' && term && <QuickCopy text={term.cmd} />}</div>)}
        {agent.id === 'main' && <div className="sp-rw"><button type="button" className="sp-row sp-act" aria-haspopup="dialog" onClick={() => askRemote(session.id)} aria-describedby={`${titleId}-rc`}>
          <span className="sp-ic"><Icon name="phone" /></span>
          <span className="sp-rl"><span className="sp-rt">Remote Control{session.remoteUrl && <span className="sp-rc-on" aria-label="connected"> ●</span>}</span><small id={`${titleId}-rc`}>{session.remoteUrl ? 'Connected · open it on your phone' : 'Continue it on your phone or at claude.ai/code'}</small></span>
        </button></div>}
        {empty.length > 0 && <div className="sp-empty">
          <small>Nothing yet</small>
          <div className="sp-echips">{empty.map(r => <button key={r.v} ref={el => { rowRefs.current[r.v] = el; }} type="button" className="sp-echip" title={r.empty} onClick={() => setView(r.v)}><Icon name={r.icon} />{r.label}</button>)}</div>
        </div>}
      </nav>
        : <div key={cur.v} className={`sp-body spv-${cur.v}${dir === 'in' ? ' sp-slide-in' : ''}`}>
          {cur.v === 'details' && details}
          {cur.v === 'activity' && (calls || live.length ? activity : <Empty icon="history" title="No steps yet" text={cur.empty} />)}
          {cur.v === 'changes' && (() => {
            const byClaude = files.length && changes ? changes : <Empty icon="edit" title="No edits yet" text="Files Claude edits show here, with their diffs." loading={!loaded} />;
            if (agent.id !== 'main') return byClaude;
            // git first when it has something (or Claude edited nothing); the reader's pick wins
            const tab = changesTab ?? (gitN || !files.length ? 'git' : 'claude');
            return <>
              <div className="sp-seg" role="tablist" aria-label="Changes" onKeyDown={e => {
                if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
                e.preventDefault();
                const next = e.key === 'Home' ? 'git' : e.key === 'End' ? 'claude' : tab === 'git' ? 'claude' : 'git';
                setChangesTab(next);
                e.currentTarget.querySelector<HTMLElement>(`#sp-ch-${next}`)?.focus();
              }}>
                <button type="button" role="tab" id="sp-ch-git" aria-controls="sp-ch-panel" tabIndex={tab === 'git' ? 0 : -1} aria-selected={tab === 'git'} className={tab === 'git' ? 'on' : ''} title="What git shows as changed in the folder now, whoever changed it" onClick={() => setChangesTab('git')}>Uncommitted{gitN ? <span className="sp-count">{gitN}</span> : null}</button>
                <button type="button" role="tab" id="sp-ch-claude" aria-controls="sp-ch-panel" tabIndex={tab === 'claude' ? 0 : -1} aria-selected={tab === 'claude'} className={tab === 'claude' ? 'on' : ''} title="Every edit Claude made in this conversation, in order" onClick={() => setChangesTab('claude')}>By Claude{files.length ? <span className="sp-count">{files.length}</span> : null}</button>
              </div>
              <div role="tabpanel" id="sp-ch-panel" aria-labelledby={`sp-ch-${tab}`}>{tab === 'git' ? <GitChanges sessionId={evSession} load={git} onCount={setGitN} onDraft={onDraft} /> : byClaude}</div>
            </>;
          })()}
          {cur.v === 'workflow' && <WorkflowRuns session={session} now={now} {...(onOpenAgent ? { onOpenAgent } : {})} />}
          {cur.v === 'tasks' && (tasks.items.length
            ? <>
              <div className="sp-prog" role="progressbar" aria-label="Tasks done" aria-valuemin={0} aria-valuemax={tasks.items.length} aria-valuenow={done} aria-valuetext={`${done} of ${tasks.items.length} done`}><i style={{ width: `${(done / tasks.items.length) * 100}%` }} /></div>
              <ul className="sp-tasks" aria-label="Tasks">
                {tasks.items.map((t, i) => <li key={i} className={t.status}><span className="sp-tick" aria-label={STATUS_WORD[t.status]} role="img" /><span>{t.text}</span></li>)}
              </ul>
              <small className="sp-when">{done} of {tasks.items.length} done{tasks.ts ? ` · updated ${agoShort(Math.max(0, now - tasks.ts))}` : ''}</small>
            </>
            : <Empty icon="tasks" title="No task list yet" text={cur.empty} loading={!loaded} />)}
          {cur.v === 'plan' && (plans.length
            ? <>
              <small className="sp-when">Proposed {agoShort(Math.max(0, now - plans[0]!.ts))}</small>
              <div className="sp-plan"><Md text={plans[0]!.text} /></div>
              {plans.length > 1 && <details className="sp-older"><summary>Earlier plans ({plans.length - 1})</summary>
                {plans.slice(1).map(p => <div key={p.id} className="sp-plan"><small className="sp-when">{agoShort(Math.max(0, now - p.ts))}</small><Md text={p.text} /></div>)}
              </details>}
            </>
            : <Empty icon="plan" title="No plan yet" text={cur.empty} loading={!loaded} />)}
          {cur.v === 'prs' && (prs.length
            ? <ul className="sp-links" aria-label="Pull requests">
              {prs.map(l => <li key={l.url}><a href={l.url} target="_blank" rel="noreferrer noopener" title={l.url} className="pr">
                <Icon name="branch" /><span>{l.label}</span>{l.state && PR_STATE[l.state] && <em className={`sp-prst ${l.state}`}>{PR_STATE[l.state]}</em>}</a></li>)}
            </ul>
            : <Empty icon="branch" title="No pull requests yet" text={cur.empty} loading={!loaded} />)}
          {cur.v === 'links' && (pages.length
            ? <ul className="sp-links" aria-label="Links">
              {pages.map(l => <li key={l.url}><a href={l.url} target="_blank" rel="noreferrer noopener" title={l.url}>
                <Icon name="link" /><span>{l.label}</span></a></li>)}
            </ul>
            : <Empty icon="link" title="No links yet" text={cur.empty} loading={!loaded} />)}
          {cur.v === 'terminal' && term && <div className="sp-term">
            <p>{term.note}</p>
            <code className="sp-cmd">{term.cmd}</code>
            <CopyButton text={term.cmd} label="Copy command" />
          </div>}
        </div>}
    </aside>
  );
}
