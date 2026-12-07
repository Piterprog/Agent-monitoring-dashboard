import { useEffect, useState } from 'react';
import type { LiveSession } from '@av/shared';
import { api } from '../api';
import { ChatBox, type ChatStatus } from './ChatBox';

import { CHAT_STARTED as STARTED } from '../chatStarted';
export { chatStarted } from '../chatStarted';

/* One poll of the chat bridge for the whole tab, however many places ask (the header badge, the panel, Settings, the dock):
 * every 5 s while anyone listens, at once when a chat starts here; forgotten when nobody listens. */
let status: ChatStatus | null = null, users = 0, timer: ReturnType<typeof setInterval> | undefined;
const subs = new Set<() => void>();
const set = (s: ChatStatus | null) => { status = s; subs.forEach(f => f()); };
const poll = () => void api.chatStatus().then(s => { if (users) set(s); }, () => { if (users) set({ available: false, reason: 'server' }); }); // the dashboard server itself did not answer
function join(f: () => void) {
  subs.add(f);
  if (users++ === 0) { poll(); timer = setInterval(poll, 5000); window.addEventListener(STARTED, poll); }
  return () => { subs.delete(f); if (--users === 0) { clearInterval(timer); window.removeEventListener(STARTED, poll); status = null; } };
}

/** The chat bridge's state, polled: is it up, and which sessions is it running right now. */
export function useChatStatus(on: boolean): ChatStatus | null {
  const [, tick] = useState(0);
  useEffect(() => { if (!on) return; return join(() => tick(n => n + 1)); }, [on]);
  return on ? status : null;
}

/* the models the account can use: asked once while anyone shows a picker */
let models: Promise<{ id: string; label: string }[]> | null = null, modelUsers = 0;

/** The models the account can use, for the chat's model picker (loaded once). */
export function useChatModels(on = true): { id: string; label: string }[] {
  const [list, setList] = useState<{ id: string; label: string }[]>([]);
  useEffect(() => {
    if (!on) return;
    let live = true;
    modelUsers++;
    models ??= api.get<{ models?: { id: string; label: string }[] }>('/api/account').then(a => (a.models ?? []).map(m => ({ id: m.id, label: m.label })), () => { models = null; return []; });
    void models.then(m => { if (live) setList(m); });
    return () => { live = false; if (--modelUsers === 0) models = null; };
  }, [on]);
  return list;
}

/** A session's chat, wired to the server (which proxies the local chat bridge; the browser never reaches the bridge). */
export function SessionChat({ session, status, models, onAsks, empty, ...dock }: { session: LiveSession; status: ChatStatus | null; models: { id: string; label: string }[]; onAsks?: (n: number) => void; empty?: React.ReactNode }
  & Pick<React.ComponentProps<typeof ChatBox>, 'docked' | 'composeInto' | 'seen' | 'draft' | 'focusOnOpen'>) {
  return <ChatBox key={session.id} session={session} status={status} models={models} send={api.chat} stop={id => void api.chatStop(id)} stopSession={api.stopSession} answer={api.chatAnswer} attach={api.chatAttach} onAsks={onAsks} empty={empty} {...dock} />;
}
