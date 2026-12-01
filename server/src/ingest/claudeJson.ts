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
