import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { CcStats } from '@av/shared';
import { StatsCard, statTiles, calendarDays } from './Stats';

const st: CcStats = {
  period: 'all', asOf: '2026-11-30', favoriteModel: 'claude-opus-5-5', totalTokens: 11_936_892_038, sessions: 121,
  longestSessionMs: 28 * 86_400_000 + 3_780_000, activeDays: 72, spanDays: 113, longestStreak: 21, currentStreak: 3,
  mostActiveDay: '2026-11-26', tokens: { input: 104_133, output: 37_365_495, cacheRead: 11_722_422_216, cacheWrite: 177_000_194 },
  days: [{ date: '2026-11-26', messages: 40, sessions: 2, tools: 9 }, { date: '2026-11-30', messages: 9, sessions: 3, tools: 4 }],
};

describe('statTiles (Claude Code /stats, the same eight answers)', () => {
  it('names and values like /stats', () => {
    const t = Object.fromEntries(statTiles(st).map(x => [x.label, x.value]));
    expect(t['Favorite model']).toBe('Opus 5.5');
    expect(t['All tokens incl. cache reads']).toBe('11.9B'); // not the dashboard's "tokens" (which leave cache reads out)
    expect(t['Sessions']).toBe('121');
    expect(t['Longest session']).toBe('28d 1h 3m');
    expect(t['Active days']).toBe('72/113');
    expect(t['Longest streak']).toBe('21 days');
    expect(t['Current streak']).toBe('3 days');
    expect(t['Most active day']).toBe('26 Nov'); // the app's own date style
  });
  it('unknowns are a dash, never 0', () => {
    const t = Object.fromEntries(statTiles({ ...st, favoriteModel: null, longestSessionMs: null, mostActiveDay: null }).map(x => [x.label, x.value]));
    expect([t['Favorite model'], t['Longest session'], t['Most active day']]).toEqual(['—', '—', '—']);
  });
});

describe('calendarDays', () => {
  it('all time: the last 53 weeks ending today, every day present (missing days are 0)', () => {
    const d = calendarDays(st, '2026-11-30');
    expect(d.at(-1)).toEqual({ date: '2026-11-30', messages: 9 });
    expect(d.find(x => x.date === '2026-11-27')!.messages).toBe(0);
    expect(d.length).toBeGreaterThanOrEqual(365);
    expect(d.length).toBeLessThanOrEqual(53 * 7);
  });
  it('7 / 30 days: just those days', () => {
    expect(calendarDays({ ...st, period: 7 }, '2026-11-30')).toHaveLength(7);
  });
});

describe('StatsCard', () => {
  it('shows the tiles, the calendar, the token mix; the period switch asks for another period', () => {
    const onPeriod = vi.fn();
    const { container } = render(<StatsCard r={st} period="all" onPeriod={onPeriod} today="2026-11-30" />);
    expect(screen.getByText('Favorite model')).toBeTruthy();
    expect(container.querySelectorAll('.ccs-cal rect').length).toBeGreaterThan(300);
    expect([...container.querySelectorAll('.ccs-mix .k')].map(k => k.textContent)).toEqual(['Input', 'Output', 'Cache writes', 'Cache reads']);
    fireEvent.click(screen.getByRole('radio', { name: '30 days' }));
    expect(onPeriod).toHaveBeenCalledWith(30);
    expect(container.textContent).not.toContain('$');
  });
  it('no stats file yet: says where the numbers come from', () => {
    render(<StatsCard r={null} period="all" onPeriod={() => {}} today="2026-11-30" />);
    expect(screen.getByText(/Claude Code has not written its stats yet/)).toBeTruthy();
  });
});

describe('StatsCard short periods', () => {
  it('7 / 30 days draw one row of day cells (no week grid), each labelled with its day', () => {
    const { container } = render(<StatsCard r={{ ...st, period: 7 }} period={7} onPeriod={() => {}} today="2026-11-30" />);
    const rects = [...container.querySelectorAll('.ccs-cal rect')];
    expect(rects).toHaveLength(7);
    expect(new Set(rects.map(r => r.getAttribute('y'))).size).toBe(1);
    expect(container.querySelector('.ccs-cal.strip')).not.toBeNull();
  });
});

import { big } from './Stats';
describe('Stats fixes from QA', () => {
  it('switching all time → 7 days → all time re-renders without a hooks error', () => {
    const { rerender, container } = render(<StatsCard r={st} period="all" onPeriod={() => {}} today="2026-11-30" />);
    rerender(<StatsCard r={{ ...st, period: 7 }} period={7} onPeriod={() => {}} today="2026-11-30" />);
    expect(container.querySelectorAll('.ccs-cal rect')).toHaveLength(7);
    rerender(<StatsCard r={st} period="all" onPeriod={() => {}} today="2026-11-30" />);
    expect(container.querySelectorAll('.ccs-cal rect').length).toBeGreaterThan(300);
  });
  it('big() rolls over at the unit boundary', () => {
    expect([big(999_950), big(999_960_000), big(999)]).toEqual(['1.0M', '1.0B', '999']);
  });
});
