import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useEscape } from '../escStack';
import { api } from '../api';
import type { AvEvent, LiveAgent, LiveSession } from '@av/shared';
import { Icon } from './icons';
import { Md } from './Markdown';
import { CopyButton } from './CopyButton';
import { attachCommand, resumeCommand } from '../resume';
import { agoShort, ktok } from '../format';
import '../styles/sidepanel.css';

/** The column beside the chat on the Chats screen, like Claude Desktop's: a menu of what this conversation made
 *  (changes, tasks, plan, links) and how to open it in a terminal. Only what the dashboard already reads from the
 *  transcript: no git, no file contents. */
export type SideView = 'details' | 'activity' | 'changes' | 'tasks' | 'plan' | 'links' | 'terminal';
const VIEW_KEY = 'av.chats.sideView';
const VIEWS: SideView[] = ['details', 'activity', 'changes', 'tasks', 'plan', 'links', 'terminal'];

export type TaskStatus = 'pending' | 'in_progress' | 'completed';
export interface TaskItem { text: string; status: TaskStatus }

const MARK: Record<string, TaskStatus> = { '[x]': 'completed', '[>]': 'in_progress', '[ ]': 'pending' };
const asStatus = (s: string | undefined): TaskStatus | 'deleted' => (s === 'completed' || s === 'in_progress' || s === 'deleted' ? s : 'pending');

/** The task list as it stands: the latest TodoWrite list, else the TaskCreate tasks (numbered in order, as Claude Code
 *  numbers them) with their latest TaskUpdate status. `events` are newest first. */
export function tasksOf(events: AvEvent[]): { items: TaskItem[]; ts?: number } {
  const todo = events.find(e => e.tool === 'TodoWrite' && e.snippet);
  if (todo) return {
    ts: todo.ts,
    items: todo.snippet!.split('\n').map(l => ({ text: l.slice(4), status: MARK[l.slice(0, 3)] ?? 'pending' })).filter(t => t.text),
  };
  const old = [...events].reverse();
  const made = old.filter(e => e.tool === 'TaskCreate' && e.target);
  if (!made.length) return { items: [] };
  const status = new Map<string, TaskStatus | 'deleted'>();
  for (const e of old) if (e.tool === 'TaskUpdate' && e.target && e.snippet) status.set(e.target, asStatus(e.snippet));
  const items: TaskItem[] = [];
  made.forEach((e, i) => { const s = status.get(String(i + 1)) ?? 'pending'; if (s !== 'deleted') items.push({ text: e.target!, status: s }); });
  return { items, ts: Math.max(...old.filter(e => e.tool === 'TaskCreate' || e.tool === 'TaskUpdate').map(e => e.ts)) };
}

/** Plans Claude proposed (ExitPlanMode), newest first. */
export function plansOf(events: AvEvent[]): { id: string; ts: number; text: string }[] {
  return events.filter(e => e.tool === 'ExitPlanMode' && e.snippet).map(e => ({ id: e.id, ts: e.ts, text: e.snippet! }));
}

export interface LinkItem { url: string; label: string; pr?: boolean; ts: number }
const URL_RE = /\bhttps?:\/\/[^\s<>()[\]{}"'`|\\^]+/g;
const GH_PR = /^https?:\/\/(?:www\.)?github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/;
/** GitLab projects sit in nested groups: the label keeps the last two parts */
const GL_MR = /^https?:\/\/gitlab\.[^/]+\/(?:[^/]+\/)*?([^/]+\/[^/]+)\/-\/merge_requests\/(\d+)/;
const prLabel = (url: string) => { const g = GH_PR.exec(url); if (g) return `${g[1]} #${g[2]}`; const m = GL_MR.exec(url); return m ? `${m[1]} !${m[2]}` : null; };
/** Links in the conversation (answers, your prompts, what commands printed, pages fetched): pull requests first, then newest first, each once. */
export function linksOf(events: AvEvent[]): LinkItem[] {
  const seen = new Map<string, LinkItem>();
  for (const e of events) {
    const texts = e.kind === 'narration' || e.kind === 'command_output' ? [e.snippet] : e.kind === 'prompt' ? [e.snippet ?? e.target] : e.tool === 'WebFetch' ? [e.target] : [];
    for (const t of texts) for (const hit of (t ?? '').matchAll(URL_RE)) {
      // a secret in it was masked when stored (a webhook's sig=[REDACTED]): it would not open, so it is not offered
      const rest = (t ?? '').slice(hit.index! + hit[0].length, hit.index! + hit[0].length + 12);
      if (/^(?:\[|%5B)REDACTED/i.test(rest) || /REDACTED/i.test(hit[0])) continue;
      const url = hit[0].replace(/[.,;:!?*_~]+$/, '');
      if (seen.has(url) || seen.size >= 100) continue;
      const pr = prLabel(url);
      let label = url;
      try { const u = new URL(url); label = (u.host + u.pathname).replace(/\/$/, '') + u.search; } catch { continue; }
      seen.set(url, { url, ts: e.ts, label: pr ?? label, ...(pr ? { pr: true } : {}) });
    }
  }
  const all = [...seen.values()];
  return [...all.filter(l => l.pr), ...all.filter(l => !l.pr)];
}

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
function Empty({ icon, title, text }: { icon: string; title: string; text?: string }) {
  return <div className="sp-blank"><span className="sp-blank-i"><Icon name={icon} /></span><b>{title}</b>{text && <p>{text}</p>}</div>;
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
  /** a section something asked for (a search hit, a notification): it opens on it */
  openView?: SideView | null;
  onClose?: () => void;
  /** closing: it plays its slide-out before the drawer drops it */
  leaving?: boolean;
  now?: number;
  get?: <T>(url: string) => Promise<T>;
}

export function SidePanel({ session, agent, events: live, details, activity, changes, onClose, openView, leaving = false, now = Date.now(), get = api.get }: Props) {
  // the journal holds only the newest 500 events: the task list, plans and links come from the whole conversation
  const [older, setOlder] = useState<AvEvent[]>([]);
  const evSession = agent.sessionId ?? session.id;
  // a conversation continued under a new id (moved to the background) keeps its plan and links under the old one
  const before = agent.id === 'main' && !agent.sessionId ? session.continuesFrom : undefined;
  useEffect(() => {
    let on = true;
    setOlder([]);
    const ask = (sid: string) => get<AvEvent[]>(`/api/sessions/${encodeURIComponent(sid)}/side${agent.id !== 'main' ? `?agent=${encodeURIComponent(agent.id)}` : ''}`).then(e => (Array.isArray(e) ? e : []), () => []);
    void Promise.all([evSession, ...(before ? [before] : [])].map(ask)).then(lists => { if (on) setOlder(lists.flat()); });
    return () => { on = false; };
  }, [evSession, before, agent.id, get]);
  const events = useMemo(() => {
    if (!older.length) return live;
    const seen = new Set(live.map(e => e.id));
    return [...live, ...older.filter(e => !seen.has(e.id))].sort((a, b) => b.ts - a.ts);
  }, [live, older]);
  const [view, setView0] = useState<SideView | null>(() => { try { const v = localStorage.getItem(VIEW_KEY) as SideView | null; return v && VIEWS.includes(v) ? v : null; } catch { return null; } });
  // a section slides in from the right, the menu comes back from the left
  const [dir, setDir] = useState<'in' | 'back' | null>(null);
  useEffect(() => { if (openView) { setDir('in'); setView0(openView); } }, [openView]);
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
  // Esc steps back like the arrow, then closes the panel (dialogs above it close first: the Esc stack)
  useEscape(() => { if (view) setView(null); else onClose?.(); }, !leaving);
  const setView = (v: SideView | null) => { setDir(v ? 'in' : 'back'); setView0(v); try { if (v) localStorage.setItem(VIEW_KEY, v); else localStorage.removeItem(VIEW_KEY); } catch { /* private mode */ } };
  const tasks = tasksOf(events), plans = plansOf(events), links = linksOf(events);
  const term = agent.id === 'main' ? termOf(session) : null;
  // newest first: the files most recently edited lead
  const files = [...new Set(events.filter(e => (e.tool === 'Edit' || e.tool === 'Write' || e.tool === 'MultiEdit' || e.tool === 'NotebookEdit') && e.target).map(e => e.target!))];
  const done = tasks.items.filter(t => t.status === 'completed').length;
  const doing = tasks.items.find(t => t.status === 'in_progress');
  const base = (p: string) => p.split('/').filter(Boolean).pop() ?? p;
  const planTitle = plans[0] ? (plans[0].text.split('\n').map(l => l.replace(/^#+\s*/, '').trim()).find(Boolean) ?? 'Plan') : '';
  const steps = events.filter(e => e.kind === 'tool_call' || e.kind === 'agent_spawn').length;
  const fails = events.filter(e => e.kind === 'tool_result' && e.ok === false).length;
  const subs = agent.id === 'main' ? (session.agents ?? []).filter(a => a.id !== 'main').length : 0;
  // what each section holds, said in its row: a preview, not only a count
  const rows: { v: SideView; icon: string; label: string; hint: ReactNode; title?: string; n?: number; empty?: string }[] = [
    { v: 'details', icon: 'info', label: 'Details', hint: `${ktok((agent.id === 'main' ? session.tokens : agent.tokens) ?? 0)} tokens · ${agent.toolCalls ?? 0} tool calls${subs ? ` · ${subs} sub-agent${subs === 1 ? '' : 's'}` : ''}` },
    ...(activity ? [{ v: 'activity' as const, icon: 'history', label: 'Activity', hint: steps ? <>{steps} step{steps === 1 ? '' : 's'}{fails ? <span className="sp-err"> · {fails} failed</span> : null}</> : 'Every step Claude takes' }] : []),
    files.length
      ? { v: 'changes', icon: 'edit', label: 'Changes', n: files.length, title: files.join('\n'), hint: <span className="mono">{files.slice(0, 3).map(base).join(' · ')}{files.length > 3 ? ` +${files.length - 3}` : ''}</span> }
      : { v: 'changes', icon: 'edit', label: 'Changes', hint: '', empty: 'Files Claude edits show here, with their diffs.' },
    tasks.items.length
      ? { v: 'tasks', icon: 'tasks', label: 'Tasks', hint: <><span className="sp-mini" aria-hidden="true"><i style={{ width: `${(done / tasks.items.length) * 100}%` }} /></span>{done}/{tasks.items.length} done{doing ? ` · ${doing.text}` : ''}</> }
      : { v: 'tasks', icon: 'tasks', label: 'Tasks', hint: '', empty: 'When Claude works from a to-do list, its steps and progress show here.' },
    plans.length
      ? { v: 'plan', icon: 'plan', label: 'Plan', title: planTitle, hint: `${planTitle} · ${agoShort(Math.max(0, now - plans[0]!.ts))}` }
      : { v: 'plan', icon: 'plan', label: 'Plan', hint: '', empty: 'A plan Claude writes in plan mode shows here.' },
    links.length
      ? { v: 'links', icon: 'link', label: 'Links', n: links.length, title: links[0]!.url, hint: links[0]!.pr ? <><b className="sp-pr">PR</b> {links[0]!.label}</> : links[0]!.label }
      : { v: 'links', icon: 'link', label: 'Links', hint: '', empty: 'Links in the conversation (pull requests first) show here.' },
    ...(term ? [{ v: 'terminal' as const, icon: 'term', label: 'Terminal', title: term.cmd, hint: <span className="mono">{term.cmd.replace(/^cd '[^']*' && /, '')}</span> }] : []),
  ];
  const full = rows.filter(r => !r.empty), empty = rows.filter(r => r.empty);
  const cur = view && rows.find(r => r.v === view);
  return (
    <aside className={`dscroll dside sp${leaving ? ' leaving' : ''}${cur && (cur.v === 'activity' || cur.v === 'changes' || cur.v === 'plan') ? ' wide' : ''}`} aria-label="Side panel">
      <div className="sp-h">
        {cur ? <button type="button" className="sp-back" aria-label="All sections" title="All sections (Esc)" onClick={() => setView(null)}><span className="sp-chev" aria-hidden="true" /></button> : null}
        <h2 ref={head} id={titleId} tabIndex={-1} className="sp-title">{cur ? cur.label : 'This conversation'}</h2>
        {onClose && <button type="button" className="sp-x" aria-label="Close the side panel" title="Close the side panel" onClick={onClose}><Icon name="close" /></button>}
      </div>
      {!cur ? <nav key="menu" className={`sp-menu${dir === 'back' ? ' sp-slide-back' : ''}`} aria-label="Sections">
        {full.map(r => <button key={r.v} ref={el => { rowRefs.current[r.v] = el; }} type="button" className="sp-row" title={r.title} onClick={() => setView(r.v)}
          aria-label={r.n !== undefined ? `${r.label}, ${r.n}` : r.label} aria-describedby={`${titleId}-${r.v}`}>
          <span className="sp-ic"><Icon name={r.icon} /></span>
          <span className="sp-rl"><span className="sp-rt">{r.label}{r.n !== undefined && <span className="sp-count" aria-hidden="true">{r.n}</span>}</span><small id={`${titleId}-${r.v}`}>{r.hint}</small></span>
          <span className="sp-chev fwd" aria-hidden="true" />
        </button>)}
        {empty.length > 0 && <div className="sp-empty">
          <small>Nothing yet</small>
          <div className="sp-echips">{empty.map(r => <button key={r.v} ref={el => { rowRefs.current[r.v] = el; }} type="button" className="sp-echip" title={r.empty} onClick={() => setView(r.v)}><Icon name={r.icon} />{r.label}</button>)}</div>
        </div>}
      </nav>
        : <div key={cur.v} className={`sp-body spv-${cur.v}${dir === 'in' ? ' sp-slide-in' : ''}`}>
          {cur.v === 'details' && details}
          {cur.v === 'activity' && activity}
          {cur.v === 'changes' && (files.length && changes ? changes : <Empty icon="edit" title="No edits yet" text={cur.empty} />)}
          {cur.v === 'tasks' && (tasks.items.length
            ? <>
              <div className="sp-prog" role="progressbar" aria-label="Tasks done" aria-valuemin={0} aria-valuemax={tasks.items.length} aria-valuenow={done} aria-valuetext={`${done} of ${tasks.items.length} done`}><i style={{ width: `${(done / tasks.items.length) * 100}%` }} /></div>
              <ul className="sp-tasks" aria-label="Tasks">
                {tasks.items.map((t, i) => <li key={i} className={t.status}><span className="sp-tick" aria-label={STATUS_WORD[t.status]} role="img" /><span>{t.text}</span></li>)}
              </ul>
              <small className="sp-when">{done} of {tasks.items.length} done{tasks.ts ? ` · updated ${agoShort(Math.max(0, now - tasks.ts))}` : ''}</small>
            </>
            : <Empty icon="tasks" title="No task list yet" text={cur.empty} />)}
          {cur.v === 'plan' && (plans.length
            ? <>
              <small className="sp-when">Proposed {agoShort(Math.max(0, now - plans[0]!.ts))}</small>
              <div className="sp-plan"><Md text={plans[0]!.text} /></div>
              {plans.length > 1 && <details className="sp-older"><summary>Earlier plans ({plans.length - 1})</summary>
                {plans.slice(1).map(p => <div key={p.id} className="sp-plan"><small className="sp-when">{agoShort(Math.max(0, now - p.ts))}</small><Md text={p.text} /></div>)}
              </details>}
            </>
            : <Empty icon="plan" title="No plan yet" text={cur.empty} />)}
          {cur.v === 'links' && (links.length
            ? <ul className="sp-links">
              {links.map(l => <li key={l.url}><a href={l.url} target="_blank" rel="noreferrer noopener" title={l.url} className={l.pr ? 'pr' : undefined}>
                <Icon name={l.pr ? 'branch' : 'link'} /><span>{l.pr && <b>Pull request </b>}{l.label}</span></a></li>)}
            </ul>
            : <Empty icon="link" title="No links yet" text={cur.empty} />)}
          {cur.v === 'terminal' && term && <div className="sp-term">
            <p>{term.note}</p>
            <code className="sp-cmd">{term.cmd}</code>
            <CopyButton text={term.cmd} label="Copy command" />
          </div>}
        </div>}
    </aside>
  );
}
