import fs from 'node:fs';
import path from 'node:path';
import type { Credits } from '@av/shared';
import { readClaudeJson } from './claudeJson.js';

export interface Account {
  plan: { tier: string | null; seat: string | null; since: string | null } | null;
  extraModels: { id: string; label: string; description: string; longContext: boolean }[];
  /** asOf: the day Claude Code last computed these stats (stats-cache.json lags behind) */
  lifetime: { totalSessions: number | null; totalMessages: number | null; firstSession: string | null; asOf: string | null; byModel: Record<string, Record<string, number>> } | null;
  hourCounts: Record<string, number>;
  /** usage credits, from Claude Code's /usage cache (null: nothing cached) */
  credits: Credits | null;
}

/** Reads only plan fields from ~/.claude.json — never email, names, org/account ids or tokens. */
export function readAccount(claudeJson: string, claudeDir: string, cacheFile?: string): Account {
  let plan: Account['plan'] = null, extraModels: Account['extraModels'] = [], credits: Credits | null = null;
  try {
    const j: any = (cacheFile !== undefined ? readClaudeJson(claudeJson, cacheFile) : readClaudeJson(claudeJson)) ?? {};
    const o = j.oauthAccount;
    if (o && (o.userRateLimitTier || o.seatTier)) plan = { tier: o.userRateLimitTier ?? null, seat: o.seatTier ?? null, since: o.subscriptionCreatedAt ?? null };
    credits = j.credits ?? null;
    extraModels = (Array.isArray(j.additionalModelOptionsCache) ? j.additionalModelOptionsCache : []).filter((e: any) => typeof e?.value === 'string')
      .map((e: any) => ({ id: e.value.replace(/\[1m\]$/, ''), label: String(e.label ?? e.value), description: String(e.description ?? ''), longContext: e.value.endsWith('[1m]') }));
  } catch { /* none */ }
  let lifetime: Account['lifetime'] = null, hourCounts: Record<string, number> = {};
  try {
    const s = JSON.parse(fs.readFileSync(path.join(claudeDir, 'stats-cache.json'), 'utf8'));
    const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
    // an empty or half-written stats-cache gives no lifetime at all, never made-up zeros
    const lt = { totalSessions: n(s?.totalSessions), totalMessages: n(s?.totalMessages), firstSession: str(s?.firstSessionDate), asOf: str(s?.lastComputedDate), byModel: s?.modelUsage && typeof s.modelUsage === 'object' ? s.modelUsage : {} };
    if (lt.totalSessions !== null || lt.totalMessages !== null || lt.firstSession !== null) lifetime = lt;
    if (s?.hourCounts && typeof s.hourCounts === 'object') for (const [h, v] of Object.entries(s.hourCounts)) if (n(v) !== null && /^\d{1,2}$/.test(h) && Number(h) < 24) hourCounts[h] = v as number;
  } catch { /* none */ }
  return { plan, extraModels, lifetime, hourCounts, credits };
}

/** An extra model's name with its version: Claude Code labels it "Fable" and starts the description with "Fable 5.2". */
export function extraModelLabel(e: Account['extraModels'][number]): string {
  const full = e.description.split('·')[0].trim();
  return (full.startsWith(e.label + ' ') && full.length <= 40 ? full : e.label) + (e.longContext ? ' (1M)' : '');
}
