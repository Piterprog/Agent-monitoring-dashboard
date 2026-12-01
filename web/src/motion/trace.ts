import type { AvEvent } from '@av/shared';
import type { StateKey } from '../sessionStatus';

/** The live trace: actions per 10 s over the last 3 minutes (18 buckets), newest at the right edge. */
export const TRACE_N = 18, TRACE_B = 10_000, TRACE_H = 18;
const ACTION = new Set<AvEvent['kind']>(['tool_call', 'prompt', 'agent_spawn']);

/** Buckets per session, each up to its own end time (a waiting session is frozen at the moment it began to wait).
 *  Buckets are aligned to the clock, so every tile scrolls in step. One pass over the events. */
export function traceBuckets(ends: Map<string, number>, events: AvEvent[], n = TRACE_N, b = TRACE_B): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (const id of ends.keys()) out.set(id, new Array<number>(n).fill(0));
  for (const e of events) {
    if (!ACTION.has(e.kind)) continue;
    const end = ends.get(e.sessionId); if (end === undefined || e.ts > end + 1000) continue;
    const i = Math.floor(end / b) - Math.floor(Math.min(e.ts, end) / b);
    if (i >= 0 && i < n) out.get(e.sessionId)![n - 1 - i]++;
  }
  return out;
}

/** y of a value in the strip: 0 sits on the baseline, `max` near the top. */
export const traceY = (v: number, max: number, h = TRACE_H) => +(h - 2 - (Math.min(v, max) / Math.max(1, max)) * (h - 5)).toFixed(1);

/** A smooth line through the buckets (midpoint quadratics: never overshoots the points), then two flat steps
 *  at the newest value past the right edge — the part that slides into view as the strip scrolls. */
export function tracePath(values: number[], max: number, step: number, h = TRACE_H): string {
  const p = values.map((v, i) => [i * step, traceY(v, max, h)] as const);
  if (!p.length) return '';
  let d = `M0 ${p[0][1]}`;
  for (let i = 1; i < p.length; i++) {
    const mx = +((p[i - 1][0] + p[i][0]) / 2).toFixed(1), my = +((p[i - 1][1] + p[i][1]) / 2).toFixed(1);
    d += ` Q${p[i - 1][0]} ${p[i - 1][1]} ${mx} ${my}`;
  }
  const [lx, ly] = p[p.length - 1];
  return `${d} L${lx} ${ly} L${lx + 2 * step} ${ly}`;
}

export type TraceMode = 'live' | 'held' | 'cool' | 'stalled' | 'flat' | 'off';
/** working: scrolls, glowing head · approval: frozen, amber head breathes · completed: scrolls out to flat ·
 *  no response: frozen, hollow head · idle: flat dim line · closed: faint dotted line */
export function traceMode(k: StateKey): TraceMode {
  return k === 'working' ? 'live' : k === 'approval' ? 'held' : k === 'turn' ? 'cool' : k === 'noresponse' ? 'stalled' : k === 'inactive' ? 'flat' : 'off';
}
