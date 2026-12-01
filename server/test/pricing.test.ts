import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { costUsd, loadPrices, rateFor, FALLBACK_PRICES } from '../src/ingest/pricing.js';
import type { UsageRec } from '@av/shared';

const u = (p: Partial<UsageRec>): UsageRec => ({ key: 'k', ts: 0, sessionId: 's', agentId: 'main', model: 'claude-opus-5-5', input: 0, output: 0, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 0, ...p });

describe('pricing', () => {
  it('1M input + 1M output on opus-5-5 = $4 + $20', () => {
    expect(costUsd(u({ input: 1e6, output: 1e6 }), FALLBACK_PRICES)).toBeCloseTo(24);
  });
  it('cache read, 5-minute and 1-hour writes use their own rates', () => {
    expect(costUsd(u({ cacheRead: 1e6 }), FALLBACK_PRICES)).toBeCloseTo(0.2);
    expect(costUsd(u({ cacheWrite: 1e6 }), FALLBACK_PRICES)).toBeCloseTo(5);
    expect(costUsd(u({ cacheWrite1h: 1e6 }), FALLBACK_PRICES)).toBeCloseTo(8);
  });
  it('fast speed uses the fast table', () => {
    expect(costUsd(u({ output: 1e6, speed: 'fast' }), FALLBACK_PRICES)).toBeCloseTo(40);
  });
  it('dated model ids resolve by longest prefix; unknown → 0', () => {
    expect(costUsd(u({ model: 'claude-opus-5-5-20270101', output: 1e6 }), FALLBACK_PRICES)).toBeCloseTo(20);
    expect(costUsd(u({ model: 'gpt-x', output: 1e6 }), FALLBACK_PRICES)).toBe(0);
  });
  it('loadPrices prefers Claude Code additionalModelCostsCache and keeps fallback for others', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'av-pr-'));
    const f = path.join(dir, '.claude.json');
    fs.writeFileSync(f, JSON.stringify({ oauthAccount: { emailAddress: 'x@y' }, additionalModelCostsCache: { 'claude-opus-5-5': { inputTokens: 3, outputTokens: 15, promptCacheWriteTokens: 3.75, promptCacheWrite1hTokens: 6, promptCacheReadTokens: 0.3 } } }));
    const p = loadPrices(f);
    expect(costUsd(u({ output: 1e6 }), p)).toBeCloseTo(15);
    expect(costUsd(u({ model: 'claude-haiku-5-5', output: 1e6 }), p)).toBeCloseTo(0.5);
    expect(loadPrices(path.join(dir, 'missing.json'))).toEqual(FALLBACK_PRICES);
  });

  // platform.claude.com/docs/en/about-claude/pricing, 2026-11-30: [input, 5m write, 1h write, cache read, output]
  const PAGE: [string, number[]][] = [
    ['claude-fable-5-2', [8, 10, 16, 0.2, 40]], ['claude-mythos-5-2', [8, 10, 16, 0.2, 40]],
    ['claude-fable-5-1', [10, 12.5, 20, 0.25, 50]], ['claude-mythos-5-1', [10, 12.5, 20, 0.25, 50]],
    ['claude-fable-5', [10, 12.5, 20, 1, 50]], ['claude-mythos-5', [10, 12.5, 20, 1, 50]],
    ['claude-opus-5-5', [4, 5, 8, 0.2, 20]], ['claude-opus-5', [5, 6.25, 10, 0.5, 25]], ['claude-opus-4-8', [5, 6.25, 10, 0.5, 25]],
    ['claude-opus-4-7', [5, 6.25, 10, 0.5, 25]], ['claude-opus-4-6', [5, 6.25, 10, 0.5, 25]], ['claude-opus-4-5-20251101', [5, 6.25, 10, 0.5, 25]],
    ['claude-opus-4-1-20250805', [15, 18.75, 30, 1.5, 75]], ['claude-opus-4-20250514', [15, 18.75, 30, 1.5, 75]],
    ['claude-sonnet-5-5', [2, 2.5, 4, 0.1, 10]], ['claude-sonnet-5', [2, 2.5, 4, 0.2, 10]], ['claude-sonnet-4-6', [3, 3.75, 6, 0.3, 15]],
    ['claude-sonnet-4-5-20250929', [3, 3.75, 6, 0.3, 15]], ['claude-sonnet-4-20250514', [3, 3.75, 6, 0.3, 15]],
    ['claude-haiku-5-5', [0.1, 0.125, 0.2, 0.01, 0.5]], ['claude-haiku-4-5-20251001', [1, 1.25, 2, 0.1, 5]],
  ];
  it.each(PAGE)('%s matches the API price list', (model, [i, w5, w1h, r, o]) => {
    const p = rateFor({ model, input: 1, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0 }, FALLBACK_PRICES)!;
    expect([p.inputTokens, p.promptCacheWriteTokens, p.promptCacheWrite1hTokens, p.promptCacheReadTokens, p.outputTokens]).toEqual([i, w5, w1h, r, o]);
  });
  it('a newer Opus 4.x the table does not know is not priced as Opus 4 ($15)', () => {
    expect(rateFor({ model: 'claude-opus-4-9', input: 1, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0 }, FALLBACK_PRICES)).toBeUndefined();
  });
  it('fast mode: Opus 5.5 $8/$40, Fable 5.2 $16/$80, Opus 5 and 4.8 $10/$50 — cache multipliers on top', () => {
    const fast = (model: string) => FALLBACK_PRICES[model].fast!;
    expect(fast('claude-opus-5-5')).toEqual({ inputTokens: 8, outputTokens: 40, promptCacheWriteTokens: 10, promptCacheWrite1hTokens: 16, promptCacheReadTokens: 0.4 });
    expect(fast('claude-fable-5-2')).toEqual({ inputTokens: 16, outputTokens: 80, promptCacheWriteTokens: 20, promptCacheWrite1hTokens: 32, promptCacheReadTokens: 0.4 });
    expect(fast('claude-mythos-5-2')).toEqual(fast('claude-fable-5-2'));
    expect(fast('claude-opus-5')).toEqual({ inputTokens: 10, outputTokens: 50, promptCacheWriteTokens: 12.5, promptCacheWrite1hTokens: 20, promptCacheReadTokens: 1 });
    expect(fast('claude-opus-4-8')).toEqual(fast('claude-opus-5'));
    expect(FALLBACK_PRICES['claude-sonnet-5-5'].fast).toBeUndefined();
  });
  it('Haiku 5.5: a prompt over 100k tokens (input + cache reads + cache writes) pays the long-prompt prices for the whole request', () => {
    const h = (p: Partial<UsageRec>) => costUsd(u({ model: 'claude-haiku-5-5', ...p }), FALLBACK_PRICES);
    expect(h({ input: 100_000, output: 1e6 })).toBeCloseTo(0.01 + 0.5);
    expect(h({ input: 1000, cacheRead: 99_001, output: 1e6 })).toBeCloseTo((1000 * 0.5 + 99_001 * 0.05) / 1e6 + 2.5);
    expect(h({ input: 10, cacheWrite: 60_000, cacheWrite1h: 50_000 })).toBeCloseTo((10 * 0.5 + 60_000 * 0.625 + 50_000 * 1) / 1e6);
    expect(costUsd(u({ model: 'claude-opus-5-5', input: 500_000 }), FALLBACK_PRICES)).toBeCloseTo(2);
  });
  it('Claude Code\'s cached table keeps the fast and long-prompt prices it does not carry', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'av-pr-'));
    const f = path.join(dir, '.claude.json');
    fs.writeFileSync(f, JSON.stringify({ additionalModelCostsCache: {
      'claude-opus-5-5': { inputTokens: 4, outputTokens: 20, promptCacheWriteTokens: 5, promptCacheWrite1hTokens: 8, promptCacheReadTokens: 0.2 },
      'claude-haiku-5-5': { inputTokens: 0.1, outputTokens: 0.5 },
      'claude-fable-5-1': { inputTokens: 10, outputTokens: 50 } } }));
    const p = loadPrices(f);
    expect(costUsd(u({ output: 1e6, speed: 'fast' }), p)).toBeCloseTo(40);
    expect(costUsd(u({ model: 'claude-haiku-5-5', input: 200_000 }), p)).toBeCloseTo(0.1);
    expect(p['claude-haiku-5-5'].promptCacheReadTokens).toBe(0.01);
    expect(p['claude-fable-5-1'].promptCacheReadTokens).toBe(0.25);
  });
  it("Claude Code's own long-prompt prices (abovePromptTokens) win over the fallback's", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'av-pr-'));
    const f = path.join(dir, '.claude.json');
    fs.writeFileSync(f, JSON.stringify({ additionalModelCostsCache: {
      'claude-haiku-5-5': { inputTokens: 0.1, outputTokens: 0.5, longPrompt: { abovePromptTokens: 200_000, inputTokens: 0.6, outputTokens: 3, promptCacheWriteTokens: 0.75, promptCacheWrite1hTokens: 1.2, promptCacheReadTokens: 0.06 } },
      'claude-new-9': { inputTokens: 1, outputTokens: 5, longPrompt: { abovePromptTokens: 50_000, inputTokens: 2, outputTokens: 10 } } } }));
    const p = loadPrices(f);
    // 150k is under Claude Code's 200k threshold: base prices
    expect(costUsd(u({ model: 'claude-haiku-5-5', input: 150_000 }), p)).toBeCloseTo(0.015);
    expect(costUsd(u({ model: 'claude-haiku-5-5', input: 250_000 }), p)).toBeCloseTo(0.15);
    // a model only Claude Code knows keeps its long-prompt prices; missing cache prices use the standard multipliers
    expect(rateFor({ model: 'claude-new-9', input: 60_000, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0 }, p)).toMatchObject({ inputTokens: 2, outputTokens: 10, promptCacheWriteTokens: 2.5, promptCacheWrite1hTokens: 4, promptCacheReadTokens: 0.2 });
    // a malformed entry is ignored: the fallback's stays
    fs.writeFileSync(f, JSON.stringify({ additionalModelCostsCache: { 'claude-haiku-5-5': { inputTokens: 0.1, outputTokens: 0.5, longPrompt: { inputTokens: 'x' } } } }));
    expect(loadPrices(f)['claude-haiku-5-5'].longPrompt).toEqual(FALLBACK_PRICES['claude-haiku-5-5'].longPrompt);
  });
});
