import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** One plugin of the official marketplace, as Claude Code's local copy lists it (four whitelisted fields only). */
export interface CatalogPlugin { name: string; description: string; category?: string; author?: string }

const REL = 'plugins/marketplaces/claude-plugins-official/.claude-plugin/marketplace.json';
let cache: { path: string; mtime: number; list: CatalogPlugin[] } | null = null;

const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);

/**
 * Claude Code keeps a local copy of the official plugin marketplace. Read it (read-only, no network) to know which
 * plugins exist and how they describe themselves. Never `source`, `homepage` or emails. null = not there / unreadable.
 */
export function readPluginCatalog(claudeDir: string): CatalogPlugin[] | null {
  const path = join(claudeDir, REL);
  let mtime: number;
  try { mtime = statSync(path).mtimeMs; } catch { return null; }
  if (cache && cache.path === path && cache.mtime === mtime) return cache.list;
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(path, 'utf8')); } catch { return null; }
  const plugins = (raw as { plugins?: unknown })?.plugins;
  if (!Array.isArray(plugins)) return null;
  const list: CatalogPlugin[] = [];
  for (const p of plugins) {
    const name = str(p?.name, 80), description = str(p?.description, 300);
    if (!name || !description) continue;
    const category = str(p?.category, 40);
    const author = str(typeof p?.author === 'string' ? p.author : p?.author?.name, 80);
    list.push({ name, description, ...(category ? { category } : {}), ...(author ? { author } : {}) });
  }
  cache = { path, mtime, list };
  return list;
}
