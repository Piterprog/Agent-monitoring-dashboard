import { useEffect, useRef, useState } from 'react';
import type { Tip } from '@av/shared';
import { useEscape } from '../escStack';
import { TipCard, type TipAct } from './TipCard';

/**
 * The rare pop-up: one urgent tip the server allowed to pop (30 min apart, 3 a day). Every open tab gets the same
 * snapshot, so each tab claims it first (POST shown): the server says yes to one tab only, and only that tab shows it.
 * It stays until closed (Esc or ×) or until its tip leaves the snapshot; the tip stays on its card and the Tips tab.
 * Under an open dialog it neither claims nor shows: it waits until the dialog closes.
 */
export function TipToast({ tips, claim, onAct, onMute, onAsk, askDisabled }: { tips: Tip[] | undefined; claim: (key: string) => Promise<boolean>; onAct: TipAct; onMute: (rule: string) => void; onAsk?: (tip: Tip) => void; askDisabled?: (tip: Tip) => string | undefined }) {
  const [won, setWon] = useState<string | null>(null);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const asked = useRef(new Set<string>());
  const list = tips ?? [];
  const shown = won && !closed.has(won) ? list.find(t => t.key === won) ?? null : null;
  const candidate = shown ? null : list.find(t => t.popup && !closed.has(t.key) && !asked.current.has(t.key)) ?? null;
  const blocked = typeof document !== 'undefined' && !!document.querySelector('[aria-modal="true"]');
  useEffect(() => {
    if (!candidate || blocked) return;
    const key = candidate.key;
    asked.current.add(key);
    let live = true;
    claim(key).then(first => {
      if (!first || !live) return;
      setWon(key);
      // a hidden tab: the same tip as a desktop notification (only with permission already given)
      if (document.visibilityState === 'hidden' && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try { new Notification(`💡 ${candidate.title}`, { body: candidate.why, tag: `av-tip-${key}`, icon: '/favicon.svg' }); } catch { /* not allowed here */ }
      }
    }).catch(() => { /* no claim, no pop-up */ });
    return () => { live = false; };
  }, [candidate, blocked, claim]);
  const close = () => { if (shown) { setClosed(c => new Set(c).add(shown.key)); setWon(null); } };
  useEscape(close, !!shown && !blocked);
  if (!shown || blocked) return null;
  const act: TipAct = (k, a) => { onAct(k, a); if (a !== 'shown') close(); };
  return (
    <div className="tiptoast" role="status" aria-live="polite">
      <button type="button" className="tt-x" aria-label="Close tip" title="Close (Esc)" onClick={close}>✕</button>
      <TipCard tip={shown} onAct={act} onMute={onMute} onAsk={onAsk ? t => { close(); onAsk(t); } : undefined} askDisabled={askDisabled?.(shown)} compact />
    </div>
  );
}
