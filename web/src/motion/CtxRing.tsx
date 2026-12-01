import { useRef } from 'react';

const R = 10;
export const RING_C = 2 * Math.PI * R;
export const ringOffset = (pct: number) => RING_C * (1 - Math.min(100, Math.max(0, pct)) / 100);

/** 26 px context gauge. Fill eases to the new % (CSS stroke-dashoffset transition); low = amber, full = red with a
 *  gentle pulse; after a compaction an ↺ that turns once when a new compaction arrives (not on first sight). */
export function CtxRing({ pct, tone, compactAt }: { pct?: number; tone?: 'full' | 'low' | 'compact' | 'hot' | ''; compactAt?: number }) {
  const first = useRef(compactAt), spun = useRef<number | undefined>(undefined);
  if (tone === 'compact' && compactAt !== undefined && compactAt !== first.current) spun.current = compactAt;
  const spinning = tone === 'compact' && compactAt !== undefined && spun.current === compactAt;
  return (
    <span className={`ring ${tone ?? ''}`}>
      <svg viewBox="0 0 26 26" aria-hidden="true">
        <circle className="ring-bg" cx="13" cy="13" r={R} />
        {tone !== 'compact' && <circle className="ring-fg" cx="13" cy="13" r={R} strokeDasharray={RING_C.toFixed(2)} style={{ strokeDashoffset: ringOffset(pct ?? 0).toFixed(2) }} />}
      </svg>
      {tone === 'compact' && <span key={compactAt} className={`rc${spinning ? ' spin' : ''}`} aria-hidden="true" />}
    </span>
  );
}
