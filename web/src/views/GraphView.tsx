import { NEW_SESSION_EVENT } from '../components/NewSession';
import { ModelBadge, ForkBadge, PermBadge, BranchChip, RemoteBadge } from '../components/ModelBadge';
import { schedulesLine, schedulesTip } from '../schedule';
import { cardRuns, currentPhase, runChip, runTip } from '../workflows';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { LiveAlert, AvEvent, LiveSession, Tip } from '@av/shared';
import { cardTip } from '../tips';
import { isCollapsed, layoutSessions, subAgentCounts, RW, type GNode } from './graphLayout';
import { useExiting } from '../useExiting';
import { ToolIcon } from '../components/ToolIcon';
import { ToolChips } from '../components/ToolChips';
import { ago, cardTitle, contextHint, duration, failureText, fmtDay, ktok, shortPath, stateTime, tokTitle, usd } from '../format';
import { sessionState, statusSections, type StateKey } from '../sessionStatus';
import { useTick } from '../useTick';
import { costWords, useCostVisible, usePerToken } from '../plan';
import '../styles/motion.css';
import { Trace } from '../motion/LiveTrace';
import { traceBuckets, traceMode } from '../motion/trace';
import { Num, plusDelta } from '../motion/Num';
import { TickerText } from '../motion/TickerText';
import { CtxRing } from '../motion/CtxRing';
import { cardBits } from '../statusline';
import { useFlip } from '../motion/useFlip';
import { trackSeen, trackState } from '../motion/track';
import { firstReveal, staggerDelay } from '../motion/intro';
import { useDocumentVisible } from '../motion/env';
import { agentWaitText, mainNow, shortAction } from './cardText';
import '../styles/graph.css';

/** What a card shows when there is no tool call to show. */
export function idleText(s: { tokens: number; lastPrompt?: { text: string } }): string {
  if (s.lastPrompt?.text) return `💬 ${s.lastPrompt.text}`;
  return s.tokens > 0 ? 'conversation only — no tool calls' : 'no activity yet';
}

/** Stat labels are sentence case ("Tokens", "Ctx full"), never all caps. */
export const sentence = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);


export function statusLine(s: LiveSession, n: GNode, now: number): string {
  const a = n.agent!;
  if (n.root) { const st = sessionState(s, now); return `${st.label} · ${ago(now - st.since)}`; }
  if (a.status === 'waiting') return `⏸ Approval needed · ${duration(now - (s.statusSince ?? s.lastEventAt))}`;
  if (a.status === 'idle') return `idle · ${ago(now - (a.last?.ts ?? s.lastEventAt))}`;
  if (a.status === 'ended') return `unfinished · session closed ${ago(now - s.lastEventAt)} ago`;
  if (a.status === 'stale') return `no response · ${duration(now - (a.last?.ts ?? s.lastEventAt))}`;
  if (a.status === 'done') return `✓ done in ${duration((a.endedAt ?? now) - a.startedAt)}`;
  return agentWaitText(s, a) ?? (a.last ? shortAction(a.last) : 'starting…');
}

/** A tile's type tag: a plugin's agent without its plugin ("feature-dev:code-reviewer" → "code-reviewer"); the default
 *  type (general-purpose) and a Workflow agent's say nothing, so the tile leaves them out. */
export const tileType = (type: string): string | null => (!type || type === 'general-purpose' || type === 'workflow' ? null : type.split(':').pop()!);

/** Real text width of a card title (same font as .node.root .t) or of a skill / MCP chip (.tchip), so cards only grow
 *  when the name or the chips really wrap. */
let ctx2d: CanvasRenderingContext2D | null | undefined;
function measureTitle(t: string, kind: 'title' | 'chip' = 'title'): number {
  if (ctx2d === undefined) { try { ctx2d = document.createElement('canvas').getContext('2d'); } catch { ctx2d = null; } }
  if (!ctx2d) return t.length * (kind === 'chip' ? 6.6 : 9.2);
  ctx2d.font = kind === 'chip' ? '500 12px Inter, system-ui, sans-serif' : '600 16px Inter, system-ui, sans-serif';
  return ctx2d.measureText(t).width;
}

interface Props {
  sessions: LiveSession[]; selected: string | null; onSelect: (sessionId: string, agentId: string) => void; events: AvEvent[];
  /** smart tips: one line on the card it belongs to; a click opens it in the side panel */
  tips?: Tip[]; onTip?: (tip: Tip) => void;
  /** server-detected stuck / waiting alerts (Settings → Notifications thresholds) */
  alerts?: LiveAlert[];
}

const tokDelta = plusDelta(ktok);
const usdDelta = (d: number) => (d >= 0.01 ? `+${usd(d)}` : null);
const pctText = (n: number) => `${Math.round(n)}%`;
/** a finished sub-agent's card shows ✓, then fades (the layout already dropped it) */
export const EXIT_MS = 1100;

/** cards whose top is under the visible part of the canvas (one showing less than its top 48 px counts as below) */
export function belowFold(nodes: { sessionId: string; y: number; h: number }[], top: number, height: number, stateOf: (sessionId: string) => StateKey) {
  const edge = top + height - 48;
  const below = nodes.filter(n => n.y > edge).sort((a, b) => a.y - b.y);
  return { count: below.length, working: below.filter(n => stateOf(n.sessionId) === 'working').length, needs: below.filter(n => stateOf(n.sessionId) === 'approval').length, firstY: below[0]?.y ?? null };
}

export function GraphView({ sessions, selected, onSelect, events, alerts = [], tips, onTip }: Props) {
  // a card shows a tip only while it does not need you (the tip must never compete with a question)
  const cardTips = useMemo(() => new Map(sessions.filter(s => s.status !== 'waiting' && s.status !== 'ended').map(s => [s.id, cardTip(tips, s.id)] as const).filter((x): x is [string, Tip] => !!x[1])), [sessions, tips]);
  const tipped = useMemo(() => new Set(cardTips.keys()), [cardTips]);
  const cw = costWords(usePerToken()); // the card's $: API-equivalent on a plan, real spend with an API key
  const showCost = useCostVisible(); // a plan hides the API-equivalent $ unless Settings say otherwise
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [showDone, setShowDone] = useState<Set<string>>(new Set());
  const minute = Math.floor(Date.now() / 15_000) / 4; // "awaiting reply" turns into "idle" with time; finished sub-agents leave
  // real width of the canvas (shrinks when the side panel is docked) — decides how many cards fit per row
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1400);
  const [boxH, setBoxH] = useState(0); // a taller or shorter window alone changes what is below the fold
  useEffect(() => {
    const el = box.current; if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => { setWidth(Math.round(e.contentRect.width)); setBoxH(Math.round(e.contentRect.height)); });
    ro.observe(el); return () => ro.disconnect();
  }, [sessions.length > 0]);
  const L = useMemo(() => layoutSessions(sessions, collapsed, showDone, measureTitle, minute * 60_000, width, statusSections, tipped), [sessions, collapsed, showDone, minute, width, tipped]);
  const toggleDone = (key: string) => setShowDone(c => { const n = new Set(c); n.has(key) ? n.delete(key) : n.add(key); return n; });
  const seen = useRef(new Set<string>());
  const fresh = new Set(L.nodes.filter(n => !seen.current.has(n.id)).map(n => n.id));
  useEffect(() => { L.nodes.forEach(n => seen.current.add(n.id)); });
  const nodes = useExiting(L.nodes, n => n.id, EXIT_MS);
  const edges = useExiting(L.edges, e => e.id, EXIT_MS);
  const sess = new Map(sessions.map(s => [s.id, s]));
  const now = useTick(1000);
  const firstRender = seen.current.size === 0;
  // motion: state changes, spawned connectors, FLIP of every card / header / label when the layout moves
  const states = useRef(new Map<string, { key: string; entered: boolean }>()).current;
  const drawn = useRef(new Map<string, number>()).current;
  useFlip(box, `${width}|` + L.nodes.map(n => `${n.id}@${n.x},${n.y}`).join(';') + '|' + L.groups.map(g => `${g.key}@${g.y}`).join(';'));
  const visible = useDocumentVisible();
  const [intro, setIntro] = useState(() => firstReveal('graph'));
  useEffect(() => { if (!intro) return; const id = setTimeout(() => setIntro(false), 900); return () => clearTimeout(id); }, [intro]);
  const ends = new Map(sessions.map(x => [x.id, x.status === 'waiting' || x.status === 'stale' ? Math.min(now, x.statusSince ?? now) : now]));
  const traces = traceBuckets(ends, events ?? []);
  const traceMax = Math.max(1, ...[...traces.values()].flat()); // one scale for every card
  const rootIndex = new Map(L.nodes.filter(n => n.root).map((n, i) => [n.sessionId, i]));
  // tiles enter one after another (their place among the session's tiles)
  const tileIdx = new Map<string, number>(); { const c = new Map<string, number>(); for (const n of L.nodes) if (n.compact) { const i = c.get(n.sessionId) ?? 0; tileIdx.set(n.id, i); c.set(n.sessionId, i + 1); } }
  // a sub-agent that left because it finished (not because its parent was folded): it shows ✓ on the way out
  const finished = (sid: string, aid?: string) => sess.get(sid)?.agents.find(x => x.id === aid)?.status === 'done';

  // the selected card stays in view (opening the side panel narrows the canvas and re-flows the grid)
  // …and again when it moves to another group (e.g. Closed → Working as a chat starts): the panel shows it, so should the canvas
  const selY = selected ? L.nodes.find(n => n.root && n.sessionId === selected.split('/')[0])?.y : undefined;
  useEffect(() => {
    if (!selected) return;
    const sid = selected.split('/')[0];
    const t = setTimeout(() => box.current?.querySelector<HTMLElement>(`.node.root[data-sid="${CSS.escape(sid)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' }), 320);
    return () => clearTimeout(t);
  }, [selected, width, selY]);

  // Esc / ✕ closed the panel: the keyboard carries on from the card that opened it
  const lastSel = useRef<string | null>(null);
  useEffect(() => {
    const prev = lastSel.current; lastSel.current = selected;
    if (selected || !prev) return;
    const a = document.activeElement;
    if (a && a !== document.body && box.current?.contains(a)) return;
    box.current?.querySelector<HTMLElement>(`.node[data-key="${CSS.escape(prev)}"]`)?.focus({ preventScroll: true });
  }, [selected]);

  // what is below the visible part: a pill at the bottom says so (nothing that runs gets missed) and scrolls to it
  const [fold, setFold] = useState({ top: 0, h: 0 });
  const readFold = () => { const el = box.current; if (el) setFold(f => (f.top === el.scrollTop && f.h === el.clientHeight ? f : { top: el.scrollTop, h: el.clientHeight })); };
  useEffect(readFold, [width, boxH, L.H]);
  const below = fold.h ? belowFold(L.nodes.filter(n => n.root), fold.top, fold.h, id => { const x = sess.get(id); return x ? sessionState(x, now).key : 'closed'; }) : null;
  const moreText = below && below.count ? [`↓ ${below.count} more below`, ...(below.working ? [`${below.working} working`] : []), ...(below.needs ? [`${below.needs} needs you`] : [])].join(' · ') : '';
  // the next card lands with its folder label above it (and room for the page zoom)
  const toNext = () => { const el = box.current; if (el && below?.firstY != null) { el.scrollTop = Math.max(0, below.firstY - 110); readFold(); } };

  const toggle = (key: string) => setCollapsed(c => { const n = new Set(c); n.has(key) ? n.delete(key) : n.add(key); return n; });

  if (!sessions.length) return <div className="view-empty"><div><h2>No sessions here</h2>Start <code>claude</code> in any terminal — it will appear within a second.</div></div>;

  return (
    <>
    <div className={`canvas${intro ? ' m-intro' : ''}${visible ? '' : ' m-paused'}`} ref={box} role="region" aria-label="Agents: sessions and their sub-agents" onScroll={readFold}>
      <svg width={L.W} height={L.H} style={{ position: 'absolute', left: 0, top: 0, pointerEvents: 'none' }}>
        <defs>{['running', 'waiting', 'done', 'idle', 'stale', 'ended'].map(k => (
          <marker key={k} id={`arr-${k}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" className={`arrowhead ${k}`} /></marker>))}</defs>
        {edges.map(({ item: e, leaving }) => {
          // a connector to a newly spawned sub-agent draws itself in (stroke-dashoffset), then flows while it runs
          const doneExit = leaving && finished(e.id.split('/')[0], e.to.split('/').slice(1).join('/'));
          // only a sub-agent that really finished fades its connector out; one that left because the filter hid its
          // session or its parent was folded goes at once — a stale arrow must not hang over the re-laid-out cards
          if (leaving && !doneExit) return null;
          const draw = !leaving && trackSeen(drawn, e.id, now, !firstRender);
          return (
          <g key={e.id} className={`edgeg ${e.status} ${leaving ? 'leaving' : ''}${doneExit ? ' done-exit' : ''}`}>
            <path className={`edge ${e.status}${draw ? ' draw' : ''}`} d={e.d} pathLength={draw ? 1 : undefined} markerEnd={`url(#arr-${e.status})`} style={{ d: `path("${e.d}")` } as React.CSSProperties} />
            <circle className={`port ${e.status}`} r={2.8} cx={Number(e.d.slice(1).split(',')[0])} cy={Number(e.d.split(',')[1].split(' ')[0])} />
          </g>);
        })}
      </svg>
      {/* room for the floating nudges under the last card (App.tsx sets --nudge-h while one shows) */}
      <div aria-hidden="true" style={{ position: 'absolute', left: 0, top: L.H, width: 1, height: 'var(--nudge-h,0px)', pointerEvents: 'none' }} />
      {L.groups.map(g => (
        <div key={g.key} data-flip={`g:${g.key}`} className={`ggroup ${g.cls}`} style={{ top: g.y }} title={g.hint}>
          <span className="gi">{g.icon}</span><b>{g.label}</b><span className="gc">{g.count}</span><i />
        </div>))}
      {L.labels.map(l =>  <div key={l.sessionId} data-flip={`l:${l.sessionId}`} className="sesslabel" style={{ left: l.x, top: l.y, maxWidth: RW }} title={l.text}><span className="sl-t"><bdi dir="ltr">{shortPath(l.text)}</bdi></span>
        <button type="button" className="sl-new" aria-label={`New session in ${shortPath(l.text)}`} title={`New session in ${shortPath(l.text)}`} onClick={e => { e.stopPropagation(); window.dispatchEvent(new CustomEvent(NEW_SESSION_EVENT, { detail: { cwd: l.text } })); }}>+</button></div>)}
      {nodes.map(({ item: n, leaving }) => {
        const s = sess.get(n.sessionId);
        if (!s) return null;
        if (n.kind === 'summary') {
          return <button key={n.id} data-flip={n.id} className={`node done summary ${n.expanded ? 'open' : ''} ${leaving ? 'leaving' : ''}`} style={{ left: n.x, top: n.y, height: n.h, width: n.w }} onClick={() => toggleDone(n.parentKey!)}
            title={n.expanded ? 'Hide the finished sub-agents' : 'Show every finished sub-agent'} aria-expanded={!!n.expanded}>
            <div className="t"><span className="tnm">{n.expanded ? `▴ Hide ${n.count} finished` : `▾ Show ${n.count} finished`}</span></div><div className="s">{n.expanded ? 'collapse the list again' : 'click to see what they did'}</div></button>;
        }
        if (n.kind === 'workflow') {
          const r = n.run!;
          const ph = currentPhase(r);
          const running = r.phases.reduce((m, p) => m + p.running, 0);
          const pct = r.agents ? (r.agentsDone / r.agents) * 100 : 0;
          const label = `Workflow ${r.name} — ${ph ? `phase ${ph.index + 1} of ${r.phases.length} (${ph.title}), ` : ''}${r.agentsDone} of ${r.agents} agents done${running ? `, ${running} running` : ''}`;
          return (
            <div key={n.id} data-flip={n.id} data-sid={s.id} data-key={n.id} role="button" tabIndex={0} aria-label={label} title={runTip(r)}
              className={`node running agtile wftile ${fresh.has(n.id) && !firstRender ? 'new' : ''} ${leaving ? 'leaving' : ''}`}
              style={{ left: n.x, top: n.y, height: n.h, width: n.w, '--ti': String(tileIdx.get(n.id) ?? 0) } as React.CSSProperties}
              onClick={() => onSelect(s.id, 'main')} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(s.id, 'main'); } }}>
              <div className="tl1"><span className="tmark" aria-hidden="true">◇</span><span className="tnm">{r.name}</span><span className="ago" title={`Running for ${ago(now - r.startedAt)}`}>{duration(now - r.startedAt)}</span></div>
              <div className="tl2">{ph && <span className="tg">{ph.index + 1}/{r.phases.length} {ph.title}</span>}<span className="wfbar" aria-hidden="true"><i className="run" style={{ width: `${r.agents ? ((r.agentsDone + running) / r.agents) * 100 : 0}%` }} /><i style={{ width: `${pct}%` }} /></span><span className="prose">{r.agentsDone}/{r.agents} done{running ? ` · ${running} running` : ''}</span></div>
            </div>);
        }
        const a = n.agent!;
        const key = `${s.id}/${a.id}`;
        const st = n.root ? sessionState(s, now).dot : a.status;
        const folded = isCollapsed(s, a.id, collapsed);
        const rs = n.root ? sessionState(s, now) : null;
        const entered = rs ? trackState(states, s.id, rs.key) : false;
        const doneExit = leaving && !n.root && finished(s.id, a.id);
        const said = n.root ? (() => { const ss = sessionState(s, now); return `${ss.label} · ${stateTime(ss.key, ss.since, now)}`; })() : statusLine(s, n, now);
        return (
          <div key={n.id} data-flip={n.id} data-sid={s.id} data-key={key} data-state={rs?.key} data-enter={entered ? rs!.key : undefined} role="button" tabIndex={0} aria-label={n.compact ? `Agent · ${a.description || a.type || a.id} — ${said}` : `${n.root ? s.name : a.description || a.type || a.id} — ${said}`}
            className={`node ${n.root ? 'm-card st-' + rs!.key : a.status} ${n.root ? 'root' : ''}${n.compact ? ' agtile' : ''}${n.compact && ((n.visibleChildren ?? 0) > 0 || (n.collapsedCount ?? 0) > 0) ? ' haskids' : ''} ${fresh.has(n.id) && !firstRender ? 'new' : ''} ${selected === key ? 'sel' : ''} ${leaving ? 'leaving' : ''}${doneExit ? ' done-exit' : ''}`}
            style={{ left: n.x, top: n.y, height: n.h, width: n.w, ...(intro && n.root ? { '--m-delay': `${staggerDelay(rootIndex.get(s.id) ?? 0)}ms` } : {}), ...(n.compact ? { '--ti': String(tileIdx.get(n.id) ?? 0) } : {}) } as React.CSSProperties}
            onClick={e => { if ((e.target as HTMLElement).closest('.collapse')) return; onSelect(s.id, a.id); }}
            onKeyDown={e => { if (e.target !== e.currentTarget) return; /* keys on the fold button are its own */ if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(s.id, a.id); } }}>
            {doneExit && !n.compact && <span className="doneok" aria-hidden="true">✓</span>}
            {n.root && <Trace values={traces.get(s.id) ?? []} max={traceMax} mode={traceMode(rs!.key)} t={now} />}
            {!n.root && !n.compact && n.doneCount ? <span className="donebadge" title={`${n.doneCount} finished sub-agent${n.doneCount === 1 ? '' : 's'} — open the session to see them`}>✓ {n.doneCount} done</span> : null}
            {n.root ? (() => {
              const ss = sessionState(s, now);
              const ctx = s.contextPct !== undefined ? Math.round(s.contextPct) : null;
              const counts = subAgentCounts(s.agents);
              // "Running" counts what really runs; while none does, every unfinished one is counted as "Unfinished"
              const running = counts.open;
              // "running" only while one of them really runs; quiet or stopped ones (no response, closed) are "unfinished"
              const busy = s.status !== 'ended' && s.agents.some(x => x.id !== 'main' && (x.status === 'running' || x.status === 'waiting'));
              const openWord = busy || !running ? 'running' : 'unfinished';
              const hasSubs = s.agents.some(x => x.id !== 'main');
              return <>
                <div className="t">{(() => { const t = cardTitle(s.name); return <span className="tnm" title={t !== s.name.trim().replace(/\s+/g, ' ') ? s.name : undefined}>{t}</span>; })()}{(s.kind === 'bg' || s.remoteUrl || s.branches?.length || s.forkOf || (a.model ?? s.model)) && <span className="tbadges">{s.kind === 'bg' && <span className="bgbadge" title="Background session (claude agents)">BG</span>}<RemoteBadge url={s.remoteUrl} /><BranchChip branches={s.branches} />{s.forkOf && !s.branches?.length && <ForkBadge of={sessions.find(x => x.id === s.forkOf)?.name ?? s.forkOf.slice(0, 8)} />}<ModelBadge model={a.model ?? s.model} fast={a.fast ?? s.fast} effort={(s.status !== 'ended' && s.statusline?.effort) || a.effort /* the live /effort first; a Closed card keeps the one it ran with */} /></span>}</div>
                <div className="rmeta">{(() => { const stuck = ss.key === 'working' ? alerts.find(x => x.kind === 'stuck' && x.sessionId === s.id && !x.agentId) : undefined;
                  if (s.compacting) return <span className="spill working compacting" title="Claude Code is compacting the conversation (summarising it to free the context)"><span className="lbl">Compacting…</span></span>;
                  return stuck
                    ? <span className="spill stuck" title={`Working, but nothing new for ${duration(now - stuck.since)} — it may be stuck (threshold in Settings → Notifications)`}><span className="lbl">No output</span><span className="tm">· {duration(now - stuck.since)}</span></span>
                    : <span className={`spill ${ss.key}`} title={`${ss.label} · ${stateTime(ss.key, ss.since, now)}${ss.key === 'turn' && s.lastTurn ? ` · the last turn took ${ago(s.lastTurn.ms)}` : ''}`}><span className="lbl">{ss.key === 'approval' && s.permissionAsk ? ss.label.split(' · ')[0] /* the permission line under it says the rest */ : ss.label}</span><span className="tm">· {ss.key === 'closed' ? stateTime(ss.key, ss.since, now) : duration(now - ss.since) /* whole minutes after the first: no ticking seconds */}</span></span>; })()}<PermBadge mode={s.permissionMode} />{(() => { const sl = schedulesLine(s.schedules, now); return sl ? <span className="rsch" role="img" aria-label={`Scheduled: ${sl.text}`} title={schedulesTip(s.schedules!, now)}>{sl.chip}</span> : null; })()}{cardRuns(s.workflows, now).filter(r => r.status !== 'running' /* a running run is its own tile */).slice(0, 2).map(r => { const c = runChip(r);
                  // the name gives way, the ✓ / ✕ stays in sight
                  return <span key={r.id} className={`rsch rwf ${r.status}`} role="img" aria-label={c.label} title={runTip(r)}>◇ <span className="rwn">{r.name}</span> {r.status === 'completed' ? '✓' : '✕'}</span>; })}{s.branch ? <span className="mono rbr" title={s.branch}>⎇ {s.branch}</span> : null}{(s.status === 'ended' ? [] : cardBits(s.statusline, now)).map(b => <span key={b.text} className="slb" title={b.tip ?? b.text}>{b.text}</span>)}{s.conflicts?.length ? (() => { const other = sessions.find(x => x.id === s.conflicts![0].with[0])?.name ?? s.conflicts![0].with[0].slice(0, 8);
                  return <span className="conflict" title={`Also edited lately by another open session — they may overwrite each other:\n${s.conflicts!.map(c => `${shortPath(c.file)} — with ${c.with.map(w => sessions.find(x => x.id === w)?.name ?? w.slice(0, 8)).join(', ')}`).join('\n')}`}>⚠ same file as {other}</span>; })() : null}{s.source !== 'cli' && <span className="tsrc">{s.source.toUpperCase()}</span> /* CLI is the usual: only another source is news */}</div>
                {/* only a job's question belongs on the card; its running commentary does not */}
                {s.job?.state === 'blocked' && (s.job.needs || s.job.detail) && <div className="rjob j-blocked" title={`${s.job.needs ?? s.job.detail}${s.job.suggestedReply ? ` — suggested reply: ${s.job.suggestedReply}` : ''}`}>❓ {s.job.needs ?? s.job.detail}{s.job.suggestedReply && <span className="rsug">suggested: {s.job.suggestedReply}</span>}</div>}
                {(a.last || !s.job || s.recap) && (() => {
                  const quiet = rs!.key === 'turn' || rs!.key === 'inactive' || rs!.key === 'closed';
                  // Claude Code is compacting: a running bar until it is done (the hook says when it starts and ends)
                  if (s.compacting) return <div className="rnow compacting" title="Claude Code is compacting the conversation — summarising it to free the context"><span className="lastact">Compacting conversation…</span><i className="cbar" aria-hidden="true" /></div>;
                  // the local hook: what the permission prompt asks, or why the turn failed — said in Claude Code's words
                  if (rs!.key === 'approval' && s.permissionAsk?.tool === 'AskUserQuestion') return <div className="rnow ask" title={`Claude asks you${s.permissionAsk.target ? `: ${s.permissionAsk.target}` : ''}`}><span className="lastact">{s.permissionAsk.target ? `Asks: ${s.permissionAsk.target}` : 'Claude asks you something'}</span></div>;
                  if (rs!.key === 'approval' && s.permissionAsk) return <div className="rnow ask" title={`Claude needs your permission to use ${s.permissionAsk.tool}${s.permissionAsk.target ? ` — ${s.permissionAsk.target}` : ''}`}><ToolIcon tool={s.permissionAsk.tool} target={s.permissionAsk.target} /><span className="lastact">{/* the command first: the pill says "Approval needed", the tooltip the whole sentence */}{s.permissionAsk.target ? <>{s.permissionAsk.tool}: <span className="mono">{s.permissionAsk.target}</span></> : `Allow ${s.permissionAsk.tool}?`}</span></div>;
                  if (s.failure && rs!.key !== 'working') return <div className="rnow fail" title={s.failure.details ?? failureText(s.failure.error)}><span aria-hidden="true">✗</span><span className="lastact">{failureText(s.failure.error)}{s.failure.details ? ` — ${s.failure.details}` : ''}</span></div>;
                  // a finished session: Claude Code's own recap says more than its last command; the pill already has the time
                  if (quiet && s.recap) return <div className="rnow recapline" title={s.recap.text}><span className="rcp" aria-hidden="true">↺</span><span className="lastact">{s.recap.text.replace(/\s+/g, ' ')}</span></div>;
                  const mn = mainNow(s);
                  return <div className="rnow" title={mn.full ?? mn.text}>{mn.last ? <ToolIcon tool={mn.last.tool} target={mn.last.target} ts={mn.last.ts} live={st === 'running'} /> : null}<TickerText className="lastact" text={mn.text || idleText(s)} /><span className="ago">{mn.last && !quiet ? ago(now - mn.last.ts) : ''}</span></div>; })()}
                {(() => { const tp = cardTips.get(s.id); if (!tp) return null;
                  return <button type="button" className={`tipline${tp.level === 'urgent' ? ' urgent' : ''}`} title={`${tp.title}\n${tp.why}\nOpen the tip`}
                    onClick={e => { e.stopPropagation(); onTip?.(tp); }} onKeyDown={e => e.stopPropagation()}><span className="tl-i" aria-hidden="true">💡</span><span className="tl-t">{tp.title}</span></button>; })()}
                <div className="rk">
                  {/* a closed session runs nothing: its sub-agents that never finished are "unfinished", not "running" */}
                  {/* a session that never started a sub-agent has no "0 Running / 0 Done" */}
                  {hasSubs && <span title={s.status === 'ended' ? (running ? `Sub-agents that never finished — the session closed while they ran: ${counts.breakdown}` : 'No unfinished sub-agents') : running ? `Sub-agents not finished yet, at any depth: ${counts.breakdown}` : 'No sub-agents running'}><b className={busy ? 'live' : ''}>{busy ? counts.active : running}</b><i>{s.status === 'ended' ? 'Unfinished' : sentence(openWord)}</i></span>}
                  {hasSubs && <span title="Finished sub-agents at any depth — open the session to see what they did"><b>{counts.done}</b><i>Done</i></span>}
                  <span title={tokTitle(s)}><Num value={s.tokens} format={ktok} delta={tokDelta} /><i>Tokens</i></span>
                  {showCost && <span title={`Whole session, since ${fmtDay(s.startedAt)} — not today only. ${cw.tip} Most of it is usually cache reads (the conversation re-read every turn), which the token count leaves out — open the session to see where the cost goes.`}><Num value={s.costUsd} format={usd} delta={usdDelta} /><i>Total</i></span>}
                  {(() => { // like Claude Code: "Context low" / "Context full · /compact"; right after a compaction the old % is gone
                    const h = contextHint(s, now);
                    // compacting: a loading bar that runs until Claude Code is done (and, when busy, until the new size is known)
                    if (s.compacting) return <span className="rctx compact" title="Claude Code is compacting the conversation — summarising it to free the context"><span className="rcol"><b>Compacting</b><i className="cload run" aria-hidden="true" /></span></span>;
                    if (h?.tone === 'compact') return <span className="rctx compact" title={h.title}><span className="rcol"><b>{h.value}</b><i>{sentence(h.label)}</i><i className={`cload${s.status === 'running' ? ' run' : ''}`} aria-hidden="true" /></span></span>;
                    if (ctx === null) return null;
                    // Claude Code counts to its auto-compact point, not the whole window: "27% until auto-compact"
                    if (s.contextLeftPct !== undefined && h?.tone !== 'full') {
                      const left = Math.max(0, Math.round(s.contextLeftPct));
                      const tone = left <= 20 ? 'low' : '';
                      return <span className={`rctx ${tone}`} title={`${left}% until auto-compact (Claude Code compacts the conversation there) · ${ctx}% of the context window used`}><CtxRing pct={left} tone={tone} />{/* the ring shows what is left, like the number */}<span className="rcol"><Num value={left} format={pctText} /><i>Context left</i></span></span>;
                    }
                    return <span className={`rctx ${h?.tone ?? ''}`} title={h?.title ?? 'Context window used'}><CtxRing pct={ctx} tone={h?.tone ?? (ctx >= 80 ? 'hot' : '')} /><span className="rcol"><Num value={ctx} format={pctText} /><i>{sentence(h?.label ?? 'ctx')}</i></span></span>;
                  })()}
                </div>
              </>;
            })() : n.compact ? <>
              {/* a small tile: the agent mark, its task, how long; then its type and what it does right now */}
              <div className="tl1" title={`${a.type} · ${a.task || a.description || a.type} · ${ktok(a.tokens)} tokens · ${a.toolCalls} tool calls`}><span className="tmark" aria-hidden="true"><span className="cspin" /></span><span className="tnm">{a.description || a.type || a.id}</span>{n.doneCount ? <span className="tdone" title={`${n.doneCount} finished sub-agent${n.doneCount === 1 ? '' : 's'} — open the session to see them`}>✓ {n.doneCount}</span> : null /* a tile clips and sits 8px from the next: no floating badge */}{(a.status === 'running' || a.status === 'waiting') && <span className="ago" title={`Running for ${ago(now - a.startedAt)}`}>{duration(now - a.startedAt)}</span>}
                {a.status === 'stale' && (() => { const q = now - (a.last?.ts ?? s.lastEventAt); return <span className="ago" title={`No events for ${ago(q)}`}>{duration(q)}</span>; })()}</div>
              <div className="tl2">{tileType(a.type) && <span className="tg" title={`Agent type: ${a.type}`}>{tileType(a.type)}</span>}{/* every tile names its model, the session's own too */}<ModelBadge model={a.model} fast={a.fast} effort={a.effort} />{a.status !== 'done' && a.last && <ToolIcon tool={a.last.tool} target={a.last.target} ts={a.last.ts} live={a.status === 'running'} />}{(() => { const st = alerts.find(x => x.kind === 'stuck' && x.sessionId === s.id && x.agentId === a.id); return st ? <span className="prose stuckt" title="Working, but nothing new — it may be stuck">No output · {duration(now - st.since)}</span> : (() => { const line = statusLine(s, n, now);
                // the tool's icon stands right before the line: "Read · a.ts" reads "a.ts" next to it (the tooltip keeps the whole line)
                // a silent one: its time is on the top line, so the words fit here
                const shown = a.status === 'stale' ? 'no response' : a.status !== 'done' && a.last && line.startsWith(`${a.last.tool} · `) ? line.slice(a.last.tool.length + 3) : line;
                return <span className="prose" title={line}>{shown}</span>; })(); })()}</div>
            </> : <>
              <div className="t" title={`${a.type} · ${ktok(a.tokens)} tokens · ${a.toolCalls} tool calls`}><span className="tnm">{a.description || a.type || a.id}</span><ModelBadge model={a.model} fast={a.fast} effort={a.effort} /></div>
              <div className="s mono">{a.status !== 'done' && a.last && <ToolIcon tool={a.last.tool} target={a.last.target} ts={a.last.ts} live={a.status === 'running'} />}{(() => { const st = alerts.find(x => x.kind === 'stuck' && x.sessionId === s.id && x.agentId === a.id); return st ? <span className="prose stuckt" title="Working, but nothing new — it may be stuck">No output · {duration(now - st.since)}</span> : null; })() ?? (a.status === 'running' && a.last ? <TickerText text={statusLine(s, n, now)} /> : <span className="prose">{statusLine(s, n, now)}</span>)}
                {(a.status === 'running' || a.status === 'waiting') && <span className="ago" title="Running for">{ago(now - a.startedAt)}</span>}</div>
              <div className="ak"><span className="tg" title={`Agent type: ${a.type}`}>{a.type}</span>
                <span title="Tool calls">{a.toolCalls} {a.toolCalls === 1 ? 'call' : 'calls'}</span>
                <span title="New tokens: input + output + cache writes">{ktok(a.tokens)} tok</span>
                <ToolChips skills={a.skills} mcp={a.mcpServers} max={1} /></div>
            </>}
            {n.root ? (s.skills?.length || s.mcpServers?.length ? <div className="ruses"><ToolChips skills={s.skills} mcp={s.mcpServers} max={Infinity} /></div> : null) : null}
            {((n.visibleChildren ?? 0) > 0 || (n.collapsedCount ?? 0) > 0) && (
              <button className={`collapse ${folded ? 'closed' : ''}`} onClick={() => toggle(key)} aria-expanded={!folded}
                aria-label={(() => { const k = folded ? n.collapsedCount ?? a.children : n.visibleChildren ?? 0; const of = `sub-agent${k === 1 ? '' : 's'} of ${n.root ? s.name : a.description || a.type || a.id}`; return folded ? `+${k} hidden ${of} — show` : `Hide ${k} ${of}`; })()}
                title={folded ? (s.status === 'ended' && n.root ? 'Show the sub-agents that were still running when the session closed' : 'Show the hidden sub-agents') : 'Hide the sub-agents'}>
                {folded ? `+${n.collapsedCount ?? a.children}` : `Hide ${n.visibleChildren}`}<span className="ch">▼</span>
              </button>
            )}
          </div>
        );
      })}
    </div>
    {moreText && <button type="button" className={`gmore${below!.needs ? ' attn' : ''}`} onClick={toNext} aria-label={`Scroll to the next session below (${moreText.slice(2)})`}>{moreText}</button>}
    </>
  );
}
