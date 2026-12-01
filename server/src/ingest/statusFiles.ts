import fs from 'node:fs';
import path from 'node:path';
import type { SessionStatusline } from '@av/shared';

export interface StatusUpdate { sessionId: string; status: SessionStatusline }

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : undefined);

/** One session's statusline extract, re-validated: only known fields with sane types (the file is ours, but never trusted blindly). */
export function cleanStatus(d: any): SessionStatusline | null {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
  const o: SessionStatusline = { ts: num(d.ts) ? d.ts : 0 };
  if (typeof d.effort === 'string' && /^[a-z]{1,12}$/.test(d.effort)) o.effort = d.effort;
  if (typeof d.thinking === 'boolean') o.thinking = d.thinking;
  if (typeof d.fast === 'boolean') o.fast = d.fast;
  if (d.lines && num(d.lines.added) && num(d.lines.removed)) o.lines = { added: d.lines.added, removed: d.lines.removed };
  if (num(d.apiMs)) o.apiMs = d.apiMs;
  if (num(d.contextLeftPct)) o.contextLeftPct = d.contextLeftPct;
  if (typeof d.exceeds200k === 'boolean') o.exceeds200k = d.exceeds200k;
  if (d.cache && typeof d.cache.warm === 'boolean') o.cache = { warm: d.cache.warm, expiresAt: num(d.cache.expiresAt) ? d.cache.expiresAt * 1000 : null, hitRatio: num(d.cache.hitRatio) ? d.cache.hitRatio : null };
  if (d.worktree && typeof d.worktree.name === 'string') o.worktree = { name: d.worktree.name.slice(0, 80), branch: str(d.worktree.branch, 120) ?? '', originalBranch: str(d.worktree.originalBranch, 120) ?? '' };
  if (d.pr && num(d.pr.number) && typeof d.pr.url === 'string' && /^https:\/\//.test(d.pr.url)) o.pr = { number: d.pr.number, url: d.pr.url.slice(0, 300), ...(typeof d.pr.reviewState === 'string' ? { reviewState: d.pr.reviewState.slice(0, 30) } : {}) };
  return o;
}

/** Reads ~/.agents-view/status/<session>.json written by the statusline helper; returns only what changed. */
export class StatusReader {
  private seen = new Map<string, number>();
  constructor(private dir: string) {}
  poll(): StatusUpdate[] {
    let names: string[];
    try { names = fs.readdirSync(this.dir); } catch { return []; }
    const out: StatusUpdate[] = [];
    for (const n of names) {
      const m = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.json$/.exec(n);
      if (!m) continue;
      const f = path.join(this.dir, n);
      let mtime: number;
      try { mtime = fs.statSync(f).mtimeMs; } catch { continue; }
      if (this.seen.get(n) === mtime) continue;
      this.seen.set(n, mtime);
      try { const s = cleanStatus(JSON.parse(fs.readFileSync(f, 'utf8'))); if (s) out.push({ sessionId: m[1], status: s }); } catch { /* half-written */ }
    }
    return out;
  }
}
