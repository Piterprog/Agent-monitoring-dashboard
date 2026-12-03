import { TIP_LEVEL_RANK, type Tip } from '@av/shared';

const order = (a: Tip, b: Tip) => TIP_LEVEL_RANK[b.level] - TIP_LEVEL_RANK[a.level] || b.firedAt - a.firedAt;

/** The one tip a session card shows: its own, tip or urgent level (ideas stay on the Tips screen), the highest, then the newest. */
export function cardTip(tips: Tip[] | undefined, sessionId: string): Tip | null {
  return (tips ?? []).filter(t => t.sessionId === sessionId && t.level !== 'idea').sort(order)[0] ?? null;
}

/** Tips → For you now: per session (in the order their first tip ranks), and the ones across your sessions. */
export function tipsBySession(tips: Tip[]): { sessions: { sessionId: string; tips: Tip[] }[]; account: Tip[] } {
  const by = new Map<string, Tip[]>(), account: Tip[] = [];
  for (const t of [...tips].sort(order)) {
    if (!t.sessionId) { account.push(t); continue; }
    (by.get(t.sessionId) ?? by.set(t.sessionId, []).get(t.sessionId)!).push(t);
  }
  return { sessions: [...by].map(([sessionId, ts]) => ({ sessionId, tips: ts })), account };
}
