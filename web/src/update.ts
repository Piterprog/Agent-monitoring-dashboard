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
export type UpdateHandle = { status: UpdateStatus | null; checkNow: () => Promise<void> };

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
    .trim();
}
