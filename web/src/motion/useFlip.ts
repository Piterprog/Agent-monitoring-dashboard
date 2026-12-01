import { useLayoutEffect, useRef, type RefObject } from 'react';
import { motionAllowed } from './env';

export const FLIP_MS = 300;
type Pos = { left: number; top: number };

/** Old minus new position of every child that moved, in its own pixels (the Graph canvas may be zoomed). */
export function flipDeltas(before: Map<string, Pos>, after: Map<string, Pos>, scale = 1): { id: string; dx: number; dy: number }[] {
  const out: { id: string; dx: number; dy: number }[] = [];
  for (const [id, a] of after) {
    const b = before.get(id); if (!b) continue;
    const dx = (b.left - a.left) / scale, dy = (b.top - a.top) / scale;
    if (Math.abs(dx) >= 1 || Math.abs(dy) >= 1) out.push({ id, dx, dy });
  }
  return out;
}

function measure(root: HTMLElement): Map<string, Pos> {
  const m = new Map<string, Pos>();
  root.querySelectorAll<HTMLElement>('[data-flip]').forEach(el => { const r = el.getBoundingClientRect(); m.set(el.dataset.flip!, { left: r.left, top: r.top }); });
  return m;
}

/** FLIP for children marked data-flip="<id>": when `key` (e.g. the order of ids, or the layout) changes, each child
 *  that moved slides from its old place (one WAAPI transform, 300 ms ease-out). Positions are read only on a change. */
export function useFlip(root: RefObject<HTMLElement | null>, key: string): void {
  const last = useRef<string | null>(null);
  const before = useRef<Map<string, Pos> | null>(null);
  // "First": read the old positions during the render that changes them — the DOM still shows the old layout
  if (last.current !== null && last.current !== key && root.current && !before.current) before.current = measure(root.current);
  useLayoutEffect(() => {
    const was = before.current; before.current = null;
    const changed = last.current !== null && last.current !== key;
    last.current = key;
    if (!changed || !was || !root.current || !motionAllowed()) return;
    const els = new Map<string, HTMLElement>();
    root.current.querySelectorAll<HTMLElement>('[data-flip]').forEach(el => els.set(el.dataset.flip!, el));
    const now = measure(root.current);
    const any = els.values().next().value as HTMLElement | undefined;
    const scale = any && any.offsetWidth ? any.getBoundingClientRect().width / any.offsetWidth || 1 : 1;
    for (const { id, dx, dy } of flipDeltas(was, now, scale)) {
      els.get(id)?.animate?.([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: FLIP_MS, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
  });
}
