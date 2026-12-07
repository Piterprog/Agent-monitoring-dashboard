import fs from 'node:fs';
import path from 'node:path';

export interface StopAsked { sessionId: string; id: string; at: number }

const SID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The scheduled-task stops the chat helper keeps for the hook (~/.agents-view/stops/<session>.json): read at start, so a
 *  task you asked to stop still says "Stopping…" after a restart and its next run still removes it. Only ids and times. */
export function readStops(dir: string, now: number): StopAsked[] {
  let files: string[];
  try { files = fs.readdirSync(dir); } catch { return []; }
  const out: StopAsked[] = [];
  for (const f of files) {
    const sessionId = f.replace(/\.json$/, '');
    if (!f.endsWith('.json') || !SID.test(sessionId)) continue;
    let j: unknown;
    try { j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { continue; }
    const tasks = (j as { tasks?: unknown })?.tasks;
    if (!Array.isArray(tasks)) continue;
    for (const t of tasks as { id?: unknown; at?: unknown; until?: unknown }[]) {
      if (!t || typeof t !== 'object' || typeof t.id !== 'string' || !/^[0-9A-Za-z_-]{1,40}$/.test(t.id)) continue;
      if (typeof t.at !== 'number' || typeof t.until !== 'number' || t.until <= now) continue;
      out.push({ sessionId, id: t.id, at: t.at });
    }
  }
  return out;
}
