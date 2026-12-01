import { describe, it, expect, vi } from 'vitest';
import { daySummaryDue, deliverDaySummary, localDate } from './daySummaryNotice';

const at = (hm: string, d = '2026-11-30') => new Date(`${d}T${hm}:00`); // local time
const ON = { notifyDaySummary: true, daySummaryAt: '18:00' };

describe('daySummaryDue', () => {
  it('from the chosen local time on, once per local day; never when off', () => {
    expect(daySummaryDue(ON, at('17:59'), null)).toBeNull();
    expect(daySummaryDue(ON, at('18:00'), null)).toBe('2026-11-30');
    expect(daySummaryDue(ON, at('23:30'), null)).toBe('2026-11-30');
    expect(daySummaryDue(ON, at('19:00'), '2026-11-30')).toBeNull();
    expect(daySummaryDue(ON, at('18:01', '2026-12-01'), '2026-11-30')).toBe('2026-12-01');
    // after midnight it waits for the evening again
    expect(daySummaryDue(ON, at('00:30', '2026-12-01'), '2026-11-30')).toBeNull();
    expect(daySummaryDue({ ...ON, notifyDaySummary: false }, at('20:00'), null)).toBeNull();
    expect(daySummaryDue({ notifyDaySummary: true, daySummaryAt: 'junk' }, at('20:00'), null)).toBeNull();
    expect(localDate(at('00:05', '2027-01-01'))).toBe('2027-01-01');
  });
});

describe('deliverDaySummary', () => {
  const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };

  it('one notification with the server\'s headline, then not again that day (shared by every tab)', async () => {
    const storage = mem();
    const get = vi.fn().mockResolvedValue({ headline: 'Today: 3 sessions · $4.20 · 1 unfinished', date: '2026-11-30' });
    const notify = vi.fn(() => true);
    expect(await deliverDaySummary({ settings: ON, now: at('18:00'), get, notify, storage })).toBe(true);
    expect(get.mock.calls[0][0]).toMatch(/^\/api\/day\?tz=-?\d+&tzName=/);
    expect(notify).toHaveBeenCalledWith('Today: 3 sessions · $4.20 · 1 unfinished', '2026-11-30');
    // another tab, or the next tick
    expect(await deliverDaySummary({ settings: ON, now: at('18:01'), get, notify, storage })).toBe(false);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('nothing before the time, nothing when off; a failed load or a notification that could not show tries again later', async () => {
    const storage = mem();
    const notify = vi.fn(() => true);
    const get = vi.fn().mockRejectedValue(new Error('down'));
    expect(await deliverDaySummary({ settings: ON, now: at('12:00'), get, notify, storage })).toBe(false);
    expect(await deliverDaySummary({ settings: { ...ON, notifyDaySummary: false }, now: at('19:00'), get, notify, storage })).toBe(false);
    expect(get).not.toHaveBeenCalled();
    expect(await deliverDaySummary({ settings: ON, now: at('19:00'), get, notify, storage })).toBe(false);
    get.mockResolvedValue({ headline: 'Today: 1 session · $0.10 · 0 unfinished' });
    expect(await deliverDaySummary({ settings: ON, now: at('19:01'), get, notify: () => false, storage })).toBe(false);
    expect(await deliverDaySummary({ settings: ON, now: at('19:02'), get, notify, storage })).toBe(true);
  });
});
