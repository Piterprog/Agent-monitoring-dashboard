import { useEffect, useRef } from 'react';
import type { Settings } from '@av/shared';

/** the local day the evening summary was last shown, shared by every tab of this browser */
const SHOWN_KEY = 'av-day-summary-shown';
const p2 = (n: number) => String(n).padStart(2, '0');

/** "2026-11-30" — the browser's local calendar day */
export const localDate = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;

/** The local day whose summary is due now (the chosen time has passed and it was not shown yet), or null. */
export function daySummaryDue(s: Pick<Settings, 'notifyDaySummary' | 'daySummaryAt'>, now: Date, lastShown: string | null): string | null {
  if (!s.notifyDaySummary || !/^([01]\d|2[0-3]):[0-5]\d$/.test(s.daySummaryAt)) return null;
  const date = localDate(now);
  if (lastShown === date) return null;
  return `${p2(now.getHours())}:${p2(now.getMinutes())}` >= s.daySummaryAt ? date : null;
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/**
 * Shows the evening summary once per local day: the line comes from GET /api/day ("Today: 3 sessions · $4.20 · 1 unfinished").
 * The day is claimed before the request (so a second tab skips it) and given back when the load or the notification failed.
 */
export async function deliverDaySummary(o: {
  settings: Pick<Settings, 'notifyDaySummary' | 'daySummaryAt'>; now: Date; storage: Store;
  get: <T>(url: string) => Promise<T>; notify: (headline: string, date: string) => boolean;
}): Promise<boolean> {
  let last: string | null = null;
  try { last = o.storage.getItem(SHOWN_KEY); } catch { /* private mode: this tab only */ }
  const date = daySummaryDue(o.settings, o.now, last);
  if (!date) return false;
  const claim = (v: string | null) => { try { o.storage.setItem(SHOWN_KEY, v ?? ''); } catch { /* ignore */ } };
  claim(date);
  let tzName = '';
  try { tzName = Intl.DateTimeFormat().resolvedOptions().timeZone ?? ''; } catch { /* the offset is enough */ }
  try {
    const d = await o.get<{ headline?: unknown }>(`/api/day?tz=${o.now.getTimezoneOffset()}&tzName=${encodeURIComponent(tzName)}&date=${date}`);
    if (typeof d?.headline === 'string' && d.headline && o.notify(d.headline, date)) return true;
  } catch { /* the dashboard did not answer: try again on the next tick */ }
  claim(last);
  return false;
}

/** App-level: checks every 30 s while a dashboard tab is open (Settings → Notifications → Day summary). */
export function useDaySummaryNotice(settings: Settings | null, get: <T>(url: string) => Promise<T>, onClick: () => void): void {
  const ref = useRef({ settings, onClick });
  ref.current = { settings, onClick };
  const on = !!settings?.notifyDaySummary;
  useEffect(() => {
    if (!on) return;
    const tick = () => {
      const s = ref.current.settings;
      if (!s || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
      void deliverDaySummary({ settings: s, now: new Date(), get, storage: localStorage, notify: (headline, date) => {
        const n = new Notification('Agent Monitor — day summary', { body: headline, tag: `av-day-${date}`, icon: '/favicon.svg' });
        n.onclick = () => { window.focus(); ref.current.onClick(); n.close(); };
        return true;
      } });
    };
    tick();
    const t = setInterval(tick, 30_000);
    return () => clearInterval(t);
  }, [on, get]);
}
