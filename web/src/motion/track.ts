/** Small render-time bookkeeping so one-time animations play on real changes only — never on first sight,
 *  and the same answer twice in a row (React may render twice), so they are safe under StrictMode. */

/** True once the card was seen switching into its current state; stays true until the next switch. */
export function trackState(m: Map<string, { key: string; entered: boolean }>, id: string, key: string): boolean {
  const r = m.get(id);
  if (!r) { m.set(id, { key, entered: false }); return false; }
  if (r.key !== key) m.set(id, { key, entered: true });
  return m.get(id)!.entered;
}

export const ENTER_MS = 700;
/** True for a moment after a row first appears — when its parent was already on screen (`known`). */
export function trackSeen(m: Map<string, number>, id: string, now: number, known: boolean): boolean {
  if (!m.has(id)) m.set(id, known ? now : -Infinity);
  return now - m.get(id)! < ENTER_MS;
}

/** When a sub-agent seen at work finished (to show ✓ and fade it out); undefined if it was done on first sight. */
export function trackDone(prev: Map<string, string>, at: Map<string, number>, id: string, status: string, now: number): number | undefined {
  const was = prev.get(id);
  prev.set(id, status);
  if (status !== 'done') { at.delete(id); return undefined; }
  if (!at.has(id) && was !== undefined && was !== 'done') at.set(id, now);
  return at.get(id);
}
/** How long a finished sub-agent stays: ✓ for 1 s, then fades and collapses. */
export const LINGER_MS = 1500;
