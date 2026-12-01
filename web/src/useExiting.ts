import { useEffect, useRef, useState } from 'react';

/** Keeps removed items around for `ms` with leaving=true so CSS can fade them out. */
export function useExiting<T>(items: T[], key: (t: T) => string, ms = 400): { item: T; leaving: boolean }[] {
  const prev = useRef(new Map<string, T>());
  const [, force] = useState(0);
  const leaving = useRef(new Map<string, { item: T; t: number }>());
  const cur = new Map(items.map(i => [key(i), i]));
  for (const [k, v] of prev.current) if (!cur.has(k) && !leaving.current.has(k)) leaving.current.set(k, { item: v, t: Date.now() });
  for (const k of cur.keys()) leaving.current.delete(k);
  prev.current = cur;
  useEffect(() => {
    if (!leaving.current.size) return;
    // wait only for what is left of the oldest exit: a re-render in between (a 1 s clock) must not restart the wait
    const due = Math.max(0, Math.min(...[...leaving.current.values()].map(v => v.t + ms)) - Date.now());
    const t = setTimeout(() => { const now = Date.now(); for (const [k, v] of leaving.current) if (now - v.t >= ms) leaving.current.delete(k); force(x => x + 1); }, due);
    return () => clearTimeout(t);
  });
  return [...items.map(item => ({ item, leaving: false })), ...[...leaving.current.values()].map(v => ({ item: v.item, leaving: true }))];
}
