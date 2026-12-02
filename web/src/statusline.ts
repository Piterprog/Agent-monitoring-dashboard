import type { SessionStatusline } from '@av/shared';

export interface SlBit { text: string; tip?: string; href?: string }

/** an http(s) address as the browser parses it, else null: a statusline value never becomes a javascript: or data: link */
export function webUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !/^https?:\/\//i.test(raw.trim())) return null;
  try { const u = new URL(raw.trim()); return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null; } catch { return null; }
}

/** What Claude Code's statusline says about a session, as short chips in its own words. Unknown or "off" is left out. */
export function statuslineBits(st: SessionStatusline | undefined, now: number): SlBit[] {
  if (!st) return [];
  const out: SlBit[] = [];
  if (st.effort) out.push({ text: `${st.effort} effort` });
  if (st.thinking) out.push({ text: 'thinking' });
  if (st.fast) out.push({ text: 'fast' });
  if (st.cache) {
    const left = st.cache.expiresAt !== null ? st.cache.expiresAt - now : null;
    if (st.cache.warm && (left === null || left > 0)) {
      const hits = st.cache.hitRatio !== null ? ` (${Math.round(st.cache.hitRatio * 100)}% hits)` : '';
      out.push({ text: left !== null ? `cache warm · ${Math.max(1, Math.floor(left / 60_000))}m left` : 'cache warm', tip: `Prompt cache: replying now re-reads the context cheaply${hits}` });
    } else out.push({ text: 'cache cold', tip: 'Prompt cache: the next reply re-reads the whole context at full price' });
  }
  if (st.worktree) out.push({ text: `⎇ worktree ${st.worktree.name}` });
  if (st.pr) {
    const href = webUrl(st.pr.url);
    out.push({ text: `PR #${st.pr.number}${st.pr.reviewState ? ` · ${st.pr.reviewState.replace(/_/g, ' ').toLowerCase()}` : ''}`, ...(href ? { href } : {}) });
  }
  return out;
}

/** The card's short version: only what differs from the usual (warm cache) — the rest is in the side panel.
 *  The effort is not a chip here: the card's model badge says it ("Opus 5.5 · high"), as on a tile. */
export function cardBits(st: SessionStatusline | undefined, now: number): SlBit[] {
  return statuslineBits(st, now).filter(b => !/ effort$|^thinking$|^fast$|^cache warm/.test(b.text));
}
