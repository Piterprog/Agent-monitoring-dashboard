import fs from 'node:fs';
import path from 'node:path';

export interface ModeUpdate { sessionId: string; mode: string; ts: number }

/** Reads ~/.agents-view/modes/<session>.json written by the Agent Monitor hook; returns only what changed. */
export class ModesReader {
  private seen = new Map<string, number>();
  constructor(private dir: string) {}
  poll(): ModeUpdate[] {
    let names: string[];
    try { names = fs.readdirSync(this.dir); } catch { return []; }
    const out: ModeUpdate[] = [];
    for (const n of names) {
      if (!n.endsWith('.json') || n.startsWith('.')) continue;
      const f = path.join(this.dir, n);
      let mtime: number;
      try { mtime = fs.statSync(f).mtimeMs; } catch { continue; }
      if (this.seen.get(n) === mtime) continue;
      this.seen.set(n, mtime);
      try {
        const d = JSON.parse(fs.readFileSync(f, 'utf8'));
        if (typeof d.mode === 'string' && /^[A-Za-z]{1,32}$/.test(d.mode)) out.push({ sessionId: n.slice(0, -5), mode: d.mode, ts: Number(d.ts) || mtime });
      } catch { /* half-written or junk */ }
    }
    return out;
  }
}
