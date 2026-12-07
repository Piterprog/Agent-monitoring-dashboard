/** A daily budget typed by you: empty = none; "$25" or "25" = 25; anything else is a typo to explain, never a silent "none". */
export function parseBudget(text: string): { ok: true; value: number | null } | { ok: false; error: string } {
  const t = text.trim().replace(/^\$/, '');
  if (!t) return { ok: true, value: null };
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0) return { ok: false, error: 'Enter a number of dollars, e.g. 25 — or leave it empty for no budget.' };
  return { ok: true, value: n || null };
}
