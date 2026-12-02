import { useCallback, useEffect, useState } from 'react';
import type { UpdateStatus } from '@av/shared';
import type { Api } from './api';

/** "Later" in the update dialog: remembered per browser for that one version (a newer one shows again) */
const SKIP_KEY = 'av-update-skip';
export function skippedVersion(): string | null {
  try { return localStorage.getItem(SKIP_KEY); } catch { return null; }
}
export function skipVersion(v: string): void {
  try { localStorage.setItem(SKIP_KEY, v); } catch { /* private window: the button simply shows again */ }
}

/** the header button: only when the user's check is on, found a newer release, and that one was not put off */
export function showUpdateButton(s: UpdateStatus | null, skipped: string | null): boolean {
  return !!s?.enabled && !!s.available && !!s.latest && s.latest.version !== skipped;
}

/** the update status from the server: on mount, every 30 minutes and when the window gets focus */
export function useUpdate(api: Pick<Api, 'updateStatus' | 'checkUpdate'>) {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  // a stubbed api without these methods (tests, an old build) simply has no update info
  const refresh = useCallback(() => { void Promise.resolve().then(() => api.updateStatus()).then(setStatus).catch(() => {}); }, [api]);
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 30 * 60_000);
    window.addEventListener('focus', refresh);
    return () => { clearInterval(t); window.removeEventListener('focus', refresh); };
  }, [refresh]);
  const checkNow = useCallback(async () => { try { setStatus(await api.checkUpdate()); } catch { refresh(); } }, [api, refresh]);
  return { status, checkNow, refresh };
}
export type UpdateHandle = { status: UpdateStatus | null; checkNow: () => Promise<void>;
  /** open the update window (release notes, Update now) */
  open?: () => void };

/** a newer release is announced once per browser with a desktop notice */
const ANNOUNCED_KEY = 'av-update-announced';
/** the version to announce now, or null (nothing newer, or this one was announced already) */
export function updateToAnnounce(st: UpdateStatus | null): string | null {
  const v = st?.available ? st.latest?.version ?? null : null;
  if (!v) return null;
  try { if (localStorage.getItem(ANNOUNCED_KEY) === v) return null; } catch { /* no storage: announce */ }
  return v;
}
export function markAnnounced(v: string): void { try { localStorage.setItem(ANNOUNCED_KEY, v); } catch { /* ignore */ } }

/**
 * Release notes as release-please writes them, made readable in the dialog (our Markdown has no links):
 * no version heading (the dialog title has it), no commit-hash links, other links keep their text,
 * and nothing after a `---` line (the "Run this version" footer — the dialog shows its own command).
 */
export function cleanNotes(md: string): string {
  const cut = md.split(/\r?\n/);
  const end = cut.findIndex(l => l.trim() === '---');
  return (end >= 0 ? cut.slice(0, end) : cut)
    .filter(l => !/^#{1,3}\s*\[?v?\d+\.\d+\.\d+\]?(\(.*?\))?(\s*\(\d{4}-\d{2}-\d{2}\))?\s*$/.test(l.trim()))
    .join('\n')
    .replace(/\s*\(\[[0-9a-f]{7,40}\]\([^)]*\)\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    // GitHub keeps HTML entities in the body (">99%" arrives as "&gt;99%"); the notes render as text, so decode them (&amp; last)
    .replace(/&(gt|lt|quot|#39);/g, (_, e: string) => ({ gt: '>', lt: '<', quot: '"', '#39': "'" } as Record<string, string>)[e])
    .replace(/&amp;/g, '&');
}

/** "Update now" started in this browser (sessionStorage survives the reload after the restart) */
const STARTED_KEY = 'av-update-started';
export function markUpdateStarted(at: number): void { try { sessionStorage.setItem(STARTED_KEY, String(at)); } catch { /* ignore */ } }
export function updateStartedAt(): number | null { try { const v = Number(sessionStorage.getItem(STARTED_KEY)); return v > 0 ? v : null; } catch { return null; } }
export function clearUpdateStarted(): void { try { sessionStorage.removeItem(STARTED_KEY); } catch { /* ignore */ } }

/** once the dashboard is back: how the update this browser started ended (null = nothing to tell yet) */
export function updateOutcome(startedAt: number | null, lastRun: UpdateStatus['lastRun']): { ok: boolean; text: string } | null {
  if (startedAt === null || !lastRun || lastRun.at < startedAt || lastRun.state === 'running') return null;
  return lastRun.state === 'ok'
    ? { ok: true, text: `Agent Monitor updated to v${lastRun.version}` }
    : { ok: false, text: `The update did not finish: ${lastRun.message}` };
}

/**
 * While an update this page started runs: helper/update.sh's step (GET /api/update → lastRun) and its console
 * (GET /api/update/log), every second. A server that does not answer is being rebuilt and restarted.
 * Polling stops once the run started at or after `startedAt` is over. null = no update started here.
 */
export function useUpdateProgress(api: { updateStatus: () => Promise<UpdateStatus>; updateLog: () => Promise<{ lines: string[] }> }, startedAt: number | null) {
  const [p, setP] = useState<{ lastRun: NonNullable<UpdateStatus['lastRun']> | null; log: string[]; offline: boolean; stalled?: boolean } | null>(null);
  useEffect(() => {
    if (startedAt === null) { setP(null); return; }
    let stop = false;
    setP(cur => cur ?? { lastRun: null, log: [], offline: false });
    const tick = async () => {
      // no result after 15 minutes: stop polling and say so (git or docker may hang on something outside our reach)
      if (Date.now() - startedAt > 15 * 60_000) { stop = true; clearInterval(t); setP(cur => ({ lastRun: cur?.lastRun ?? null, log: cur?.log ?? [], offline: false, stalled: true })); return; }
      try {
        const [s, l] = await Promise.all([api.updateStatus(), api.updateLog()]);
        if (stop) return;
        const run = s.lastRun && s.lastRun.at >= startedAt ? s.lastRun : null;
        setP({ lastRun: run, log: l.lines, offline: false });
        if (run && run.state !== 'running') { stop = true; clearInterval(t); }
      } catch { if (!stop) setP(cur => ({ lastRun: cur?.lastRun ?? null, log: cur?.log ?? [], offline: true })); }
    };
    const t = setInterval(() => { void tick(); }, 1000);
    return () => { stop = true; clearInterval(t); };
  }, [api, startedAt]);
  return p;
}
