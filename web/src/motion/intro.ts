/** First-load reveal: 30 ms per card, capped at 500 ms. Plays once per page load, never on filter switches. */
export const staggerDelay = (i: number) => Math.min(500, i * 30);
let played = new Set<string>();
/** True the first time a view asks (per page load). */
export function firstReveal(view: string): boolean {
  if (played.has(view)) return false;
  played.add(view);
  return true;
}
export function resetReveal(): void { played = new Set(); }
