import fs from 'node:fs';
import path from 'node:path';
import { redact, truncate } from './redact.js';

/** One Claude Code background job ("claude agents"), reduced to what the dashboard may show. */
export interface JobInfo {
  sessionId: string; name: string; cwd: string;
  /** working | blocked (needs input) | done | stopped */
  state: string;
  /** active | idle | blocked — `claude agents` treats an active job as working */
  tempo?: string;
  /** the one-line status Claude shows next to the job */
  detail?: string;
  /** the question it is waiting on */
  needs?: string;
  /** the reply Claude Code suggests for that question */
  suggestedReply?: string;
  /** background work still running inside the job (only when there is some) */
  inFlight?: { tasks: number; queued: number };
  createdAt: number; updatedAt: number;
}

const STATES = new Set(['working', 'blocked', 'done', 'stopped']);
const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? truncate(redact(v.trim().replace(/\s+/g, ' ')), max) : undefined);

/** Reads ~/.claude/jobs/<id>/state.json. Only whitelisted fields — never providerEnv, output or anything else. */
export class JobsReader {
  private seen = new Map<string, number>();
  constructor(private dir: string) {}
  poll(): JobInfo[] {
    let ids: string[];
    try { ids = fs.readdirSync(this.dir); } catch { return []; }
    const out: JobInfo[] = [];
    for (const id of ids) {
      const f = path.join(this.dir, id, 'state.json');
      let mtime: number;
      try { mtime = fs.statSync(f).mtimeMs; } catch { continue; }
      if (this.seen.get(id) === mtime) continue;
      this.seen.set(id, mtime);
      let d: any;
      try { d = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { continue; }
      if (typeof d?.sessionId !== 'string' || !/^[\w-]{8,64}$/.test(d.sessionId) || !STATES.has(d.state)) continue;
      const detail = text(d.detail, 300), needs = text(d.needs, 300), suggestedReply = text(d.suggestedReply, 300);
      const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
      const inFlight = { tasks: n(d.inFlight?.tasks), queued: n(d.inFlight?.queued) };
      out.push({
        sessionId: d.sessionId, name: text(d.name, 120) ?? d.sessionId.slice(0, 8), cwd: typeof d.cwd === 'string' ? d.cwd : '',
        state: d.state, ...(typeof d.tempo === 'string' && /^[a-z]{1,16}$/.test(d.tempo) ? { tempo: d.tempo } : {}), ...(detail ? { detail } : {}), ...(needs ? { needs } : {}),
        ...(suggestedReply ? { suggestedReply } : {}), ...(inFlight.tasks || inFlight.queued ? { inFlight } : {}),
        createdAt: Date.parse(d.createdAt) || mtime, updatedAt: Date.parse(d.updatedAt) || mtime,
      });
    }
    return out;
  }
}

/** How many background sessions (`claude --bg`, also the ones the dashboard starts) were created since `from`. Reads only state and createdAt. */
export function bgJobsSince(dir: string, from: number): number {
  let ids: string[];
  try { ids = fs.readdirSync(dir); } catch { return 0; }
  let n = 0;
  for (const id of ids) {
    try {
      const d = JSON.parse(fs.readFileSync(path.join(dir, id, 'state.json'), 'utf8'));
      if (STATES.has(d?.state) && (Date.parse(d.createdAt) || 0) >= from) n++;
    } catch { /* not a job */ }
  }
  return n;
}
