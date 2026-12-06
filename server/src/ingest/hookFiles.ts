import fs from 'node:fs';
import path from 'node:path';
import { redact, redactUrl, truncate } from './redact.js';

/** What the local hook wrote for one session (each part with its own time). */
export interface HookState {
  /** id + until: the hook holds this prompt for an Allow / Deny from the dashboard until then */
  ask?: { tool: string; target: string | null; ts: number; id?: string; until?: number };
  failure?: { error: string; details?: string; ts: number };
  compact?: { trigger: string | null; ts: number; done?: number };
  ended?: { reason: string; ts: number };
}
export interface HookUpdate { sessionId: string; state: HookState }

/** a prompt is answerable from the dashboard only if it shows exactly what is approved: a target, not masked, not cut */
const shownWhole = (t: unknown) => typeof t === 'string' && t.trim().length > 0 && t.length <= 200 && redact(t) === t && (!/^https?:\/\//i.test(t) || redactUrl(t) === t);
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const word = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

/** Re-validated: only the known parts with sane types; free text redacted (the file is ours, but never trusted blindly). */
export function cleanHookState(d: any): HookState | null {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
  const o: HookState = {};
  if (d.ask && num(d.ask.ts) && word(d.ask.tool, 80)) o.ask = { tool: word(d.ask.tool, 80)!, target: typeof d.ask.target === 'string' ? truncate(/^https?:\/\//i.test(d.ask.target) ? redactUrl(d.ask.target) : redact(d.ask.target), 200) : null, ts: d.ask.ts, ...(typeof d.ask.id === 'string' && /^[0-9a-f]{32}$/.test(d.ask.id) && num(d.ask.until) && shownWhole(d.ask.target) ? { id: d.ask.id, until: d.ask.until } : {}) };
  if (d.failure && num(d.failure.ts)) o.failure = { error: word(d.failure.error, 40) ?? 'unknown', ...(typeof d.failure.details === 'string' ? { details: truncate(redact(d.failure.details), 200) } : {}), ts: d.failure.ts };
  if (d.compact && num(d.compact.ts)) o.compact = { trigger: word(d.compact.trigger, 10), ts: d.compact.ts, ...(num(d.compact.done) ? { done: d.compact.done } : {}) };
  if (d.ended && num(d.ended.ts)) o.ended = { reason: word(d.ended.reason, 40) ?? 'other', ts: d.ended.ts };
  return o;
}

/** Reads ~/.agents-view/hooks/<session>.json written by the local hook; returns only what changed. */
export class HookReader {
  private seen = new Map<string, number>();
  constructor(private dir: string) {}
  poll(): HookUpdate[] {
    let names: string[];
    try { names = fs.readdirSync(this.dir); } catch { return []; }
    const out: HookUpdate[] = [];
    for (const n of names) {
      const m = /^([0-9A-Za-z-]{8,64})\.json$/.exec(n);
      if (!m || !/^[0-9a-f]{8}-/.test(m[1])) continue;
      const f = path.join(this.dir, n);
      let mtime: number;
      try { mtime = fs.statSync(f).mtimeMs; } catch { continue; }
      if (this.seen.get(n) === mtime) continue;
      this.seen.set(n, mtime);
      try { const st = cleanHookState(JSON.parse(fs.readFileSync(f, 'utf8'))); if (st) out.push({ sessionId: m[1], state: st }); } catch { /* half-written */ }
    }
    return out;
  }
}
