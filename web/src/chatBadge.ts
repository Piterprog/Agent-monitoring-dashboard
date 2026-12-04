import { useEffect, useRef, useState } from 'react';
import type { LiveSession } from '@av/shared';
import { useChatStatus } from './components/SessionChat';

/** What the Chats button in the rail shows: who waits for you (always), and what runs or finished while you are elsewhere. */
export interface ChatBadge { running: number; needs: number; done: number }

/** chats running from the dashboard, every session waiting for you (the Needs you group of Chats), and how many finished while you were away */
export function chatBadge(running: string[], sessions: Pick<LiveSession, 'id' | 'status'>[], doneUnseen: string[]): ChatBadge {
  return { running: running.length, needs: sessions.filter(s => s.status === 'waiting').length, done: doneUnseen.length };
}

/** a chat that stopped running while you were not on Chats stays "finished, unseen" until you open Chats */
export function nextDoneUnseen(prevRunning: string[], running: string[], onChats: boolean, done: string[]): string[] {
  if (onChats) return [];
  const now = new Set(running);
  const out = done.filter(id => !now.has(id));
  for (const id of prevRunning) if (!now.has(id) && !out.includes(id)) out.push(id);
  return out;
}

export function useChatBadge(onChats: boolean, sessions: LiveSession[] | undefined): ChatBadge {
  const st = useChatStatus(true);
  const running = st && st.available ? st.running ?? [] : [];
  const key = running.join(',');
  const prev = useRef<string[]>([]);
  const [done, setDone] = useState<string[]>([]);
  useEffect(() => {
    // read the last list now: React may run the updater later, after prev.current moved on
    const before = prev.current;
    prev.current = running;
    setDone(d => { const n = nextDoneUnseen(before, running, onChats, d); return n.join(',') === d.join(',') ? d : n; });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, onChats]);
  return chatBadge(running, sessions ?? [], done);
}
