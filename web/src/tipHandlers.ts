import { bridgeCmd } from './installCmd';
import { useCallback, useMemo, useState } from 'react';
import type { Tip } from '@av/shared';
import { api } from './api';
import type { TipAct } from './components/TipCard';
import type { ChatStatus } from './components/ChatBox';

export interface TipHandlers {
  act: TipAct;
  mute: (rule: string) => void;
  /** Ask Claude: a session tip goes to its chat; one across sessions asks which session first */
  ask: (tip: Tip) => void;
  askDisabled: (tip: Tip) => string | undefined;
  /** the pop-up: true only for the first tab the server answers */
  claim: (key: string) => Promise<boolean>;
}

/** Why Ask Claude cannot run now, in words (undefined = it can). */
export function askBlocked(status: ChatStatus | null): string | undefined {
  if (!status) return 'Checking whether the chat helper is running… (Copy works now)';
  if (status.available) return undefined;
  return `The chat helper is not running on this computer: start it with ${bridgeCmd()}, or copy the prompt instead`;
}

/** App-level tip actions: the server keeps the choice and pushes a fresh snapshot. */
export function useTipHandlers(o: { open: (sessionId: string, tip: Tip) => void; chat: ChatStatus | null }) {
  const [picking, setPicking] = useState<Tip | null>(null);
  const act = useCallback<TipAct>((key, action) => { void api.tipAct(key, action).catch(() => {}); }, []);
  const mute = useCallback((rule: string) => { void api.tipMute(rule).catch(() => {}); }, []);
  const ask = useCallback((tip: Tip) => { if (tip.sessionId) o.open(tip.sessionId, tip); else setPicking(tip); }, [o.open]); // eslint-disable-line react-hooks/exhaustive-deps
  const askDisabled = useCallback(() => askBlocked(o.chat), [o.chat]);
  const handlers = useMemo<TipHandlers>(() => ({ act, mute, ask, askDisabled, claim: api.tipClaim }), [act, mute, ask, askDisabled]);
  return { handlers, picking, pick: (sessionId: string) => { if (picking) o.open(sessionId, picking); setPicking(null); }, cancelPick: () => setPicking(null) };
}
