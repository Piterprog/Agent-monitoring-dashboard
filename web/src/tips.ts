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

/**
 * Tips → For you now, one card per tip: the same advice (rule + title) firing in nine sessions is one card that lists
 * them, not nine cards. Strongest first (level, then newest); a tip across your sessions has no session list.
 */
export function tipsByRule(tips: Tip[], nameOf?: (sessionId: string) => string | undefined): { tip: Tip; sessionIds: string[]; keys: string[] }[] {
  const by = new Map<string, { tip: Tip; sessionIds: string[]; keys: string[] }>();
  for (const t of [...tips].sort(order)) {
    const k = `${t.rule}\u0000${t.title}`;
    const g = by.get(k) ?? by.set(k, { tip: t, sessionIds: [], keys: [] }).get(k)!;
    g.keys.push(t.key);
    if (t.sessionId && !g.sessionIds.includes(t.sessionId)) g.sessionIds.push(t.sessionId);
  }
  // one card for several sessions: its numbers are the first one's (the strongest), so "this session" names that one
  const many = (why: string, sid: string | undefined) => {
    const n = sid ? nameOf?.(sid)?.trim() : undefined;
    const lead = n ? `“${n}”` : 'The first session listed', inside = n ? `in “${n}”` : 'in the first session listed';
    return why.replace(/^This session\b/, lead).replace(/\bin this session\b/g, inside);
  };
  return [...by.values()].map(g => (g.sessionIds.length > 1 && g.tip.why ? { ...g, tip: { ...g.tip, why: many(g.tip.why, g.tip.sessionId ?? g.sessionIds[0]) } } : g));
}
