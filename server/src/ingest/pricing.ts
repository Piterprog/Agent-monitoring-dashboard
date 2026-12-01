import fs from 'node:fs';
import type { UsageRec } from '@av/shared';
import { readClaudeJson } from './claudeJson.js';

/** USD per million tokens — same shape Claude Code uses in ~/.claude.json `additionalModelCostsCache`. */
export interface ModelPrice {
  inputTokens: number;
  outputTokens: number;
  promptCacheWriteTokens: number;
  promptCacheWrite1hTokens: number;
  promptCacheReadTokens: number;
  fast?: Rates;
  /** prices for a request whose prompt (input + cache reads + cache writes) is over `overTokens` (Haiku 5.5: 100k) */
  longPrompt?: Rates & { overTokens: number };
}
export type Rates = Omit<ModelPrice, 'fast' | 'longPrompt'>;
export type PriceTable = Record<string, ModelPrice>;

/** input, output, 5-minute write, 1-hour write, cache read */
const r = (i: number, o: number, w5: number, w1h: number, rd: number): Rates =>
  ({ inputTokens: i, outputTokens: o, promptCacheWriteTokens: w5, promptCacheWrite1hTokens: w1h, promptCacheReadTokens: rd });
const p = (i: number, o: number, w5: number, w1h: number, rd: number, extra: Pick<ModelPrice, 'fast' | 'longPrompt'> = {}): ModelPrice => ({ ...r(i, o, w5, w1h, rd), ...extra });

/**
 * Fallback when Claude Code's own table is unavailable: platform.claude.com/docs/en/about-claude/pricing, 2026-11-30.
 * Fast mode keeps the model's cache multipliers on top of its own input price. Keys match by longest prefix, so the
 * Claude 4 ids carry their date: `claude-opus-4` alone would price any unknown Opus 4.x at $15.
 */
export const FALLBACK_PRICES: PriceTable = {
  'claude-fable-5-2': p(8, 40, 10, 16, 0.2, { fast: r(16, 80, 20, 32, 0.4) }),
  'claude-mythos-5-2': p(8, 40, 10, 16, 0.2, { fast: r(16, 80, 20, 32, 0.4) }),
  'claude-fable-5-1': p(10, 50, 12.5, 20, 0.25),
  'claude-mythos-5-1': p(10, 50, 12.5, 20, 0.25),
  'claude-fable-5': p(10, 50, 12.5, 20, 1),
  'claude-mythos-5': p(10, 50, 12.5, 20, 1),
  'claude-opus-5-5': p(4, 20, 5, 8, 0.2, { fast: r(8, 40, 10, 16, 0.4) }),
  'claude-opus-5': p(5, 25, 6.25, 10, 0.5, { fast: r(10, 50, 12.5, 20, 1) }),
  'claude-opus-4-8': p(5, 25, 6.25, 10, 0.5, { fast: r(10, 50, 12.5, 20, 1) }),
  'claude-opus-4-7': p(5, 25, 6.25, 10, 0.5),
  'claude-opus-4-6': p(5, 25, 6.25, 10, 0.5),
  'claude-opus-4-5': p(5, 25, 6.25, 10, 0.5),
  'claude-opus-4-1': p(15, 75, 18.75, 30, 1.5),
  'claude-opus-4-2025': p(15, 75, 18.75, 30, 1.5),
  'claude-sonnet-5-5': p(2, 10, 2.5, 4, 0.1),
  'claude-sonnet-5': p(2, 10, 2.5, 4, 0.2),
  'claude-sonnet-4-6': p(3, 15, 3.75, 6, 0.3),
  'claude-sonnet-4-5': p(3, 15, 3.75, 6, 0.3),
  'claude-sonnet-4-2025': p(3, 15, 3.75, 6, 0.3),
  'claude-haiku-5-5': p(0.1, 0.5, 0.125, 0.2, 0.01, { longPrompt: { ...r(0.5, 2.5, 0.625, 1, 0.05), overTokens: 100_000 } }),
  'claude-haiku-4-5': p(1, 5, 1.25, 2, 0.1),
};

function valid(x: any): x is ModelPrice {
  return x && typeof x === 'object' && typeof x.inputTokens === 'number' && typeof x.outputTokens === 'number';
}

/** Claude Code's cached table (preferred) merged over the fallback. Reads only `additionalModelCostsCache`. */
export function loadPrices(claudeJson: string): PriceTable {
  try {
    const j: any = readClaudeJson(claudeJson);
    const cache = j?.additionalModelCostsCache;
    if (!cache || typeof cache !== 'object') return FALLBACK_PRICES;
    const out: PriceTable = { ...FALLBACK_PRICES };
    for (const [model, v] of Object.entries<any>(cache)) {
      if (!valid(v)) continue;
      // Claude Code's entry may leave out cache, fast or long-prompt prices: take them from the price list, not a guess
      const fb = priceFor(model, FALLBACK_PRICES);
      // the list's multiplier (e.g. cache reads 0.025× on Fable 5.1, 0.05× on Opus 5.5), else the standard one
      const mult = (f: Rates | undefined, k: keyof Rates, std: number) => (f && f.inputTokens ? f[k] / f.inputTokens : std);
      const usd = (v: number) => Math.round(v * 1e9) / 1e9;
      const fill = (x: any, f: Rates | undefined): Rates => ({
        inputTokens: x.inputTokens, outputTokens: x.outputTokens,
        promptCacheWriteTokens: x.promptCacheWriteTokens ?? usd(x.inputTokens * mult(f, 'promptCacheWriteTokens', 1.25)),
        promptCacheWrite1hTokens: x.promptCacheWrite1hTokens ?? usd(x.inputTokens * mult(f, 'promptCacheWrite1hTokens', 2)),
        promptCacheReadTokens: x.promptCacheReadTokens ?? usd(x.inputTokens * mult(f, 'promptCacheReadTokens', 0.1)),
      });
      const fast = valid(v.fast) ? fill(v.fast, fb?.fast) : fb?.fast;
      // Claude Code's long-prompt prices (threshold `abovePromptTokens`) win over the price list's
      const lp: any = v.longPrompt, over = lp?.abovePromptTokens;
      const lpOwn = valid(lp) && typeof over === 'number' && over > 0 ? { ...fill(lp, fb?.longPrompt), overTokens: over } : undefined;
      const longPrompt = lpOwn ?? fb?.longPrompt;
      out[model] = { ...fill(v, fb), ...(fast ? { fast } : {}), ...(longPrompt ? { longPrompt } : {}) };
    }
    return out;
  } catch {
    return FALLBACK_PRICES;
  }
}

export function priceFor(model: string, table: PriceTable): ModelPrice | undefined {
  if (table[model]) return table[model];
  let best: string | undefined;
  for (const k of Object.keys(table)) if (model.startsWith(k) && (!best || k.length > best.length)) best = k;
  return best ? table[best] : undefined;
}

/** The token counts that pick a request's rates. */
export interface PricedTokens { model: string; speed?: string | null; input: number; cacheRead: number; cacheWrite: number; cacheWrite1h: number }

/** The rates a request was charged at: fast mode has its own; a long prompt (Haiku 5.5 over 100k) pays the long-prompt prices. */
export function rateFor(u: PricedTokens, table: PriceTable): Rates | undefined {
  const base = priceFor(u.model, table);
  if (!base) return undefined;
  if (u.speed === 'fast' && base.fast) return base.fast;
  const lp = base.longPrompt;
  if (lp && u.input + u.cacheRead + u.cacheWrite + u.cacheWrite1h > lp.overTokens) return lp;
  return base;
}

export function costUsd(u: UsageRec, table: PriceTable): number {
  const pr = rateFor(u, table);
  if (!pr) return 0;
  return (u.input * pr.inputTokens + u.output * pr.outputTokens + u.cacheWrite * pr.promptCacheWriteTokens
    + u.cacheWrite1h * pr.promptCacheWrite1hTokens + u.cacheRead * pr.promptCacheReadTokens) / 1e6;
}
