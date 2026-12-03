import type { HabitState, LibraryEntry, LibraryKind, LibraryLevel } from '@av/shared';

type Count = { doing: number; total: number };
export interface HabitProgress extends Count { levels: Record<LibraryLevel, Count> }

/** Guides and the skill guide whose habit the dashboard can see, and how many of them are in use, per level. */
export function habitProgress(entries: LibraryEntry[], habits: Record<string, HabitState>): HabitProgress {
  const levels: Record<LibraryLevel, Count> = { basics: { doing: 0, total: 0 }, daily: { doing: 0, total: 0 }, power: { doing: 0, total: 0 } };
  const seen = new Set<string>();
  let doing = 0, total = 0;
  for (const e of entries) {
    if (e.kind === 'recipe' || !e.habit || seen.has(e.habit)) continue;
    const h = habits[e.habit];
    if (!h) continue;
    seen.add(e.habit);
    total++; levels[e.level].total++;
    if (h.doing) { doing++; levels[e.level].doing++; }
  }
  return { doing, total, levels };
}

/** One tab of the Library, narrowed by search words (title, body, steps, example, prompt) and "Only new for me". */
export function filterLibrary(entries: LibraryEntry[], o: { kind: LibraryKind; q: string; onlyNew: boolean; habits: Record<string, HabitState> }): LibraryEntry[] {
  const words = o.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter(e => {
    if (e.kind !== o.kind) return false;
    if (o.onlyNew) { const h = e.habit ? o.habits[e.habit] : undefined; if (!h || h.doing) return false; }
    if (!words.length) return true;
    const text = `${e.title} ${e.body} ${(e.steps ?? []).join(' ')} ${e.example ?? ''} ${e.action?.text ?? ''}`.toLowerCase();
    return words.every(w => text.includes(w));
  });
}
