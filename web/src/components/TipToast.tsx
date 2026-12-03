import { useEffect, useRef, useState } from 'react';
import type { Tip } from '@av/shared';
import { useEscape } from '../escStack';
import { TipCard, type TipAct } from './TipCard';

/**
 * The rare pop-up: one urgent tip the server allowed to pop (30 min apart, 3 a day, once across tabs).
 * It says "shown" once, so no other tab pops it again; Esc or × closes it (the tip stays on its card and the Tips tab).
 */
export function TipToast({ tips, onAct, onMute, onAsk, askDisabled }: { tips: Tip[] | undefined; onAct: TipAct; onMute: (rule: string) => void; onAsk?: (tip: Tip) => void; askDisabled?: (tip: Tip) => string | undefined }) {
  // the server drops `popup` once a tab said "shown": hold the popped key until it is closed or leaves the snapshot
  const [held, setHeld] = useState<string | null>(null);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const told = useRef(new Set<string>());
  const list = tips ?? [];
  const tip = (held ? list.find(t => t.key === held) : undefined) ?? list.find(t => t.popup && !closed.has(t.key));
  const show = tip && !closed.has(tip.key) ? tip : null;
  // never over a dialog: it waits (and is not told shown) until the dialog closes
  const blocked = typeof document !== 'undefined' && !!document.querySelector('[aria-modal="true"]');
  useEffect(() => {
    if (!show || blocked || told.current.has(show.key)) return;
    told.current.add(show.key); setHeld(show.key); onAct(show.key, 'shown');
    // a hidden tab: the same tip as a desktop notification (only with permission already given)
    if (document.visibilityState === 'hidden' && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try { new Notification(`💡 ${show.title}`, { body: show.why, tag: `av-tip-${show.key}`, icon: '/favicon.svg' }); } catch { /* not allowed here */ }
    }
  }, [show, blocked, onAct]);
  const close = () => { if (show) { setClosed(c => new Set(c).add(show.key)); setHeld(null); } };
  useEscape(close, !!show && !blocked);
  if (!show || blocked) return null;
  const act: TipAct = (k, a) => { onAct(k, a); if (a !== 'shown') close(); };
  return (
    <div className="tiptoast" role="status" aria-live="polite">
      <button type="button" className="tt-x" aria-label="Close tip" title="Close (Esc)" onClick={close}>✕</button>
      <TipCard tip={show} onAct={act} onMute={onMute} onAsk={onAsk ? t => { close(); onAsk(t); } : undefined} askDisabled={askDisabled?.(show)} compact />
    </div>
  );
}
