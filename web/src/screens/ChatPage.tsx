import { useEffect, useMemo, useRef, useState } from 'react';
import '../styles/chat.css';
import { detectPlan, type AvEvent, type LiveSession, type PlanId, type Settings } from '@av/shared';
import { api } from '../api';
import { useLive } from '../useLive';
import { CostVisibleContext, PerTokenContext, planDisplay } from '../plan';
import { sessionState } from '../sessionStatus';
import { agoShort, stateTime } from '../format';
import { useTick } from '../useTick';
import { Md } from '../components/Markdown';
import { Icon } from '../components/icons';
import { SessionChat, useChatModels, useChatStatus } from '../components/SessionChat';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { blankAnswer, ChatEdit, editRow, FILE_TOOLS } from '../components/AgentJournal';
import { applyTheme } from '../App';

/** How much of the conversation the standalone chat shows above the box. */
const RECENT = 30;

/**
 * `#/chat/<sessionId>`: one session's chat in a browser window of its own —
 * the session's name and status, its recent conversation and the chat box. No app header or tabs.
 */
export function ChatPage({ id, session, loaded, events }: { id: string; session: LiveSession | undefined; loaded: boolean; events: AvEvent[] }) {
  const status = useChatStatus(!!session);
  const models = useChatModels(!!session);
  const now = useTick(1000);
  const [hist, setHist] = useState<AvEvent[]>([]);
  useEffect(() => {
    let on = true;
    void api.events({ sessionId: id, agentId: 'main', limit: 200 }).then(e => { if (on && Array.isArray(e)) setHist(e); }).catch(() => {});
    return () => { on = false; };
  }, [id]);
  useEffect(() => { document.title = session ? `Chat · ${session.name}` : 'Chat · Agent Monitor'; }, [session?.name]);
  // the conversation includes the dashboard chat branches folded into this card
  const ids = useMemo(() => new Set([id, ...(session?.branches ?? []).map(b => b.id)]), [id, session?.branches]);
  const conv = useMemo(() => {
    const seen = new Set<string>(); const out: AvEvent[] = [];
    // the stored history comes from the server already scoped to this conversation (a fork you made: the original's
    // lines up to the fork too); only the live feed, which carries every session, is filtered here
    const fromHist = new Set(hist.map(e => e.id));
    for (const e of [...events, ...hist]) {
      const edit = e.kind === 'tool_call' && FILE_TOOLS.has(e.tool ?? '') && !!e.target; // file edits show as in the terminal
      if (seen.has(e.id) || (!ids.has(e.sessionId) && !fromHist.has(e.id)) || e.agentId !== 'main' || (e.kind !== 'prompt' && e.kind !== 'narration' && !edit) || (e.kind === 'narration' && blankAnswer(e))) continue;
      seen.add(e.id); out.push(e);
    }
    return out.sort((a, b) => a.ts - b.ts).slice(-RECENT);
  }, [events, hist, ids]);
  const results = useMemo(() => { const m = new Map<string, AvEvent>(); for (const e of [...hist, ...events]) if (e.kind === 'tool_result' && e.callId) m.set(e.callId, e); return m; }, [events, hist]);
  // like a chat: the newest message is in view (on open and when a new one arrives)
  const convBox = useRef<HTMLDivElement>(null);
  const lastId = conv[conv.length - 1]?.id;
  useEffect(() => { const el = convBox.current; if (el) el.scrollTop = el.scrollHeight; }, [lastId, !!session]);

  if (!session) return <div className="chatpage"><div className="cp-empty">{loaded ? <>This session is not in the dashboard any more (removed, or past the retention window).<br /><a href="/#/graph">Open the dashboard</a></> : 'Loading…'}</div></div>;
  const st = sessionState(session, now);
  return (
    <div className="chatpage">
      <div className="cp-h">
        <Icon name="chat" className="ti cw-i" />
        <h1 title={session.name}>{session.name}</h1>
        <span className={`spill ${st.key}`} title={`${st.label} · ${stateTime(st.key, st.since, now)}`}><i />{st.label}</span>
        <a className="cp-back" href="/#/graph" target="agents-view">Agent Monitor</a>
      </div>
      <div className="cp-conv" ref={convBox} aria-label="Recent conversation">
        {conv.length === 0 ? <small className="cp-none">No conversation to show yet.</small>
          : conv.map(e => (
            <div key={e.id} className="turn">
              {e.kind === 'tool_call' ? <ChatEdit row={editRow(e, e.callId ? results.get(e.callId) : undefined)} />
                : e.kind === 'prompt' ? <div className="me" title={agoShort(now - e.ts)}>{e.target}</div>
                : e.tool === 'ApiError' ? <div className="cfail" title="Claude Code could not get a reply: an error, not an answer"><span aria-hidden="true">⚠</span><span>{e.snippet}</span></div>
                : <div className="bot"><Md text={e.snippet ?? ''} /></div>}
            </div>))}
      </div>
      <ErrorBoundary label="chat"><SessionChat session={session} status={status} models={models} /></ErrorBoundary>
    </div>
  );
}

/** The route: live data, the theme and the plan's cost wording, then the page. */
export function ChatRoute({ id }: { id: string }) {
  const live = useLive();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [detected, setDetected] = useState<PlanId | null>(null);
  useEffect(() => {
    void api.getSettings().then(s => { setSettings(s); applyTheme(s.theme); }).catch(() => {});
    void api.get<{ plan: { tier: string | null; seat: string | null } | null }>('/api/account').then(a => setDetected(detectPlan(a.plan?.tier ?? null, a.plan?.seat ?? null))).catch(() => {});
  }, []);
  const plan = settings ? planDisplay(settings, detected) : { perToken: false, showCost: false };
  const session = live.snapshot?.sessions.find(s => s.id === id);
  return (
    <PerTokenContext.Provider value={plan.perToken}><CostVisibleContext.Provider value={plan.showCost}>
      <ChatPage id={id} session={session} loaded={!!live.snapshot} events={live.events} />
    </CostVisibleContext.Provider></PerTokenContext.Provider>
  );
}
