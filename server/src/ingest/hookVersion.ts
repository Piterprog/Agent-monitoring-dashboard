import fs from 'node:fs';
import path from 'node:path';

/** the hook version that can hold prompts for the dashboard safely (3: never one whose line hides a search folder, a sandbox flag or a background run) */
export const HOOK_VERSION = 3;
/** the hook that stops a scheduled task at its next run (stops/<session>.json) */
export const HOOK_STOPS = 4;

/** the `hv` of the newest mode file the hook wrote (0 for a hook from before versions), undefined when there is none */
export function newestHookVersion(dir: string): number | undefined {
  let best: { f: string; t: number } | null = null;
  try {
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.json')) continue;
      try { const t = fs.lstatSync(path.join(dir, f)); if (t.isFile() && (!best || t.mtimeMs > best.t)) best = { f, t: t.mtimeMs }; } catch { /* gone */ }
    }
    if (!best) return undefined;
    const d = JSON.parse(fs.readFileSync(path.join(dir, best.f), 'utf8')) as { hv?: unknown };
    return typeof d.hv === 'number' && Number.isFinite(d.hv) ? d.hv : 0;
  } catch { return undefined; }
}
