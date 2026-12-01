import { useEffect, useId, useRef, useState } from 'react';
import '../styles/chat.css';
import type { LiveSession } from '@av/shared';
import { chatStore, closeChatWindow, fitChats, openChatWindow, toggleChatWindow, useChatWindows } from '../chatDock';
import { useEscape } from '../escStack';
import { hashForChat } from '../route';
import { sessionState, type StateKey } from '../sessionStatus';
import { stateTime } from '../format';
import { useTick } from '../useTick';
import type { ChatStatus } from './ChatBox';
import { Icon } from './icons';
import { modelLabel, permLabel } from '../format';
import { SessionChat, useChatModels, useChatStatus } from './SessionChat';

/** Widths used to decide how many windows fit side by side (the CSS uses the same numbers). */
export const DOCK = { open: 360, min: 240, gap: 10, chip: 96, gutter: 32 };

const needsYou = (k: StateKey) => k === 'approval';

/** Open `#/chat/<id>` in a browser window of its own. */
export function popOutChat(id: string) {
  window.open(`${location.origin}${location.pathname}${hashForChat(id)}`, `av-chat-${id}`, 'popup,width=520,height=760');
}

/**
 * Chat windows docked bottom-right, like a messenger: one per session, the newest rightmost.
 * Not modal — the graph and the panel stay usable. Windows that do not fit fold into a "+N chats" chip.
 */
export function ChatDock({ sessions, reserveRight = 0 }: { sessions: LiveSession[]; reserveRight?: number }) {
  const all = useChatWindows();
  const byId = new Map(sessions.map(s => [s.id, s]));
  const list = all.filter(w => byId.has(w.id));
  const on = list.length > 0;
  const status = useChatStatus(on);
  const models = useChatModels(on);
  const [vw, setVw] = useState(() => window.innerWidth);
  useEffect(() => { const r = () => setVw(window.innerWidth); window.addEventListener('resize', r); return () => window.removeEventListener('resize', r); }, []);
  const [menu, setMenu] = useState(false);
  useEscape(() => setMenu(false), menu);
  if (!on) return null;
  const fit = fitChats(list, vw - reserveRight - DOCK.gutter, DOCK);
  const shown = list.slice(0, fit), hidden = list.slice(fit);
  return (
    <div className="chatdock" aria-label="Chat windows">
      {shown.map(w => <ChatWindow key={w.id} session={byId.get(w.id)!} min={w.min} status={status} models={models} />)}
      {hidden.length > 0 && (
        <div className="cw-more">
          <button className="cw-chip" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(m => !m)}
            title="More open chats">+{hidden.length} chat{hidden.length === 1 ? '' : 's'}</button>
          {menu && (
            <div className="cw-menu" role="menu">
              {hidden.map(w => { const s = byId.get(w.id)!; const st = sessionState(s, Date.now());
                return <button key={w.id} role="menuitem" className={needsYou(st.key) ? 'cw-attn' : ''} onClick={() => { setMenu(false); openChatWindow(w.id); }}>
                  <span className="cw-mn">{s.name}</span><span className={`spill ${st.key}`}><i />{st.label}</span></button>; })}
            </div>)}
        </div>)}
    </div>
  );
}

function ChatWindow({ session, min, status, models }: { session: LiveSession; min: boolean; status: ChatStatus | null; models: { id: string; label: string }[] }) {
  const now = useTick(1000);
  const st = sessionState(session, now);
  const [asks, setAsks] = useState(0);
  const [focused, setFocused] = useState(false);
  const box = useRef<HTMLElement>(null);
  const titleId = useId();
  const close = () => closeChatWindow(session.id);
  // Esc closes this window only while the keyboard is inside it (it is then the top layer)
  useEscape(close, focused);
  // the window just asked for takes the keyboard: the message box when it is open for typing, else the window
  useEffect(() => {
    if (min || !chatStore.takeFocus(session.id)) return;
    const ta = box.current?.querySelector<HTMLTextAreaElement>('textarea');
    (ta && !ta.disabled ? ta : box.current)?.focus({ preventScroll: true });
  });
  const attn = needsYou(st.key) || asks > 0;
  return (
    <section ref={box} className={`chatwin${min ? ' min' : ''}${attn ? ' cw-attn' : ''}`} data-sid={session.id} role="dialog" aria-labelledby={titleId} tabIndex={-1}
      onFocus={() => setFocused(true)} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false); }}>
      <header className="cw-h" onClick={e => { if (min && !(e.target as HTMLElement).closest('button')) toggleChatWindow(session.id); }}>
        <Icon name="chat" className="ti cw-i" />
        <div className="cw-t">
          <b id={titleId} title={session.name}>{session.name}</b>
          <span className="cw-st">
            <span className={`spill ${st.key}`} title={`${st.label} · ${stateTime(st.key, st.since, now)}`}><i />{st.label}</span>
            {!min && (() => { const meta = [session.model ? modelLabel(session.model).name : '', permLabel(session.permissionMode)?.text ?? ''].filter(Boolean).join(' · '); return meta ? <span className="cw-meta" title={meta}>{meta}</span> : null; })()}
            {asks > 0 && <span className="cw-asks" title="Permission questions from this chat wait for Allow / Deny">◆ {asks} to approve</span>}
          </span>
        </div>
        <button className="cw-b" aria-label="Open in new window" title="Open in new window" onClick={() => { popOutChat(session.id); close(); }}><Icon name="popout" /></button>
        <button className="cw-b" aria-label={min ? 'Restore' : 'Minimize'} title={min ? 'Restore' : 'Minimize'} aria-expanded={!min} onClick={() => toggleChatWindow(session.id)}><Icon name={min ? 'restore' : 'minimize'} /></button>
        <button className="cw-b" aria-label="Close" title="Close (Esc)" onClick={close}><Icon name="close" /></button>
      </header>
      {/* stays mounted while minimized: a reply that is streaming keeps going */}
      <div className="cw-body" hidden={min}>
        <SessionChat session={session} status={status} models={models} onAsks={setAsks}
          empty={<><b>Continue this conversation</b><span>Claude's replies stream in here. Anything that needs your OK shows up as Allow / Deny.</span></>} />
      </div>
    </section>
  );
}
