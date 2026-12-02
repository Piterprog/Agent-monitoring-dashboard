import { describe, it, expect } from 'vitest';
import { statuslineBits } from './statusline';

const NOW = 1_000_000_000_000;
describe("statuslineBits (what Claude Code's statusline knows, in its own words)", () => {
  it('effort, thinking, fast, cache countdown, worktree and PR', () => {
    expect(statuslineBits({ ts: 1, effort: 'high', thinking: true, fast: true, cache: { warm: true, expiresAt: NOW + 3 * 60_000 + 5_000, hitRatio: 0.9 }, worktree: { name: 'fix-x', branch: 'wt', originalBranch: 'main' }, pr: { number: 42, url: 'https://x/42', reviewState: 'approved' } }, NOW))
      .toEqual([{ text: 'high effort' }, { text: 'thinking' }, { text: 'fast' }, { text: 'cache warm · 3m left', tip: 'Prompt cache: replying now re-reads the context cheaply (90% hits)' }, { text: '⎇ worktree fix-x' }, { text: 'PR #42 · approved', href: 'https://x/42' }]);
  });
  it('the PR chip links only to http(s) addresses: anything else (javascript:, data:, junk) stays plain text', () => {
    const pr = (url: string) => statuslineBits({ ts: 1, pr: { number: 7, url } }, NOW)[0];
    expect(pr('https://github.com/o/r/pull/7')).toEqual({ text: 'PR #7', href: 'https://github.com/o/r/pull/7' });
    expect(pr('http://git.local/pr/7').href).toBe('http://git.local/pr/7');
    for (const bad of ['javascript:alert(1)', ' JavaScript:alert(1)', 'data:text/html,x', 'vbscript:x', '//evil', 'not a url', ''])
      expect(pr(bad)).toEqual({ text: 'PR #7' });
  });
  it('a cache past its expiry or reported cold says cold; nothing known, nothing shown', () => {
    expect(statuslineBits({ ts: 1, cache: { warm: true, expiresAt: NOW - 1, hitRatio: null } }, NOW)).toEqual([{ text: 'cache cold', tip: 'Prompt cache: the next reply re-reads the whole context at full price' }]);
    expect(statuslineBits(undefined, NOW)).toEqual([]);
    expect(statuslineBits({ ts: 1, thinking: false, fast: false }, NOW)).toEqual([]);
  });
});

describe('cardBits: only what is unusual goes on the card', () => {
  it('effort other than medium, a cold cache, a worktree and a PR; warm cache, thinking and fast stay in the panel', async () => {
    const { cardBits } = await import('./statusline');
    expect(cardBits({ ts: 1, effort: 'medium', thinking: true, fast: false, cache: { warm: true, expiresAt: NOW + 60_000, hitRatio: 1 } }, NOW)).toEqual([]);
    expect(cardBits({ ts: 1, effort: 'max', cache: { warm: false, expiresAt: null, hitRatio: null }, worktree: { name: 'fix', branch: 'b', originalBranch: 'main' }, pr: { number: 7, url: 'https://x/7' } }, NOW).map(b => b.text))
      .toEqual(['max effort', 'cache cold', '⎇ worktree fix', 'PR #7']);
  });
});
