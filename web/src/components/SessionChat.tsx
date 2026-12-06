import { useEffect, useState } from 'react';
import type { LiveSession } from '@av/shared';
import { api } from '../api';
import { ChatBox, type ChatStatus } from './ChatBox';

import { CHAT_STARTED as STARTED } from '../chatStarted';
export { chatStarted } from '../chatStarted';

/** The chat bridge's state, polled: is it up, and which sessions is it running right now. */
export function useChatStatus(on: boolean): ChatStatus | null {
  const [status, setStatus] = useState<ChatStatus | null>(null);
  useEffect(() => {
    if (!on) return;
    let live = true;
    const poll = () => void api.chatStatus().then(s => live && setStatus(s)).catch(() => live && setStatus({ available: false, reason: 'server' })); // the dashboard server itself did not answer
    poll(); const t = setInterval(poll, 5000);
    window.addEventListener(STARTED, poll);
    return () => { live = false; clearInterval(t); window.removeEventListener(STARTED, poll); };
  }, [on]);
  return status;
}

/** The models the account can use, for the chat's model picker (loaded once). */
export function useChatModels(on = true): { id: string; label: string }[] {
  const [models, setModels] = useState<{ id: string; label: string }[]>([]);
  useEffect(() => {
    if (!on) return;
    let live = true;
    void api.get<{ models?: { id: string; label: string }[] }>('/api/account').then(a => live && setModels((a.models ?? []).map(m => ({ id: m.id, label: m.label })))).catch(() => {});
    return () => { live = false; };
  }, [on]);
  return models;
}

/** A session's chat, wired to the server (which proxies the local chat bridge; the browser never reaches the bridge). */
export function SessionChat({ session, status, models, onAsks, empty, ...dock }: { session: LiveSession; status: ChatStatus | null; models: { id: string; label: string }[]; onAsks?: (n: number) => void; empty?: React.ReactNode }
  & Pick<React.ComponentProps<typeof ChatBox>, 'docked' | 'composeInto' | 'seen' | 'draft' | 'focusOnOpen'>) {
  return <ChatBox key={session.id} session={session} status={status} models={models} send={api.chat} stop={id => void api.chatStop(id)} answer={api.chatAnswer} attach={api.chatAttach} onAsks={onAsks} empty={empty} {...dock} />;
}
