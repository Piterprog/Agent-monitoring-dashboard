import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { motionAllowed } from './env';
import { ticker, tweenAt } from './ticker';

export const ROLL_MS = 600;

/** "+12.4k" for a rise; nothing for a fall or no change. */
export const plusDelta = (format: (n: number) => string) => (d: number): string | null => (d > 0 ? `+${format(d)}` : null);

/** A number that rolls to its new value (shared frame loop, text written straight to the DOM — no per-frame renders)
 *  and flashes the rise. React always renders the final value, so it is what tests and the a11y tree see at rest. */
export function Num({ value, format, delta, className }: { value: number; format: (n: number) => string; delta?: (d: number) => string | null; className?: string }) {
  const ref = useRef<HTMLElement>(null);
  const shown = useRef(value), target = useRef(value);
  const [flash, setFlash] = useState<{ text: string; k: number } | null>(null);
  useLayoutEffect(() => {
    const from = shown.current, to = value;
    const d = to - target.current;
    target.current = to;
    if (from === to) return;
    const text = ref.current?.firstChild;
    if (!motionAllowed() || !text) { shown.current = to; setFlash(null); return; }
    const f = delta?.(d);
    if (f) setFlash(x => ({ text: f, k: (x?.k ?? 0) + 1 }));
    let start = -1;
    text.nodeValue = format(from);
    return ticker.add(t => {
      if (start < 0) start = t;
      const { v, done } = tweenAt(from, to, start, t, ROLL_MS);
      shown.current = v;
      text.nodeValue = done ? format(to) : format(v);
      return !done;
    });
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  // an interrupted tween leaves the final text in place
  useEffect(() => () => { const t = ref.current?.firstChild; if (t) t.nodeValue = format(target.current); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!flash) return; const id = setTimeout(() => setFlash(null), 1400); return () => clearTimeout(id); }, [flash]);
  return <b ref={ref} className={`mnum ${className ?? ''}`}>{format(value)}{flash && <span key={flash.k} className="mdelta" aria-hidden="true">{flash.text}</span>}</b>;
}
