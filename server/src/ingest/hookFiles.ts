import fs from 'node:fs';
import path from 'node:path';
import { redact, redactUrl, truncate } from './redact.js';

/** What the local hook wrote for one session (each part with its own time). */
export interface HookState {
  /** id + until: the hook holds this prompt for an Allow / Deny from the dashboard until then */
  ask?: { tool: string; target: string | null; ts: number; id?: string; until?: number; questions?: AskQuestion[] };
  failure?: { error: string; details?: string; ts: number };
  compact?: { trigger: string | null; ts: number; done?: number };
  ended?: { reason: string; ts: number };
}
/** one question of AskUserQuestion, as the hook checked it (the dashboard answers by its place in the list) */
export interface AskQuestion { question: string; header: string; multiSelect: boolean; options: { label: string; description: string }[] }
export interface HookUpdate { sessionId: string; state: HookState }

/** a prompt is answerable from the dashboard only if it shows exactly what is approved: a target, not masked, not cut */
const shownWhole = (t: unknown) => typeof t === 'string' && t.trim().length > 0 && t.length <= MAX_TARGET && redact(t) === t && !HIDDEN.test(t) && !CONTROL.test(t) && (!/^https?:\/\//i.test(t) || plainUrl(t));
/** bidi overrides and zero-width characters: they make text read differently from what runs */
const HIDDEN = /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/;
/** control characters a shown command could hide text with (a command may run over lines and use tabs) */
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f]/;
/** the longest action offered here: the hook holds one up to 2000 characters, shown whole in the prompt */
const MAX_TARGET = 2000;
/** a URL with nothing redactUrl would take away (no user, password, query or fragment): the whole of it is what is shown */
function plainUrl(t: string): boolean {
  try { const u = new URL(t); return !u.username && !u.password && !u.search && !u.hash && !t.includes('?') && !t.includes('#') && redactUrl(t).startsWith(u.origin); } catch { return false; }
}
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const word = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
/** the questions, re-checked like the hook does; each text redacted for display. masked = some text had to be changed */
function cleanQuestions(q: unknown): { questions: AskQuestion[]; masked: boolean } | null {
  if (!Array.isArray(q) || q.length < 1 || q.length > 4) return null;
  let masked = false;
  const show = (t: string) => { const r = redact(t); if (r !== t) masked = true; return r; };
  const out: AskQuestion[] = [];
  for (const x of q) {
    if (!x || typeof x !== 'object' || !str(x.question, 500) || !x.question.trim() || !Array.isArray(x.options) || x.options.length < 1 || x.options.length > 8) return null;
    const options: AskQuestion['options'] = [];
    for (const o of x.options) {
      if (!o || typeof o !== 'object' || !str(o.label, 120) || !o.label.trim() || (o.description !== undefined && typeof o.description !== 'string')) return null;
      options.push({ label: show(o.label), description: show((o.description ?? '').slice(0, 300)) });
    }
    out.push({ question: show(x.question), header: show(typeof x.header === 'string' ? x.header.slice(0, 40) : ''), multiSelect: x.multiSelect === true, options });
  }
  return { questions: out, masked };
}

/** Re-validated: only the known parts with sane types; free text redacted (the file is ours, but never trusted blindly). */
export function cleanHookState(d: any): HookState | null {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
  const o: HookState = {};
  if (d.ask && num(d.ask.ts) && word(d.ask.tool, 80)) {
    const tool = word(d.ask.tool, 80)!;
    // a question is answerable here when all of it shows unmasked; any other prompt when its target does
    const qs = tool === 'AskUserQuestion' ? cleanQuestions(d.ask.questions) : null;
    const whole = qs ? !qs.masked : tool !== 'AskUserQuestion' && shownWhole(d.ask.target);
    o.ask = { tool, target: typeof d.ask.target === 'string' ? truncate(/^https?:\/\//i.test(d.ask.target) ? redactUrl(d.ask.target) : redact(d.ask.target), MAX_TARGET) : null, ts: d.ask.ts,
      ...(typeof d.ask.id === 'string' && /^[0-9a-f]{32}$/.test(d.ask.id) && num(d.ask.until) && whole ? { id: d.ask.id, until: d.ask.until } : {}),
      ...(qs ? { questions: qs.questions } : {}) };
  }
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
