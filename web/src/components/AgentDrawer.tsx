import { WorkflowRuns } from './WorkflowRuns';
import { askRemote } from '../newSessionEvent';
import { copyText } from '../clipboard';
import { Md } from './Markdown';
import { useEscape } from '../escStack';
import { agoShort, compactNote, contextHint, duration, fmtWhen, stateTime, tokTitle } from '../format';
import { useSessionNames } from '../sessionName';
import { BRANCH_EMPTY, ModelBadge, PermBadge, branchEmpty } from './ModelBadge';
import { statuslineBits } from '../statusline';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const clampW = (w: number) => Math.round(Math.max(340, Math.min(window.innerWidth - 240, w)));
/** The panel always opens at this width (about 42% of the window, 520–760 px: room for the chat); a drag only lasts until it is closed. */
const defaultW = () => clampW(Math.max(520, Math.min(760, window.innerWidth * 0.42)));
const savedW = () => { try { localStorage.removeItem('av-drawer-w'); } catch { /* ignore */ } return defaultW(); };
import type { AvEvent, LiveAgent, LiveSession, ScheduleInfo } from '@av/shared';
import { nextRun, nextText, scheduleWhat } from '../schedule';
import { StatusDot } from './StatusDot';
import { ToolChips } from './ToolChips';
import { dotFor, sessionState } from '../sessionStatus';
import { ago, failureText, ktok, usd } from '../format';
import { useCostVisible } from '../plan';
import { AgentJournal, buildJournal, isWorkRow, journalToMarkdown } from './AgentJournal';

type PanelTab = 'chat' | 'details' | 'activity';
import { download } from '../download';
import { useTick } from '../useTick';
import { attachCommand, resumeCommand } from '../resume';
import { SessionChat, useChatModels, useChatStatus } from './SessionChat';
import { openChatWindow, useChatWindows } from '../chatDock';
import { FileChanges } from './FileChanges';
import { SidePanel } from './SidePanel';
import { Icon } from './icons';
import { api } from '../api';
import { TipCard, type TipAct } from './TipCard';
import { CopyButton } from './CopyButton';
import { olderNote, useInstalledClaudeCode } from './ClaudeCodeUpdate';
import type { Tip } from '@av/shared';
import { StopSession } from './StopSession';
import { PromptAnswer } from './PromptAnswer';

/** what a not-finished sub-agent is doing, in the panel's list */
const SUB_STATE: Record<string, string> = { running: 'running', waiting: 'waiting', stale: 'no response', ended: 'unfinished', idle: 'idle' };

interface Props {
  session: LiveSession; agent: LiveAgent; liveEvents: AvEvent[];
  loadEvents: (q: { sessionId: string; agentId: string; limit: number }) => Promise<AvEvent[]>;
  onClose: () => void; closing?: boolean; onOpenAgent?: (agentId: string) => void; highlightId?: string;
  /** smart tips of this session (Details shows them first) and what they do */
  tips?: Tip[]; onTipAct?: TipAct; onTipMute?: (rule: string) => void; onTipAsk?: (tip: Tip) => void; tipAskDisabled?: (tip: Tip) => string | undefined;
  /** open on this tab (a tip opens Details; Ask Claude opens Chat) */
  pane?: PanelTab;
  /** Ask Claude: a prompt for the chat box, never sent by itself */
  draft?: { id: string; text: string; onSent?: () => void };
  /** 'page': fills its place on the Chats screen (no Close, no resize, the page is not docked, Esc only steps back from a sub-agent) */
  layout?: 'panel' | 'page';
  /** page layout: the side panel (Details, Changes, Tasks, Plan, Pull requests, Links, Terminal) is open next to the chat; Details is not a tab then */
  side?: boolean;
  /** page layout, narrow window: the side panel slides out over the chat instead of taking a column */
  sideOver?: boolean;
  /** page layout: extra buttons in the header (the Chats screen's Details toggle) */
  actions?: React.ReactNode;
  /** the side panel: open this session on the Chats screen (replying happens there) */
  onReply?: (sessionId: string) => void;
  /** page layout: open / close the side panel (a button in the header, and the panel's own close) */
  onToggleSide?: () => void;
}

/** a prompt as the transcript and the chat box both know it: spaces folded, the transcript's "[Image]" mark for pictures dropped */
export const promptKey = (t: string) => t.replace(/^\[Image(?: ×\d+)?\] /, '').replace(/\s+/g, ' ').trim().slice(0, 190);
/** is a message sent from the chat already in the transcript? The same words sent then; a /command shows under
 *  Claude Code's own name (/cost is written as /usage), so any command since it was sent counts */
export function seenIn(rows: { type: string; ts: number; text?: string }[], msg: string, at: number): boolean {
  const cmd = /^\/[A-Za-z0-9:_.-]+(\s|$)/.test(msg.trim());
  return rows.some(r => r.type === 'prompt' && r.ts >= at - 120_000 && (cmd ? (r.text ?? '').startsWith('/') : promptKey(r.text ?? '') === promptKey(msg)));
}

/** how long the side panel's slide-out runs (sidepanel.css) */
const SIDE_OUT_MS = 200;

export function AgentDrawer({ session, agent, liveEvents, loadEvents, onClose, closing, onOpenAgent, highlightId, tips, onTipAct, onTipMute, onTipAsk, tipAskDisabled, pane, draft, layout = 'panel', side = false, sideOver = false, actions, onReply, onToggleSide }: Props) {
  // a session still on an older Claude Code than the installed one (it uses the new one once restarted)
  const ccInstalled = useInstalledClaudeCode(!!session.ccVersion && session.status !== 'ended');
  const oldCc = olderNote(session, ccInstalled);
  const page = layout === 'page';
  const Root = page ? 'section' : 'aside';
  if (!page) side = false;
  const [hist, setHist] = useState<AvEvent[]>([]);
  // on Chats the conversation is the page itself: Details, Activity and Terminal live in the side panel
  const pageMain = page && agent.id === 'main';
  const sideOpen = side && pageMain;
  // the panel stays mounted for its slide-out after it is closed
  const [sideShown, setSideShown] = useState(sideOpen);
  useEffect(() => { if (sideOpen) { setSideShown(true); return; } const t = setTimeout(() => setSideShown(false), SIDE_OUT_MS); return () => clearTimeout(t); }, [sideOpen]);
  // it animates in only when you open it: not on a reload or when another chat opens with it already open
  const [opening, setOpening] = useState(false);
  const toggleBtn = useRef<HTMLButtonElement>(null);
  const toggleSide = () => {
    // closing from inside the panel hands focus back to its button (the panel's buttons are about to go)
    if (sideOpen && document.activeElement?.closest?.('.dside.sp')) toggleBtn.current?.focus();
    setOpening(!sideOpen);
    onToggleSide?.();
  };
  // the slide-over (narrow window) closes on a click outside it, like a sheet
  useEffect(() => {
    if (!sideOpen || !sideOver) return;
    const out = (e: PointerEvent) => { const t = e.target as Element | null; if (t && !t.closest?.('.dside.sp, .dpanel')) toggleSide(); };
    document.addEventListener('pointerdown', out);
    return () => document.removeEventListener('pointerdown', out);
  });
  const [width, setWidth] = useState(savedW);
  const now = useTick(1000);
  const chat = useChatStatus(agent.id === 'main');
  /** "Use again" on one of your messages: it goes back into the box */
  const [reuse, setReuse] = useState<{ id: string; text: string } | null>(null);
  // a newer Ask Claude draft wins over an older Use again
  useEffect(() => { if (draft?.id) setReuse(null); }, [draft?.id]);
  /** this conversation runs from the dashboard chat right now: its questions are answered there */
  const viaChat = !!chat && chat.available && !!chat.running?.includes(session.id);
  // docked: the page content shrinks so nothing hides behind the panel
  useEffect(() => { if (page) return; document.body.classList.add('docked'); return () => document.body.classList.remove('docked'); }, [page]);
  useEffect(() => { if (!page) document.documentElement.style.setProperty('--drawerw', `${width}px`); }, [width, page]);
  const drag = useRef<{ x: number; w: number } | null>(null);
  // a drag ends on release, and also when the browser cancels it (screenshot shortcut, window switch, OS gesture),
  // the capture is lost, the window loses focus or the panel closes: otherwise the resize cursor stays on the page
  // and the panel keeps following the mouse
  const endDrag = useCallback(() => { drag.current = null; document.body.classList.remove('dragging-x'); }, []);
  useEffect(() => { window.addEventListener('blur', endDrag); return () => { window.removeEventListener('blur', endDrag); endDrag(); }; }, [endDrag]);
  // a sub-agent that ran in a dashboard chat branch has its events under that branch's session id; the main journal includes the branches
  const evSession = agent.sessionId ?? session.id;
  const [loaded, setLoaded] = useState(false);
  useEffect(() => { let on = true; setLoaded(false); void loadEvents({ sessionId: evSession, agentId: agent.id, limit: 500 }).then(e => { if (on) { setHist(e); setLoaded(true); } }); return () => { on = false; }; }, [evSession, agent.id, loadEvents]);
  // Esc steps back like the ← link: a sub-agent returns to its parent, the session closes the panel
  useEscape(() => { if (agent.id !== 'main' && onOpenAgent) onOpenAgent(agent.parentId ?? 'main'); else onClose(); }, !page || agent.id !== 'main');
  const branchIds = (session.branches ?? []).map(b => b.id).join(' ');
  const events = useMemo(() => {
    const ids = new Set(agent.sessionId ? [agent.sessionId] : [session.id, ...branchIds.split(' ').filter(Boolean)]);
    const seen = new Set<string>(); const out: AvEvent[] = [];
    for (const e of [...liveEvents.filter(e => ids.has(e.sessionId) && e.agentId === agent.id), ...hist]) if (!seen.has(e.id)) { seen.add(e.id); out.push(e); }
    return out.sort((a, b) => b.ts - a.ts);
  }, [liveEvents, hist, session.id, agent.id, agent.sessionId, branchIds]);
  // tabs: the conversation, the session's details, the work. A conversation opens on Chat, a sub-agent on Details;
  // until you pick one the choice follows the events (they may load after the panel opens); an exact event opens Activity
  const jrows = useMemo(() => buildJournal(events, agent.sessionId ? undefined : session.id), [events, agent.sessionId, session.id]);
  // on Chats the main conversation always has its Chat (and the box): a new session, or one with only a /command, too
  const hasChat = jrows.some(r => r.type === 'prompt') || (page && agent.id === 'main');
  const [picked, setTab] = useState<PanelTab | null>(null);
  useEffect(() => { setTab(highlightId ? 'activity' : pane ?? null); }, [agent.id, highlightId, pane, draft?.id]);
  const tab0: PanelTab = picked === 'chat' && !hasChat ? 'details' : picked ?? (hasChat ? 'chat' : agent.id === 'main' ? 'activity' : 'details');
  // with the side column, Details is always in view: the tabs are only the chat and the work
  const tab: PanelTab = pageMain ? 'chat' : side && tab0 === 'details' ? (hasChat ? 'chat' : 'activity') : tab0;
  // write from the Chat tab: the box sits under the conversation (a slot outside its scroll); a chat open in its own
  // window keeps it there (one box per session). With a Chat tab the header has no Chat button (the tab is the chat);
  // without one (no conversation yet) the header's Chat button opens the chat in its own window
  // the side panel only reads the conversation: replying happens on the Chats screen (the page layout)
  const canWrite = page && agent.id === 'main' && hasChat;
  const models = useChatModels(canWrite);
  const inWindow = useChatWindows().some(w => w.id === session.id);
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  // on the Chats page the message box owns the bottom: floating nudges and the tip toast sit above it (shell.css reads this height)
  useEffect(() => {
    if (!slot || layout !== 'page' || typeof ResizeObserver === 'undefined') return;
    const root = document.documentElement;
    const ro = new ResizeObserver(() => root.style.setProperty('--av-compose-h', `${Math.round(slot.getBoundingClientRect().height)}px`));
    ro.observe(slot);
    return () => { ro.disconnect(); root.style.removeProperty('--av-compose-h'); };
  }, [slot, layout]);
  const seen = (msg: string, at: number) => seenIn(jrows, msg, at);
  // the chat opens at its newest message; every new message, step or answer takes you back down to it, even after you
  // scrolled up (between them you can read back); while you read at the end, anything that grows it keeps you there
  const chatPane = useRef<HTMLDivElement>(null);
  // pinned per conversation: every session's main agent is 'main', so the session is part of the key
  const pinKey = `${session.id}:${agent.id}`;
  const pinned = useRef<string | null>(null);
  useEffect(() => { pinned.current = pinKey; }, [pinKey]);
  const chatLen = jrows.length;
  const chatLast = jrows.at(-1)?.id;
  useEffect(() => {
    const el = chatPane.current;
    if (tab !== 'chat' || !el) return;
    pinned.current = pinKey;
    el.scrollTop = el.scrollHeight; lastTop.current = el.scrollTop;
  // a new prompt or question stands at the end of the chat: it brings you down to it, like a new message
  }, [tab, hasChat, pinKey, chatLen, chatLast, session.permissionAsk?.id, session.job?.needs]);
  // late layout (formatting, fonts, the composer's hint) grows the chat after that scroll: follow it while pinned
  useEffect(() => {
    const el = chatPane.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => { if (pinned.current === pinKey && !el.closest('[hidden]')) { el.scrollTop = el.scrollHeight; lastTop.current = el.scrollTop; } });
    for (const c of Array.from(el.children)) ro.observe(c);
    ro.observe(el);
    return () => ro.disconnect();
  }, [pinKey, hasChat]);
  // opening a step or a thought lets go too (it stays where you clicked); the next message takes you down again
  // pinned = you read at the end: scrolling up lets go, scrolling back down holds again (a click or a key does not let go)
  // only a move UP lets go: the view shrinking or the content growing under it also fires scroll events, with nobody scrolling
  const lastTop = useRef(0);
  const onChatScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget, up = el.scrollTop < lastTop.current - 1;
    lastTop.current = el.scrollTop;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 48) pinned.current = pinKey;
    else if (up) pinned.current = null;
  };
  const tabList: [PanelTab, string, number?][] = [...(hasChat ? [['chat', 'Chat', jrows.filter(r => r.type === 'prompt' || r.type === 'narration').length] as [PanelTab, string, number]] : []), ...(side ? [] : [['details', 'Details'] as [PanelTab, string]]), ['activity', 'Activity', jrows.filter(isWorkRow).length /* the same rows as its All filter */]]; // the same count as its All filter
  const parent = agent.parentId ? session.agents.find(a => a.id === agent.parentId) : undefined;
  const name = agent.id === 'main' ? session.name : agent.description || agent.id;
  // the original of a copy / the conversation this one continues, by name (as the card shows it); the id only until it is known
  const others = useSessionNames(agent.id === 'main' ? [session.forkOf, session.continuesFrom] : [], api.get);
  const otherName = (id: string) => { const n = others.get(id); return n === null ? 'a removed session' : n ?? id.slice(0, 8); };
  // every sub-agent under this one, at any depth — the same count as the session card
  const descendants = (() => { const ids = new Set([agent.id]); let grew = true; while (grew) { grew = false; for (const a of session.agents) if (a.parentId && ids.has(a.parentId) && !ids.has(a.id)) { ids.add(a.id); grew = true; } } return ids.size - 1; })();
  // what Claude waits for (a permission prompt, a question): on the Chats page it stands in the chat, after the conversation
  const askBox = agent.status === 'waiting' && agent.id === 'main' && viaChat
        // a run started from the dashboard asks its questions in the chat (Allow / Deny, a plan, Claude's own question)
        ? (page ? null : <div className="permbox"><b>Claude asks you in the chat</b><br />This run was started from the dashboard, so the question waits in Chats.{onReply && <> <button type="button" className="linkbtn" onClick={() => onReply(session.id)}>Answer in Chats</button></>}</div>)
        : agent.status === 'waiting' && (agent.id === 'main' && session.job?.state === 'blocked'
        ? <div className={`permbox${page ? ' inchat' : ''}`}><b>Waiting for your answer</b>{session.job.needs ? <span className="jq" title={session.job.needs}>“{session.job.needs}”</span> : null}{page ? null : <>{session.job.suggestedReply ? <div className="jsug"><i>Suggested reply</i> “{session.job.suggestedReply}”</div> : session.job.needs ? null : <br />}Answer it in its terminal: <code>{attachCommand(session.job.sessionId ?? session.id)}</code>{session.job.sessionId ? ' (the background copy of this session that asks)' : ''}.</>}</div>
        : (() => { // a background session has no terminal of its own: it is reached with claude attach
          const ask = agent.id === 'main' ? session.permissionAsk : undefined;
          const isQ = ask?.tool === 'AskUserQuestion'; // Claude asks you to pick: the form below shows the question itself
          let attach = ''; if (session.kind === 'bg') try { attach = attachCommand(session.id); } catch { /* odd id */ }
          const here = !!ask?.id && (ask.until ?? 0) > now;
          const formQ = isQ && here && !!ask?.questions;
          return <div className={`permbox${page ? ' inchat' : ''}`}>{formQ ? null : <><b>{isQ ? 'Claude asks you' : ask ? `Claude needs your permission to use ${ask.tool}` : 'Waiting for your permission'}</b>{ask?.target ? isQ ? <span className="jq">{ask.target}</span> : <code className="askt">{ask.target}</code> : null}</>}
            {here ? null : <><br />{attach ? <>{isQ ? 'Answer' : 'Approve or deny'} with <code>{attach}</code>.</> : isQ ? 'Switch to the terminal to answer.' : 'Switch to the terminal to approve or deny.'}</>}
            {/* a background session has no terminal: say why this one cannot be answered here, and how to go on without one */}
            {here || !attach || agent.id !== 'main' || !ask ? null : <small className="permwhy">{ask.id
              ? 'The dashboard stopped waiting for an answer to this prompt.'
              : `This prompt can be answered only in Claude Code (${ask.tool === 'Bash' || !ask.target ? 'it is too long or hides part of the action' : 'edits, MCP calls and other tools are not shown whole here'}).`} To go on from the dashboard: Stop session, then send your message again — the next prompt shows here with Allow / Deny.</small>}
            {here || agent.id !== 'main' || session.hooked !== false ? null : <small className="permwhy">It cannot be answered here: this session started before the dashboard's hook was installed (or without it), and Claude Code loads hooks only when a session starts. After this prompt, restart it so the next ones show here: <code>claude --resume {session.id}</code></small>}{agent.id === 'main' && <PromptAnswer session={session} now={now} hideWhat={!!ask?.target && !isQ} />}</div>; })());
  // filled while the body renders below, then handed to the side panel (plain locals: nothing kept between renders)
  let sideDetails: React.ReactNode = null, sideActivity: React.ReactNode = null;
  return (
    <Root role="region" className={`drawer${page ? ' page' : ''}${sideShown ? ' withside' : ''}${sideShown && sideOver ? ' sideover' : ''} ${closing ? 'closing' : ''}`} aria-label={agent.id === 'main' ? `Session ${name}` : `Agent ${name}`} style={page ? undefined : { width: width }}>
      {!page && <div className="dgrip" role="separator" aria-orientation="vertical" aria-label="Resize panel" tabIndex={0} aria-valuemin={340} aria-valuemax={Math.max(340, window.innerWidth - 240)} aria-valuenow={width} aria-valuetext={`${width} px wide`} title="Drag to resize · double-click to reset · arrow keys"
        onKeyDown={e => { if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return; e.preventDefault(); setWidth(clampW(width + (e.key === 'ArrowLeft' ? 24 : -24))); }}
        onPointerDown={e => { if (e.button !== 0) return; e.currentTarget.setPointerCapture?.(e.pointerId); drag.current = { x: e.clientX, w: width }; document.body.classList.add('dragging-x'); }}
        onPointerMove={e => { if (drag.current) { const w = clampW(drag.current.w + drag.current.x - e.clientX); setWidth(w); } }}
        onPointerUp={e => { if (!drag.current) return; const w = clampW(drag.current.w + drag.current.x - e.clientX); endDrag(); setWidth(w); }}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        onDoubleClick={() => setWidth(defaultW())} />}
      <div className="dhead">
      <div className="hd">
        {!page && <button className="x" title="Close (Esc)" aria-label="Close" onClick={onClose}>✕</button>}
        {agent.id !== 'main' && onOpenAgent && (() => { const pid = parent?.id ?? 'main'; const pname = pid === 'main' ? session.name : parent?.description || pid;
          return <button className="backbtn" onClick={() => onOpenAgent(pid)} aria-label={`Back to ${pname}`} title={`Back to ${pname}`}>← <span>{pname}</span></button>; })()}
        <h2>{agent.id !== 'main' && <StatusDot status={dotFor(session, agent, Date.now())} />}<span className="hname" title={name}>{name}</span>{agent.id === 'main' && (() => { const st = sessionState(session, Date.now()); return <span className={`spill ${st.key}`} style={{ marginLeft: 8, fontSize: 11 }}><i />{st.label.split(' · ')[0] /* what it asks is in the box below, said once */} · {stateTime(st.key, st.since, now)}</span>; })()}</h2>
        {(actions || agent.id === 'main') && <div className="dacts">{agent.id === 'main' && !pageMain && <TermButton session={session} viaChat={viaChat} />}{agent.id === 'main' && !viaChat && chat?.available && !chat.outdated && <StopSession session={session} />}
          {pageMain && onToggleSide && <button ref={toggleBtn} type="button" className={`btn dpanel${sideOpen ? ' on' : ''}`} aria-label="Side panel" aria-pressed={sideOpen} aria-controls={sideShown ? 'av-side-panel' : undefined} title={sideOpen ? 'Close the side panel (P)' : 'Side panel: details, activity, changes and more (P)'} onClick={toggleSide}><Icon name="panel" /></button>}
          {agent.id === 'main' && !page && onReply && <button type="button" className="btn" onClick={() => onReply(session.id)} title="Talk to this session on the Chats screen">Open in Chats</button>}{actions}</div>}
        {agent.id === 'main' && session.hasConversation === false && <NoConversation session={session} />}
        <div className="sub">{/* in Chats the message box shows and sets the model and mode: no second copy up here */}{!page && <ModelBadge model={agent.model} fast={agent.fast} effort={agent.effort} />}{agent.id === 'main' && !page && <PermBadge mode={session.permissionMode} />}{agent.id === 'main' && statuslineBits(session.statusline, now).map(b => b.href
          ? <a key={b.text} className="slbit" href={b.href} target="_blank" rel="noreferrer noopener" title={b.tip}>{b.text}</a>
          : <span key={b.text} className="slbit" title={b.tip}>{b.text}</span>)}{agent.id === 'main' && session.remoteUrl ? <button type="button" className="bgbadge rcbadge rcbtn" title="Remote Control on — show the link and QR code" onClick={() => askRemote(session.id)}>● Remote</button> : null}{agent.id === 'main' && oldCc ? <span className="forkbadge ccold" title={oldCc.tip}>{oldCc.text}</span> : null}{agent.id === 'main' && session.forkOf ? <span className="forkbadge" title={`Fork made by the dashboard chat, of session ${session.forkOf}`}>⑂ fork of {otherName(session.forkOf)}</span> : null}{agent.id === 'main' && session.continuesFrom && !session.forkOf && others.get(session.continuesFrom) !== session.name ? <span className="forkbadge" title={`Same conversation, continued under a new id (for example after it was moved to the background). The old entry (${session.continuesFrom}) is hidden.`}>↪ continues {otherName(session.continuesFrom)}</span> : null}{agent.id === 'main'
          ? (session.branch && !page ? <span className="mono"> ⎇ {session.branch}</span> : null) /* in Chats it is in the message box */
          : <> {agent.type} · in {session.name}{agent.sessionId && agent.sessionId !== session.id ? <> <span className="forkbadge" title={`Ran in a dashboard chat branch of this conversation (session ${agent.sessionId})`}>⑂ chat</span></> : null}{parent && parent.id !== 'main' ? ` · child of ${parent.description || parent.id}` : ''}</>}</div>
      </div>
      {page && agent.id === 'main' ? null : askBox}
      {agent.id === 'main' && session.failure && <div className="permbox failbox"><b>{failureText(session.failure.error)}</b>{session.failure.details ? <><br />{session.failure.details}</> : null}</div>}
      {/* Ask Claude: a prompt that cannot go into the chat here is never dropped silently */}
      {draft && agent.id === 'main' && (inWindow || (loaded && !hasChat)) && <div className="ddraft" role="status">
        <span>{inWindow ? 'This chat is open in its own window: paste the prompt there.' : 'This session has no chat to continue here yet: copy the prompt and paste it into Claude Code.'}</span>
        <div className="tc-act"><code className="tc-code prompt">{draft.text}</code><CopyButton text={draft.text} label="Copy prompt" /></div>
      </div>}
      {!pageMain && <div className="dtabs" role="tablist" aria-label="Panel">
        {tabList.map(([k, label, n]) => <button key={k} type="button" role="tab" id={`dtab-${k}`} aria-controls={`dpane-${k}`} aria-selected={tab === k} tabIndex={tab === k ? 0 : -1}
          onClick={() => setTab(k)} onKeyDown={e => { const i = tabList.findIndex(t => t[0] === k), d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
            if (!d) return; e.preventDefault(); const nk = tabList[(i + d + tabList.length) % tabList.length][0]; setTab(nk); document.getElementById(`dtab-${nk}`)?.focus(); }}>
          {label}{n !== undefined && !page && <span className="n">{n}</span>}</button>)}
      </div>}
      </div>
      {(() => {
      const chatPaneEl = <>
      {hasChat && <div className="dpane dchat" role="tabpanel" id="dpane-chat" aria-labelledby="dtab-chat" hidden={tab !== 'chat'}>
        <div ref={chatPane} className="dscroll" onScroll={onChatScroll} onClickCapture={e => { if ((e.target as HTMLElement).closest?.('button[aria-expanded]')) pinned.current = null; }}>
          <AgentJournal view="chat" events={events} homeSessionId={agent.sessionId ? undefined : session.id} forked={!!session.forkOwn} working={agent.id === 'main' ? session.status === 'running' : agent.status === 'running'} {...(agent.id === 'main' && session.turnOutputTokens ? { turnTokens: session.turnOutputTokens } : {})} onReuse={canWrite && !inWindow ? text => setReuse({ id: `reuse:${Date.now()}`, text }) : undefined} />
          {page && agent.id === 'main' ? askBox : null}
          {canWrite && !inWindow && <SessionChat docked focusOnOpen={page} composeInto={slot} seen={seen} draft={reuse ?? draft} session={session} status={chat} models={models} />}
        </div>
        {!page && agent.id === 'main' && onReply && <div className="dcompose dreply"><button type="button" className="btn pri" onClick={() => onReply(session.id)}>Reply in Chats →</button></div>}
        {canWrite && <div className="dcompose" ref={setSlot}>
          {inWindow && <div className="dc-win" role="status"><span>This chat is open in its own window.</span><button type="button" className="btn" onClick={() => openChatWindow(session.id)}>Show it</button></div>}
        </div>}
      </div>}
      </>;
      const details = <>
      <div className="stats">
        {(() => { // a woken sub-agent is running again; anything left in a closed session stopped when it closed
          const end = agent.status === 'running' ? undefined : agent.endedAt ?? (session.status === 'ended' ? session.lastEventAt : undefined);
          return <div><b className="mono">{ago(Math.max(0, (end ?? now) - agent.startedAt))}</b><i>{end ? (agent.id === 'main' || !agent.endedAt ? 'Duration' : 'Took') : 'Elapsed'}</i></div>; })()}
        {agent.id === 'main'
          ? <div title={tokTitle(session) + `\nmain conversation ${ktok(agent.tokens)} · sub-agents ${ktok(Math.max(0, session.tokens - agent.tokens))}`}><b className="mono">{ktok(session.tokens)}</b><i>Tokens</i></div>
          : <div title="New tokens: input + output + cache writes"><b className="mono">{ktok(agent.tokens)}</b><i>Tokens</i></div>}
        <div><b className="mono">{agent.toolCalls}</b><i>Tool calls</i></div>
        <div title={`All levels (${agent.children} direct)`}><b className="mono">{descendants}</b><i>Sub-agents</i></div>
      </div>
      {agent.id === 'main' && (() => { // one small line: a full / low context (as Claude Code warns) and the latest compaction
        const h = contextHint(session, now), note = compactNote(session, now);
        if (!note && (!h || h.tone === 'compact')) return null;
        const pending = h?.tone === 'compact';
        return <div className="ctxline" title={h?.title}>
          {h && !pending && <><span className={`ctxtag ${h.tone}`}>{h.text}</span><span className="mono">{Math.round(session.contextPct ?? 0)}% used</span></>}
          {note && <span className="ctxnote">{note}{pending ? ' — the context size shows after the next request' : ''}</span>}
        </div>;
      })()}
      {/* tips after the numbers: what you came to Details for comes first */}
      {agent.id === 'main' && !!tips?.length && onTipAct && <section className="dtips" aria-label="Tips for this session">
        {tips.map(t => <TipCard key={t.key} tip={t} onAct={onTipAct} onMute={r => onTipMute?.(r)} onAsk={onTipAsk} askDisabled={tipAskDisabled?.(t)} />)}
      </section>}
      {agent.id === 'main' && <CostSplit sessionId={session.id} />}
      {agent.id === 'main' && session.branches?.length ? <ChatBranches session={session} now={now} /> : null}
      {agent.id === 'main' && session.schedules?.length ? <Schedules list={session.schedules} now={now} /> : null}
      {agent.id === 'main' && <WorkflowRuns session={session} now={now} {...(onOpenAgent ? { onOpenAgent } : {})} />}
      {agent.id === 'main' && session.recap && session.status !== 'running' && <div className="recap"><i>Recap · {agoShort(now - session.recap.ts)}</i>{session.recap.text}</div>}
      {(() => { // the main agent speaks for the whole session (its sub-agents' skills and servers too), as the card does
        const sk = agent.id === 'main' ? session.skills ?? agent.skills : agent.skills, mc = agent.id === 'main' ? session.mcpServers ?? agent.mcpServers : agent.mcpServers;
        return sk?.length || mc?.length ? <div className="jfiles" style={{ paddingTop: 8 }}><i>Working with</i><ToolChips skills={sk} mcp={mc} max={50} full /></div> : null; })()}
      {agent.id === 'main'
        ? <div className="task"><i title={session.lastPrompt ? fmtWhen(session.lastPrompt.ts, now, true) : undefined}>{session.lastPrompt ? `Last prompt · ${agoShort(now - session.lastPrompt.ts)}${session.lastTurn && session.lastTurn.ts >= session.lastPrompt.ts && session.status !== 'running' ? ` · took ${ago(session.lastTurn.ms)}` : ''}` : 'Task'}</i>{session.lastPrompt?.text || agent.task || 'Main conversation'}</div>
        : <TaskBox text={agent.task || agent.description || ''} />}
      {agent.id === 'main' && session.job?.inFlight && <div className="jobfl">{`${session.job.inFlight.tasks} task${session.job.inFlight.tasks === 1 ? '' : 's'} running${session.job.inFlight.queued ? ` · ${session.job.inFlight.queued} queued` : ''}`}</div>}
      {!side && <FileChanges sessionId={agent.sessionId ?? session.id} {...(agent.id !== 'main' ? { agentId: agent.id } : {})} />}
      {session.agents.some(a => a.parentId === agent.id) && (() => {
        // every level, like the card's Running / Done: newest direct one first, each nested one right under its parent
        const kids: { k: LiveAgent; depth: number }[] = [], seen = new Set([agent.id]);
        const walk = (id: string, depth: number) => {
          for (const k of session.agents.filter(a => a.parentId === id && !seen.has(a.id)).sort((x, y) => y.startedAt - x.startedAt)) {
            seen.add(k.id); kids.push({ k, depth }); walk(k.id, depth + 1);
          }
        };
        walk(agent.id, 1);
        const liveK = kids.filter(({ k }) => k.status !== 'done'), doneK = kids.filter(({ k }) => k.status === 'done');
        // finished ones are a flat list (their parent may be in the other list); unfinished nested ones are indented under theirs
        const item = ({ k, depth }: { k: LiveAgent; depth: number }, indent = true) => <button key={k.id} className="spawnrow" data-depth={depth} style={indent && depth > 1 ? { paddingLeft: 8 + (depth - 1) * 14 } : undefined} onClick={() => onOpenAgent?.(k.id)} title="Open this agent's journal">
          <span className={`sd ${k.status}`} /><span className="sp-n" title={k.description || k.id}>{k.description || k.id}</span><span className="sp-t" title={`Agent type: ${k.type}`}>{k.type}</span><ModelBadge model={k.model} fast={k.fast} effort={k.effort} />{k.status === 'done' ? <span className="sp-d mono">{k.endedAt ? duration(k.endedAt - k.startedAt) : 'done'}</span>
            : k.status === 'running' ? <span className="sp-d mono" title="running">{duration(Math.max(0, now - k.startedAt)) /* how long, not "running" again under "Running sub-agents" */}</span>
            : <span className="sp-d mono">{SUB_STATE[k.status] ?? k.status}</span>}</button>;
        return <div className="spawned">
          {liveK.length > 0 && (() => {
            // "Running" counts only those that really run; the quiet rest is said apart
            const act = session.status !== 'ended' ? liveK.filter(({ k }) => k.status === 'running' || k.status === 'waiting').length : 0;
            return <><i>{act ? `Running sub-agents (${act})${liveK.length > act ? ` · ${liveK.length - act} no response` : ''}` : `Unfinished sub-agents (${liveK.length})`}</i>{liveK.map(x => item(x))}</>;
          })()}
          {doneK.length > 0 && <details className="donefold"><summary>Finished sub-agents ({doneK.length})</summary>{doneK.map(x => item(x, false))}</details>}
        </div>;
      })()}
            </>;
      const activity = <>
      <div className="dscroll dpane" role="tabpanel" id="dpane-activity" aria-labelledby="dtab-activity" hidden={tab !== 'activity'}>
      <AgentJournal view="activity" highlightId={highlightId} events={events} homeSessionId={agent.sessionId ? undefined : session.id} forked={!!session.forkOwn} done={agent.status === 'done'} onExport={rows => download(`agent-${agent.id}.md`, journalToMarkdown(name, agent.task || agent.description, rows), 'text/markdown')} />
      </div>
      </>;
      const journal = <AgentJournal view="activity" highlightId={highlightId} events={events} homeSessionId={agent.sessionId ? undefined : session.id} forked={!!session.forkOwn} done={agent.status === 'done'} onExport={rows => download(`agent-${agent.id}.md`, journalToMarkdown(name, agent.task || agent.description, rows), 'text/markdown')} />;
      const detailsTab = side || pageMain ? null : <div className="dscroll dpane" role="tabpanel" id="dpane-details" aria-labelledby="dtab-details" hidden={tab !== 'details'}>{details}</div>;
      if (!page) return <>{chatPaneEl}{detailsTab}{activity}</>;
      sideDetails = details;
      sideActivity = pageMain ? journal : null;
      return <div className="dbody"><div className="dmain">{chatPaneEl}{detailsTab}{pageMain ? null : activity}</div></div>;
      })()}
      {/* the side panel runs the full height beside the header and the chat, as in Claude Desktop; it slides in and out */}
      {page && sideShown && <SidePanel session={session} agent={agent} events={events} now={now} details={sideDetails} activity={sideActivity} leaving={!sideOpen} opening={opening} focusOnOpen={opening && sideOver} resizable={!sideOver}
        onOpenAgent={onOpenAgent} changes={<FileChanges sessionId={agent.sessionId ?? session.id} defaultOpen {...(agent.id !== 'main' ? { agentId: agent.id } : {})} />} onClose={toggleSide}
        /* Ask Claude to commit / open a PR: into the chat box beside it; a panel over the chat steps aside so the box shows */
        onDraft={canWrite && !inWindow ? text => { setReuse({ id: `git@${Date.now()}`, text }); if (sideOver) toggleSide(); } : undefined} />}
    </Root>
  );
}

/** Jobs that run on their own in this session (CronCreate, /loop): the soonest first, with the prompt each run sends. */
function Schedules({ list, now }: { list: ScheduleInfo[]; now: number }) {
  const rows = list.map(j => ({ j, next: nextRun(j, now) })).sort((a, b) => (a.next ?? Infinity) - (b.next ?? Infinity));
  return <div className="dsched"><i>Scheduled tasks ({list.length})</i>
    {rows.map(({ j, next }) => <div key={j.id} className="sj" title={[j.cron ? `cron ${j.cron} (local time)` : null, j.via === 'loop' ? 'A /loop: Claude picks each next wake-up itself' : null, `Created ${fmtWhen(j.createdAt, now, true)}`,
      j.expiresAt ? `Ends on its own ${fmtWhen(j.expiresAt, now, true)}` : null, j.durable ? 'Kept across restarts' : 'Ends when this session closes'].filter(Boolean).join('\n')}>
      <div className="sj-h"><span className="sj-w">{scheduleWhat(j)}</span>{next !== undefined && <span className="sj-n">next {nextText(next, now)}</span>}
        <span className="sj-r">{j.fires ? `ran ${j.fires}×${j.lastFireAt ? ` · last ${agoShort(now - j.lastFireAt)}` : ''}` : 'not run yet'}</span></div>
      {j.reason && <div className="sj-y">Why: {j.reason}</div>}
      {j.prompt && <SchedPrompt text={j.prompt} />}
    </div>)}
  </div>;
}

/** The prompt each run sends: folded to a few lines when long, opened whole on a click (very long ones scroll inside). */
function SchedPrompt({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 220 || text.split('\n').length > 4;
  return <>
    <div className={`sj-p${long ? ' long' : ''}${open ? ' open' : ''}`}>{text}</div>
    {long && <button type="button" className="linkbtn sj-more" aria-expanded={open} onClick={() => setOpen(o => !o)}>{open ? 'Show less' : 'Show full prompt'}</button>}
  </>;
}

/** A sub-agent's brief: formatted (lists, code), folded when long, one click to copy. */
function TaskBox({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  if (!text) return <div className="task"><i>Task</i>—</div>;
  const long = text.length > 600 || text.split('\n').length > 10;
  const shown = long && !open ? text.slice(0, 600).replace(/\s+\S*$/, '') + ' …' : text;
  const copy = async () => {
    if (!(await copyText(text))) return;
    setCopied(true); setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div className={`task taskbox ${long && !open ? 'folded' : ''}`}>
      <div className="taskhead"><i>Task</i>
        <button type="button" className="btn tiny" onClick={() => void copy()} aria-label="Copy task">{copied ? '✓ Copied' : '⧉ Copy'}</button></div>
      <Md text={shown} className="taskmd" />
      {long && <button type="button" className="linkbtn more" onClick={() => setOpen(o => !o)}>{open ? 'Show less' : 'Show full task'}</button>}
    </div>
  );
}

const BRANCH_STATE: Record<string, string> = { running: 'Working', waiting: 'Approval needed', idle: 'Completed', stale: 'No response', ended: 'Closed' }; // the card's words

/** The dashboard chat branches folded into this conversation: copies Claude Code made when the chat continued it while it was open in a terminal. */
function ChatBranches({ session, now }: { session: LiveSession; now: number }) {
  const list = session.branches ?? [];
  const showCost = useCostVisible();
  return (
    <div className="branches"><i>Chat branches ({list.length})</i>
      {list.map(b => (
        <div key={b.id} className="br-row" title={`Session ${b.id}${b.id === session.resumeId ? ' — the newest part: Open in terminal and the chat continue it' : ''}`}>
          <span className="mono br-id">⑂ {b.id.slice(0, 8)}</span>
          <span className="br-st">{b.status ? BRANCH_STATE[b.status] ?? b.status : 'Stored'}</span>
          <span className="mono br-t" title={fmtWhen(b.startedAt, now, true)}>started {agoShort(now - b.startedAt)}</span>
          {branchEmpty(b)
            ? <span className="br-k br-empty" title="Every line in this copy repeats the conversation's history (counted once, in the original): nothing new was said in it">{BRANCH_EMPTY}</span>
            : <><span className="mono br-k" title={tokTitle(b)}>{ktok(b.tokens)} tok</span>
              {showCost && <span className="mono br-u">{usd(b.costUsd)}</span>}</>}
        </div>))}
      <small>The chat continued this conversation in {list.length === 1 ? 'a copy' : 'copies'} while it was open in a terminal: the terminal does not see the chat's messages. Its tokens{showCost ? ' and $' : ''} are already in the totals above.</small>
    </div>
  );
}

type Part = { tokens: number; usd: number };
/**
 * Where a session's cost goes, by token type — the dollars and the tokens read together.
 * With $ hidden (a plan) the same cost-weighted shares are shown as the share of usage, without dollars.
 */
function CostSplit({ sessionId }: { sessionId: string }) {
  const showCost = useCostVisible();
  const [b, setB] = useState<Record<'input' | 'output' | 'cacheWrite' | 'cacheRead', Part> | null>(null);
  useEffect(() => {
    let on = true;
    const load = () => void api.get<{ costBreakdown?: typeof b }>(`/api/sessions/${encodeURIComponent(sessionId)}`).then(r => on && r?.costBreakdown && setB(r.costBreakdown)).catch(() => {});
    load(); const t = setInterval(load, 15_000);
    return () => { on = false; clearInterval(t); };
  }, [sessionId]);
  if (!b) return null;
  const total = Object.values(b).reduce((a, x) => a + x.usd, 0) || 1;
  const rows: [string, Part, string][] = [['Cache reads', b.cacheRead, 'the conversation re-read on every turn'], ['Cache writes', b.cacheWrite, 'new context saved for reuse'], ['Output', b.output, 'what Claude wrote'], ['Input', b.input, 'uncached input']];
  return (
    <div className={`costsplit${showCost ? '' : ' nousd'}`}><i>{showCost ? 'Where the cost goes' : 'Share of usage, by token type'}</i>
      {rows.sort((x, y) => y[1].usd - x[1].usd).map(([label, p, tip]) => (
        <div key={label} className="cs-row" title={tip}><span className="cs-l">{label}</span><span className="mono cs-t">{ktok(p.tokens)} tok</span>
          <span className="cs-bar"><em style={{ width: `${(p.usd / total) * 100}%` }} /></span>{showCost && <span className="mono cs-u">{usd(p.usd)}</span>}<span className="mono cs-p">{Math.round((p.usd / total) * 100)}%</span></div>))}
    </div>
  );
}

/** the page layout's quiet way back to the terminal: one small button that copies the resume / attach command */
function TermButton({ session, viaChat }: { session: LiveSession; viaChat?: boolean }) {
  const [copied, setCopied] = useState(false);
  if (session.hasConversation === false) return null;
  let cmd = '';
  const bg = session.kind === 'bg' && !!session.pid;
  try { cmd = bg ? attachCommand(session.id) : resumeCommand(session.cwd, session.resumeId ?? session.id); } catch { return null; }
  const live = session.status === 'running' || session.status === 'waiting';
  const note = bg ? 'Running in the background: this opens it (like Enter in claude agents).'
    : viaChat ? "Running from this dashboard's chat: wait for the reply before opening it in a terminal."
    : live ? 'Open in another terminal right now: switch to that window; a second copy may conflict.' : '';
  const copy = async () => { if (!(await copyText(cmd))) return; setCopied(true); setTimeout(() => setCopied(false), 2000); };
  return <button type="button" className="btn dterm" aria-label="Terminal" title={`Copy the command to open it in a terminal:\n${cmd}${note ? `\n\n${note}` : ''}`} onClick={() => void copy()}><Icon name="term" />{copied ? 'Copied' : 'Terminal'}</button>;
}

/** a session still on its first screen has nothing to resume yet: say where it is */
function NoConversation({ session }: { session: LiveSession }) {
  const find = session.pid ? `ps -o tty= -p ${session.pid}` : '';
  return (
    <div className="openterm noconv">
      <b>No conversation yet — can't be resumed</b>
      <small>This session is still on its first screen{session.waitingFor ? ` (${session.waitingFor})` : ''} in a terminal window that is open right now. Switch to that window to continue.</small>
      {find && <><small>Which terminal tab? This prints its TTY (e.g. <code>ttys006</code>, shown in the tab title):</small><code className="cmd">{find}</code></>}
    </div>
  );
}
