import type { SessionStatusline } from '@av/shared';

export interface SlBit { text: string; tip?: string; href?: string }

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
  if (st.pr) out.push({ text: `PR #${st.pr.number}${st.pr.reviewState ? ` · ${st.pr.reviewState.replace(/_/g, ' ').toLowerCase()}` : ''}`, href: st.pr.url });
  return out;
}

/** The card's short version: only what differs from the usual (medium effort, warm cache) — the rest is in the side panel. */
export function cardBits(st: SessionStatusline | undefined, now: number): SlBit[] {
  return statuslineBits(st, now).filter(b => !/^medium effort$|^thinking$|^fast$|^cache warm/.test(b.text));
}
