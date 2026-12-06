import { SKILL_RANKS, SKILL_WEIGHT, type HabitState, type LibraryEntry, type SkillReport } from '@av/shared';

/**
 * Your Claude Code level: the habits the dashboard can see, weighted by level (basics 1, daily 2, power 3), as a
 * share of 100. Recipes and habits it cannot see (no toolkit scan yet) never count. The next rank names the habits
 * that get you there, in the order of Next for you.
 */
export function skillScore(entries: LibraryEntry[], habits: Record<string, HabitState>, nextIds: string[]): Omit<SkillReport, 'history'> & { doing: number; total: number } {
  const seen = new Map<string, { entry: LibraryEntry; w: number; doing: boolean }>();
  for (const e of entries) {
    if (e.kind === 'recipe' || !e.habit || seen.has(e.habit)) continue;
    const h = habits[e.habit];
    if (h) seen.set(e.habit, { entry: e, w: SKILL_WEIGHT[e.level], doing: h.doing });
  }
  const all = [...seen.values()];
  const W = all.reduce((n, x) => n + x.w, 0), got = all.filter(x => x.doing).reduce((n, x) => n + x.w, 0);
  const score = W ? Math.round(100 * got / W) : 0;
  const rank = [...SKILL_RANKS].reverse().find(r => score >= r.min)!;
  const nextRank = SKILL_RANKS.find(r => r.min > score);
  const out = { score, rank: rank.id, doing: all.filter(x => x.doing).length, total: all.length };
  if (!nextRank || !W) return out;
  const need = nextRank.min - score;
  // Next for you first, then the rest by weight: just enough habits to reach the next rank
  const open = all.filter(x => !x.doing);
  const order = [...nextIds.map(id => open.find(x => x.entry.id === id)).filter(Boolean) as typeof open, ...open.filter(x => !nextIds.includes(x.entry.id)).sort((a, b) => b.w - a.w)];
  const picked: string[] = [];
  let gain = 0;
  for (const x of order) { if (gain >= need || picked.length >= 4) break; picked.push(x.entry.id); gain += 100 * x.w / W; }
  return { ...out, next: { rank: nextRank.id, min: nextRank.min, need, habits: picked } };
}
