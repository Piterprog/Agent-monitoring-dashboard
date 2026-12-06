import type { Credits } from '@av/shared';
import fs from 'node:fs';
import path from 'node:path';

/** The only fields Agent Monitor ever uses from ~/.claude.json — no email, ids, tokens, URLs, env, headers or history. */
export interface ClaudeJsonExtract {
  oauthAccount?: { userRateLimitTier?: string; seatTier?: string; subscriptionCreatedAt?: string };
  additionalModelCostsCache?: Record<string, unknown>;
  additionalModelOptionsCache?: { value: string; label?: string; description?: string }[];
  mcpServers?: Record<string, { type: string | null }>;
  projects?: Record<string, { mcpServers: Record<string, { type: string | null }> }>;
  mcpNeedsAuthNoticed?: unknown;
  /** usage credits, from Claude Code's own cache of /usage (amounts in currency units, not minor units) */
  credits?: Credits;
}


const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const cur = (v: unknown) => (typeof v === 'string' && /^[A-Z]{3}$/.test(v) ? v : undefined);
const word = (v: unknown) => (typeof v === 'string' && /^[a-z_]{1,40}$/.test(v) ? v : undefined);
/** { amount_minor, currency, exponent } → { amount, currency } */
const money = (m: any) => (m && fin(m.amount_minor) && cur(m.currency) ? { amount: m.amount_minor / 10 ** (fin(m.exponent) ? m.exponent : 2), currency: cur(m.currency)! } : undefined);

/** Only the values: the grant cache is keyed by account / org ids, which are never read or kept (the newest entry wins). */
export function sanitizeCredits(j: any): Credits | undefined {
  const cu = j?.cachedUsageUtilization, u = cu?.utilization;
  if (!cu || !fin(cu.fetchedAtMs) || !u || typeof u !== 'object') return undefined;
  const out: Credits = { fetchedAt: cu.fetchedAtMs };
  const x = u.extra_usage;
  if (x && typeof x === 'object' && typeof x.is_enabled === 'boolean') {
    const d = fin(x.decimal_places) ? 10 ** x.decimal_places : 100;
    const reason = word(x.disabled_reason) ?? (x.is_enabled ? undefined : word(j?.cachedExtraUsageDisabledReason));
    out.extraUsage = { enabled: x.is_enabled, ...(reason ? { disabledReason: reason } : {}), ...(typeof x.user_disabled === 'boolean' ? { userDisabled: x.user_disabled } : {}),
      ...(typeof x.spend_limit_reached === 'boolean' && x.is_enabled ? { spendLimitReached: x.spend_limit_reached } : {}),
      ...(fin(x.monthly_limit) ? { monthlyLimit: x.monthly_limit / d } : {}), ...(fin(x.used_credits) ? { used: x.used_credits / d } : {}), ...(cur(x.currency) ? { currency: cur(x.currency) } : {}) };
  }
  const bal = money(u.spend?.balance);
  if (bal) out.balance = bal;
  if (typeof u.spend?.auto_reload?.enabled === 'boolean') out.autoReload = u.spend.auto_reload.enabled;
  const grants = Object.values<any>(j?.overageCreditGrantCache ?? {}).filter(g => g?.info && typeof g.info.available === 'boolean').sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0));
  const g = grants[0]?.info;
  if (g && (g.available || g.granted)) out.grant = { available: g.available, eligible: !!g.eligible, granted: !!g.granted, ...(fin(g.amount_minor_units) && cur(g.currency) ? { amount: g.amount_minor_units / 100, currency: cur(g.currency) } : {}) };
  return out;
}

const servers = (o: any) => Object.fromEntries(Object.entries<any>(o ?? {}).map(([k, v]) => [k, { type: v?.type ?? (v?.command ? 'stdio' : null) }]));

export function sanitize(j: any): ClaudeJsonExtract {
  const o = j?.oauthAccount;
  const out: ClaudeJsonExtract = {};
  if (o) out.oauthAccount = { ...(o.userRateLimitTier ? { userRateLimitTier: String(o.userRateLimitTier) } : {}), ...(o.seatTier ? { seatTier: String(o.seatTier) } : {}), ...(o.subscriptionCreatedAt ? { subscriptionCreatedAt: String(o.subscriptionCreatedAt) } : {}) };
  if (j?.additionalModelCostsCache && typeof j.additionalModelCostsCache === 'object') out.additionalModelCostsCache = j.additionalModelCostsCache;
  if (Array.isArray(j?.additionalModelOptionsCache)) out.additionalModelOptionsCache = j.additionalModelOptionsCache.filter((e: any) => typeof e?.value === 'string').map((e: any) => ({ value: e.value, ...(e.label ? { label: String(e.label) } : {}), ...(e.description ? { description: String(e.description) } : {}) }));
  if (j?.mcpServers) out.mcpServers = servers(j.mcpServers);
  if (j?.projects) out.projects = Object.fromEntries(Object.entries<any>(j.projects).filter(([, v]) => v?.mcpServers && Object.keys(v.mcpServers).length).map(([k, v]) => [k, { mcpServers: servers(v.mcpServers) }]));
  if (j?.mcpNeedsAuthNoticed) out.mcpNeedsAuthNoticed = j.mcpNeedsAuthNoticed;
  const credits = sanitizeCredits(j);
  if (credits) out.credits = credits;
  return out;
}

export const defaultCacheFile = () => (process.env.AV_DATA_DIR ? path.join(process.env.AV_DATA_DIR, 'claude-json-extract.json') : undefined);

/**
 * Reads ~/.claude.json and returns only the sanitized extract. Claude Code replaces that file atomically, which
 * breaks a single-file Docker bind mount after a while — so the last good extract is kept and used as a fallback.
 */
export function readClaudeJson(file: string, cacheFile: string | undefined = defaultCacheFile()): ClaudeJsonExtract | null {
  try {
    const ex = sanitize(JSON.parse(fs.readFileSync(file, 'utf8')));
    if (cacheFile) { try { fs.mkdirSync(path.dirname(cacheFile), { recursive: true }); fs.writeFileSync(cacheFile + '.tmp', JSON.stringify(ex)); fs.renameSync(cacheFile + '.tmp', cacheFile); } catch { /* best effort */ } }
    return ex;
  } catch {
    if (!cacheFile) return null;
    try { return JSON.parse(fs.readFileSync(cacheFile, 'utf8')) as ClaudeJsonExtract; } catch { return null; }
  }
}
