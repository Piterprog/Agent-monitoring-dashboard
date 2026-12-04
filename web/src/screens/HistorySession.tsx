import { useEscape } from '../escStack';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AvEvent, EventKind, LiveSession } from '@av/shared';
import type { Api } from '../api';
import { GraphView } from '../views/GraphView';
import { AgentDrawer } from '../components/AgentDrawer';
import { actionLabel, fmtDay, fmtTime, fmtWhen, isSyntheticPrompt, ktok, plural, tokTitle, usd } from '../format';
import { useCostVisible } from '../plan';
import { useSessionNames } from '../sessionName';
import { ToolIcon } from '../components/ToolIcon';
import { BranchChip } from '../components/ModelBadge';
import { FileChanges } from '../components/FileChanges';
import '../styles/history.css';

const PAGE = 500;
/** newest first, each event once (a page that overlaps the loaded ones only adds what is new) — the server's (ts DESC, id DESC) order */
const merge = (a: AvEvent[], b: AvEvent[]) => {
  const by = new Map(a.map(e => [e.id, e]));
  for (const e of b) by.set(e.id, e);
  return [...by.values()].sort((x, y) => y.ts - x.ts || (y.id < x.id ? -1 : y.id > x.id ? 1 : 0));
};
/** the time, with the date when it is not today */
const when = (ts: number) => new Date(ts).toDateString() === new Date().toDateString() ? fmtTime(ts) : `${fmtDay(ts)}, ${fmtTime(ts)}`;
const dayStart = (ts: number) => new Date(ts).setHours(0, 0, 0, 0);
/** what the replay can be narrowed to; tool results are never rows (their outcome is on the call), so "All" leaves them out on the server too */
const KINDS: Record<string, { label: string; kinds: EventKind[] }> = {
  all: { label: 'All', kinds: ['prompt', 'tool_call', 'agent_spawn', 'agent_done', 'permission_wait', 'narration', 'permission_denied', 'agent_result', 'compact'] },
  prompt: { label: 'Prompts', kinds: ['prompt'] },
  answer: { label: 'Answers', kinds: ['narration', 'agent_result'] },
  tool: { label: 'Tools', kinds: ['tool_call', 'permission_denied'] },
  agent: { label: 'Agents', kinds: ['agent_spawn', 'agent_done'] },
};
type EvQuery = { sessionId: string; agentId?: string; kinds?: EventKind[]; q?: string; before?: number; beforeId?: string; limit: number };

/** retentionDays: how many days of history are kept (read from the settings when not given) */
/** at: open the journal of that agent at that event, scrolled to and highlighted (a conversation search hit) */
export function HistorySession({ api, id, onBack, live, retentionDays, at }: { api: Api; id: string; onBack: () => void; live?: LiveSession; retentionDays?: number; at?: { eventId?: string; agentId: string; ts: number; eventSessionId?: string } }) {
  const showCost = useCostVisible(); // a plan hides the API-equivalent $ unless Settings say otherwise
  const [keepDays, setKeepDays] = useState<number | undefined>(retentionDays);
  useEffect(() => {
    if (retentionDays !== undefined) { setKeepDays(retentionDays); return; }
    let on = true;
    if (typeof api.getSettings === 'function') void api.getSettings().then(st => on && setKeepDays(st.retentionDays)).catch(() => {});
    return () => { on = false; };
  }, [api, retentionDays]);
  // the server takes a (before, beforeId) cursor and a kinds list; the shared client passes any key through
  const fetchEvents = useCallback((q: EvQuery) => api.events(q as Parameters<Api['events']>[0]), [api]);
  // stable for the panel: a new function on every render would make it fetch its journal again each time
  const drawerEvents = useCallback((q: { sessionId: string; agentId: string; limit: number }) => api.events(q), [api]);
  const [base, setS] = useState<LiveSession | null>(null);
  const [events, setEvents] = useState<AvEvent[]>([]);
  const [sel, setSel] = useState<string | null>(at?.agentId ?? null);
  /** the event a row click opened: the panel scrolls to it and highlights it */
  const [hl, setHl] = useState<string | undefined>(at?.eventId);
  /** the events up to a search hit: the journal may not have loaded that far back on its own */
  const [around, setAround] = useState<AvEvent[]>([]);
  useEffect(() => {
    if (!at?.eventId) return;
    let on = true;
    void api.events({ sessionId: at.eventSessionId ?? id, agentId: at.agentId, before: at.ts + 1, limit: 100 }).then(r => { if (on) setAround(r); }).catch(() => {});
    return () => { on = false; };
  }, [api, id, at]);
  const [gone, setGone] = useState(false);
  /** older events exist beyond what is loaded */
  const [more, setMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [kind, setKind] = useState('all');
  const [q, setQ] = useState('');
  const [qDebounced, setQDebounced] = useState('');
  useEffect(() => { const t = setTimeout(() => setQDebounced(q.trim()), 250); return () => clearTimeout(t); }, [q]);
  /** a day jumped to (its local midnight): the list then ends where that day ends instead of now */
  const [day, setDay] = useState<number | undefined>(undefined);
  const until = day === undefined ? undefined : new Date(day).setDate(new Date(day).getDate() + 1);
  const filter = useMemo(() => ({ sessionId: id, kinds: KINDS[kind].kinds, ...(qDebounced ? { q: qDebounced } : {}) }), [id, kind, qDebounced]);
  // a response for a filter no longer shown is dropped
  const gen = useRef(0);
  useEffect(() => {
    setGone(false); setS(null);
    void api.session(id).then(({ summary, agents }) => {
      const hasMain = agents.some(a => a.id === 'main');
      setS({ id: summary.id, name: summary.name, cwd: summary.cwd, branch: summary.branch, source: summary.source, status: 'ended', startedAt: summary.startedAt, lastEventAt: summary.lastEventAt, tokens: summary.tokens, ...(summary.cacheReadTokens ? { cacheReadTokens: summary.cacheReadTokens } : {}), costUsd: summary.costUsd, ...(summary.model ? { model: summary.model } : {}), ...(summary.forkOf ? { forkOf: summary.forkOf } : {}), ...(summary.continuesFrom ? { continuesFrom: summary.continuesFrom } : {}), ...(summary.branches?.length ? { branches: summary.branches } : {}), ...(summary.resumeId ? { resumeId: summary.resumeId } : {}),
        agents: [...(hasMain ? [] : [{ id: 'main', parentId: null, type: 'main', description: 'Main conversation', task: '', status: 'ended' as const, startedAt: summary.startedAt, tokens: 0, toolCalls: 0, children: agents.filter(a => a.parentId === 'main').length }]), ...agents] });
    }).catch(() => setGone(true));
  }, [api, id]);
  useEffect(() => {
    const g = ++gen.current;
    setEvents([]); setMore(false);
    void fetchEvents({ ...filter, ...(until ? { before: until } : {}), limit: PAGE }).then(r => { if (g !== gen.current) return; setEvents(r); setMore(r.length >= PAGE); }).catch(() => {});
  }, [fetchEvents, filter, until]);
  const loadOlder = () => {
    const oldest = events[events.length - 1];
    if (!oldest || loadingOlder) return;
    setLoadingOlder(true);
    const g = gen.current;
    // strictly older than the oldest loaded event in (ts, id) order: events sharing its millisecond are neither skipped nor repeated
    void fetchEvents({ ...filter, before: oldest.ts, beforeId: oldest.id, limit: PAGE }).then(r => {
      if (g !== gen.current) return;
      setEvents(cur => merge(cur, r)); setMore(r.length >= PAGE);
    }).catch(() => {}).finally(() => setLoadingOlder(false));
  };
  // a session that is open (or being chatted with) keeps its activity list current
  const isLive = !!live && live.status !== 'ended';
  useEffect(() => {
    if (!isLive || until) return; // a day jumped to stays put
    const t = setInterval(() => {
      const g = gen.current;
      void fetchEvents({ ...filter, limit: PAGE }).then(r => {
        if (g !== gen.current) return;
        setEvents(cur => {
          // more new events than one page since the last look (a throttled background tab): no overlap, so start over from
          // the newest page — merging would leave a silent gap between it and what was loaded
          if (r.length >= PAGE && cur.length && !r.some(e => e.id === cur[0].id) && r[r.length - 1].ts >= cur[0].ts) { setMore(true); return r; }
          return merge(cur, r);
        });
      }).catch(() => {});
    }, 3000);
    return () => clearInterval(t);
  }, [fetchEvents, filter, isLive, until]);
  useEscape(onBack, !sel);
  // the cards are drawn from the latest unfiltered events: narrowing the list or jumping to a day does not change them
  const unfiltered = kind === 'all' && !qDebounced && !until;
  const [cardEvents, setCardEvents] = useState<AvEvent[]>([]);
  useEffect(() => { if (unfiltered && events.length) setCardEvents(events); }, [events, unfiltered]);
  useEffect(() => { setCardEvents([]); }, [id]);
  // the replayed cards show what each agent did last, like live ones
  const s = useMemo(() => {
    if (live) return live; // the live model already has status, totals, last actions and model
    if (!base) return null;
    const lastOf = (aid: string) => cardEvents.find(e => e.agentId === aid && (e.kind === 'tool_call' || e.kind === 'agent_spawn'));
    // events stored before the server learned to skip them can hold a compaction summary or an interrupt marker as a "prompt"
    const prompt = cardEvents.find(e => e.kind === 'prompt' && e.target && !isSyntheticPrompt(e.target));
    return { ...base, ...(prompt ? { lastPrompt: { text: prompt.target!, ts: prompt.ts } } : {}),
      agents: base.agents.map(a => { const l = lastOf(a.id); return l && !a.last ? { ...a, last: { tool: l.tool ?? l.kind, ...(l.target ? { target: l.target.length > 300 ? `${l.target.slice(0, 300)}…` : l.target } : {}), ts: l.ts } } : a; }) };
  }, [base, cardEvents, live]);
  const links = useSessionNames(s ? [s.forkOf, s.continuesFrom] : [], api.get);
  const linkName = (lid: string) => { const n = links.get(lid); return n === null ? 'a removed session' : n ?? lid.slice(0, 8); };
  // tool results ride on their call; prompts Claude Code wrote itself (compaction summary, interrupt marker) are not the user's
  const rows = events.filter(e => e.kind !== 'tool_result' && !(e.kind === 'prompt' && isSyntheticPrompt(e.target ?? '')));
  const dated = rows.some(e => new Date(e.ts).toDateString() !== new Date().toDateString());
  /** the days the session ran on, newest first (for "jump to a day"); only a multi-day session gets the picker */
  const days = useMemo(() => {
    if (!s) return [];
    const out: number[] = [];
    for (let d = dayStart(s.lastEventAt); d >= dayStart(s.startedAt) && out.length < 90; d = new Date(d).setDate(new Date(d).getDate() - 1)) out.push(d);
    return out;
  }, [s?.startedAt, s?.lastEventAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const dayLabel = (d: number) => new Date(d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  const filtered = kind !== 'all' || !!qDebounced;
  const what = filtered ? `matching event${rows.length === 1 ? '' : 's'}` : `event${rows.length === 1 ? '' : 's'}`;
  const count = until ? `${rows.length} ${what} up to the end of ${dayLabel(day!)}${more ? ' · older ones below' : ''}`
    : more ? `the latest ${rows.length} ${what} (newest first) · older ones below` : `${rows.length} ${what} (newest first)`;
  if (!s && gone) return (
    <div className="hsess">
      <div className="hf"><button className="btn" onClick={onBack}>← Sessions</button></div>
      <div className="view-empty" style={{ height: 'auto', padding: 60 }}><div>
        <h3>This session is no longer in the dashboard</h3>
        <p>It was removed from Agent Monitor, or it is older than the history you keep. Claude Code still has its transcript:</p>
        <code className="mono">claude --resume {id}</code>
      </div></div>
    </div>);
  if (!s) return <div className="sub" style={{ padding: 20 }}>Loading…</div>;
  const agent = sel ? s.agents.find(a => a.id === sel) : undefined;
  const name = (aid: string) => aid === 'main' ? 'main' : s.agents.find(a => a.id === aid)?.description || aid;
  return (
    <div className="hsess">
      <div className="hf">
        <button className="btn" onClick={onBack}>← Sessions</button>
        <div className="ptitle" style={{ marginRight: 'auto' }}><h2><bdi>{s.name}</bdi>{s.branches?.length ? <> <BranchChip branches={s.branches} /></> : null}{s.forkOf && <> <span className="forkbadge" title={`Copy made by the dashboard chat, of session ${s.forkOf}`}>⑂ copy of {linkName(s.forkOf)}</span></>}{s.continuesFrom && <> <span className="forkbadge" title={`Same conversation, continued under a new id — it continues session ${s.continuesFrom}`}>↪ continues {linkName(s.continuesFrom)}</span></>}</h2><div className="psub mono">{s.branch ? `⎇ ${s.branch}\u00a0· ` : ''}{s.cwd}{'\u00a0· '}{fmtWhen(s.startedAt, Date.now(), true)}{'\u00a0· '}{plural(s.agents.length - 1, 'sub-agent').replace(' ', '\u00a0')}{'\u00a0· '}<span title={tokTitle(s)}>{ktok(s.tokens).replace(' ', '')}{'\u00a0'}tokens</span>{showCost ? <>{'\u00a0· '}{usd(s.costUsd)}</> : null}</div></div>
      </div>
      {typeof api.get === 'function' && <FileChanges sessionId={s.id} get={api.get} className="card" />}
      <div className="hgraph"><GraphView sessions={[s]} events={[]} selected={sel ? `${s.id}/${sel}` : null} onSelect={(_s, a) => { setSel(sel === a ? null : a); setHl(undefined); }} /></div>
      <div className="card" style={{ padding: 0 }}>
        <div className="lh"><b>Activity — as it happened</b><span className="sub hcount">{count}</span></div>
        <div className="hrbar">
          <div className="seg" role="radiogroup" aria-label="Show">{Object.entries(KINDS).map(([k, v]) => <button key={k} type="button" role="radio" aria-checked={kind === k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>{v.label}</button>)}</div>
          <input aria-label="Search this session" placeholder="search commands, files, prompts, answers…" value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Escape' && q) { e.stopPropagation(); setQ(''); } }} />
          {days.length > 1 && <select aria-label="Jump to day" value={day === undefined ? '' : String(day)} onChange={e => setDay(e.target.value ? Number(e.target.value) : undefined)}>
            <option value="">Latest</option>{days.map(d => <option key={d} value={String(d)}>{dayLabel(d)}</option>)}
          </select>}
          {day !== undefined && <button type="button" className="btn" onClick={() => setDay(undefined)}>Back to latest</button>}
        </div>
        <div className={`lb ${dated ? 'dated' : ''}`} style={{ padding: '4px 8px' }}>
          {rows.map(e => { const text = e.kind === 'narration' ? (e.snippet ?? '') : e.target ?? '';
            const open = () => { setSel(e.agentId); setHl(e.id); };
            const apiErr = e.kind === 'narration' && e.tool === 'ApiError'; // an error Claude Code showed in place of a reply
            return <div key={e.id} className={`ll${apiErr ? ' bad' : ''}`} role="button" tabIndex={0} onClick={open} onKeyDown={k => { if (k.key === 'Enter') open(); }} title="Open this event in the agent's journal">
              <span className="mono ls">{when(e.ts)}{e.sessionId !== s.id && <span className="jchat" title="Done in a dashboard chat branch of this conversation (a copy Claude Code made) — a terminal resuming the original does not see it">⑂ chat</span>}</span><span className="la" dir="auto">{name(e.agentId)}</span><span className="lt"><ToolIcon tool={e.tool} target={e.target} /> <span>{apiErr ? '⚠ API error' : e.tool ? (e.tool.startsWith('mcp__') ? actionLabel({ tool: e.tool }) : e.tool) : e.kind}</span></span>
              <span className="mono lx" dir="auto" title={text.length > 80 ? text : undefined}>{text.replace(/\s+/g, ' ')}</span></div>; })}
          {!rows.length && (events.length || filtered || until) ? <div className="hmore sub">{filtered ? 'No events match.' : 'Nothing on or before that day.'}</div> : null}
          {!more && !filtered && !until && keepDays !== undefined && s.startedAt < Date.now() - keepDays * 86_400_000 && <div className="hmore sub" data-testid="retention-edge">Older events are past your {keepDays}-day history — Agent Monitor keeps {keepDays} {keepDays === 1 ? 'day' : 'days'} (Settings).</div>}
          {more && <div className="hmore"><button className="btn" onClick={loadOlder} disabled={loadingOlder}>{loadingOlder ? 'Loading…' : 'Load older events'}</button></div>}
        </div>
      </div>
      {agent && <AgentDrawer session={s} agent={agent} liveEvents={hl ? (around.length ? merge(events, around) : events) : []} loadEvents={drawerEvents} highlightId={hl} onClose={() => { setSel(null); setHl(undefined); }} onOpenAgent={a => { setSel(a); setHl(undefined); }} />}
    </div>
  );
}
