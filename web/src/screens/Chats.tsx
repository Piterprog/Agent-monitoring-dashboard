import { useEffect, useMemo, useState } from 'react';
import type { AvEvent, LiveSession } from '@av/shared';
import { AgentDrawer } from '../components/AgentDrawer';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { NEW_SESSION_EVENT } from '../components/NewSession';
import { sessionState } from '../sessionStatus';
import { agoShort } from '../format';
import { useTick } from '../useTick';
import type { Focus } from '../Views';
import '../styles/chats.css';

/** chats a project shows before "Show N more" */
const FIRST = 5;
const SIDE_KEY = 'av.chats.side';
/** the Details column needs room next to the chat */
const WIDE = '(min-width: 1180px)';

export interface Project { cwd: string; name: string; last: number; sessions: LiveSession[] }

const folderName = (cwd: string) => cwd.replace(/\/+$/, '').split('/').pop() || cwd || 'No folder';

/** The sessions as projects (by folder): newest activity first, and the newest chat first inside each. */
export function projectsOf(sessions: LiveSession[], q: string): Project[] {
  const needle = q.trim().toLowerCase();
  const hit = (s: LiveSession) => !needle || [s.name, s.cwd, s.branch].some(v => (v ?? '').toLowerCase().includes(needle));
  const by = new Map<string, Project>();
  for (const s of sessions) {
    if (!hit(s)) continue;
    const p = by.get(s.cwd) ?? { cwd: s.cwd, name: folderName(s.cwd), last: 0, sessions: [] };
    p.sessions.push(s); p.last = Math.max(p.last, s.lastEventAt ?? 0);
    by.set(s.cwd, p);
  }
  const out = [...by.values()];
  for (const p of out) p.sessions.sort((a, b) => (b.lastEventAt ?? 0) - (a.lastEventAt ?? 0));
  return out.sort((a, b) => b.last - a.last);
}

const newIn = (cwd?: string) => window.dispatchEvent(new CustomEvent(NEW_SESSION_EVENT, { detail: cwd ? { cwd } : {} }));

function useWide() {
  const mq = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(WIDE) : null;
  const [wide, setWide] = useState(() => mq?.matches ?? true);
  useEffect(() => {
    if (!mq) return;
    const h = () => setWide(mq.matches);
    mq.addEventListener?.('change', h);
    return () => mq.removeEventListener?.('change', h);
  }, [mq]);
  return wide;
}

interface Props {
  sessions: LiveSession[]; events: AvEvent[];
  loadEvents: (q: { sessionId: string; agentId: string; limit: number }) => Promise<AvEvent[]>;
  /** the open chat (shared with the Agents screen's panel); none → the newest */
  focus: Focus | null; onFocus: (f: Focus) => void;
  /** open a chat in its own window */
  onChat?: (sessionId: string) => void;
}

/** `#/chats`: the projects and their chats on the left, the open one on the rest of the screen (the side panel as a page). */
export function Chats({ sessions, events, loadEvents, focus, onFocus, onChat }: Props) {
  const now = useTick(15_000);
  const [q, setQ] = useState('');
  const [more, setMore] = useState<Set<string>>(new Set());
  const [sidePref, setSidePref] = useState(() => { try { return localStorage.getItem(SIDE_KEY) !== 'off'; } catch { return true; } });
  const wide = useWide();
  const projects = useMemo(() => projectsOf(sessions, q), [sessions, q]);
  const newest = useMemo(() => projectsOf(sessions, '')[0]?.sessions[0], [sessions]);
  const open = (focus && sessions.find(s => s.id === focus.sessionId)) || newest;
  const agent = open && (open.agents.find(a => a.id === (focus?.sessionId === open.id ? focus.agentId : 'main')) ?? open.agents.find(a => a.id === 'main'));
  const toggleSide = () => setSidePref(v => { try { localStorage.setItem(SIDE_KEY, v ? 'off' : 'on'); } catch { /* private mode */ } return !v; });

  if (!sessions.length) return (
    <div className="chats empty">
      <div className="view-empty"><div>
        <h3>No chats yet</h3>
        <p>Start Claude Code in one of your folders and talk to it here.</p>
        <button type="button" className="btn pri" onClick={() => newIn()}>New session</button>
      </div></div>
    </div>
  );

  return (
    <div className="chats">
      <nav className="ch-list" aria-label="Chats">
        <div className="ch-top">
          <input type="search" className="ch-q" data-search aria-label="Search chats" placeholder="Search chats…  /" value={q} onChange={e => setQ(e.target.value)} />
          <button type="button" className="btn ch-new" onClick={() => newIn()} title="New session (N)">+ New</button>
        </div>
        <div className="ch-projects">
          {projects.length === 0 && <p className="ch-none">No chat matches “{q}”.</p>}
          {projects.map(p => {
            const all = more.has(p.cwd), shown = all ? p.sessions : p.sessions.slice(0, FIRST);
            return <section key={p.cwd} className="ch-proj">
              <div className="ch-ph">
                <span className="ch-pn" title={p.cwd}>{p.name}</span>
                <span className="ch-pc">{p.sessions.length}</span>
                <button type="button" className="ch-plus" aria-label={`New session in ${p.name}`} title={`New session in ${p.cwd}`} onClick={() => newIn(p.cwd)}>+</button>
              </div>
              <ul aria-label={p.name}>
                {shown.map(s => {
                  const st = sessionState(s, now), cur = s.id === open?.id;
                  const flag = st.key === 'approval' ? (s.job?.state === 'blocked' ? 'Needs you' : 'Approval') : null;
                  return <li key={s.id}><button type="button" className={`ch-row ${st.key}`} aria-current={cur ? 'true' : undefined} onClick={() => onFocus({ sessionId: s.id, agentId: 'main', pane: 'chat' })} title={`${s.name} · ${st.label}`}>
                    <span className={`sd ${st.dot}`} aria-hidden="true" />
                    <span className="ch-n">{s.name}</span>
                    {flag ? <span className="ch-flag">{flag}</span> : <span className="ch-t">{st.key === 'working' ? 'now' : agoShort(Math.max(0, now - (s.lastEventAt ?? now)))}</span>}
                  </button></li>;
                })}
              </ul>
              {p.sessions.length > FIRST && <button type="button" className="ch-more" onClick={() => setMore(m => { const n = new Set(m); if (all) n.delete(p.cwd); else n.add(p.cwd); return n; })}>
                {all ? 'Show fewer' : `Show ${p.sessions.length - FIRST} more`}</button>}
            </section>;
          })}
        </div>
      </nav>
      <div className="ch-conv">
        {open && agent && <ErrorBoundary key={`eb-${open.id}/${agent.id}`} label="chat">
          <AgentDrawer key={`${open.id}/${agent.id}`} layout="page" side={sidePref && wide} session={open} agent={agent} liveEvents={events} loadEvents={loadEvents}
            onClose={() => {}} onChat={onChat} onOpenAgent={id => onFocus({ sessionId: open.id, agentId: id })} pane={focus?.sessionId === open.id ? focus.pane : undefined}
            actions={wide ? <button type="button" className="btn ch-side" aria-pressed={sidePref} onClick={toggleSide} title={sidePref ? 'Hide the Details column' : 'Show the Details column'}>Details</button> : null} />
        </ErrorBoundary>}
      </div>
    </div>
  );
}
