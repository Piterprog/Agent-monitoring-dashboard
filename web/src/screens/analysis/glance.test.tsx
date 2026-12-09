import { describe, it, expect } from 'vitest';
import { glance } from './Glance';

const H = 3_600_000, NOW = Date.parse('2026-12-01T10:00:00');
const pace = {
  since: NOW - 48 * H, past: [],
  current: {
    fiveHour: { window: 'fiveHour' as const, start: NOW - 2 * H, resetsAt: NOW + 3 * H, usedPct: 26, points: [], forecast: { ratePctPerHour: 5, runsOutAt: null, beforeReset: false }, atResetPct: 41 },
    sevenDay: { window: 'sevenDay' as const, start: NOW - 72 * H, resetsAt: NOW + 96 * H, usedPct: 36.4, points: [], forecast: { ratePctPerHour: 0.9, runsOutAt: NOW + 70 * H, beforeReset: true }, atResetPct: 100 },
  },
};
const rhythm = { days: [{ day: '2026-11-30', activeMin: 300 }, { day: '2026-12-01', activeMin: 90 }, { day: '2026-11-29', activeMin: 0 }], prompts: [], hot: [], totalPrompts: 10 };
const models = { days: [], total: { opus: 0.9, sonnet: 0.1, haiku: 0, fable: 0, other: 0 }, burnKnown: true, opusWork: [] };
const autonomy = { weeks: [{ week: '2026-11-23', prompts: 5, medianTools: 3, maxRun: 40 }, { week: '2026-11-30', prompts: 9, medianTools: 17, maxRun: 504 }] };

describe('glance (the answers first, above the charts)', () => {
  it('leads with the weekly limit and says when it runs out; then the session window, active time, autonomy and the Opus share', () => {
    const g = glance({ pace, rhythm, models, autonomy, now: NOW });
    expect(g.map(t => t.label)).toEqual(['Weekly limit', 'Current session', 'Active time', 'Tool calls per prompt', 'Opus share']);
    expect(g[0]).toMatchObject({ value: 36.4, tone: 'warn' });
    expect(g[0].sub).toMatch(/^runs out Fri, Dec 4, 08:00 · before the reset$/);
    expect(g[1]).toMatchObject({ value: 26, tone: 'ok' });
    expect(g[1].sub).toMatch(/≈41% at the reset/);
    expect(g[2]).toMatchObject({ value: 390 });
    expect(g[2].sub).toBe('2 of 3 days');
    expect(g[3]).toMatchObject({ value: 17 });
    expect(g[3].sub).toBe('up from 3 last week · longest run 504');
    expect(g[4]).toMatchObject({ value: 90 });
  });
  it('leaves out what it cannot know yet instead of showing zeros', () => {
    expect(glance({ pace: null, rhythm: null, models: null, autonomy: null, now: NOW })).toEqual([]);
    const g = glance({ pace: { since: null, current: {}, past: [] }, rhythm, models: null, autonomy: { weeks: [] }, now: NOW });
    expect(g.map(t => t.label)).toEqual(['Active time']);
  });
});

describe('glance: the run-out as a range', () => {
  it('"runs out Thu, Dec 3, 21:00 – Fri, Dec 4, 08:00" when the paces disagree', () => {
    const wk = { ...pace.current.sevenDay, forecast: { ratePctPerHour: 0.9, runsOutAt: NOW + 70 * H, beforeReset: true, range: { early: NOW + 59 * H, late: NOW + 70 * H } } };
    const g = glance({ pace: { ...pace, current: { sevenDay: wk } }, rhythm: null, models: null, autonomy: null, now: NOW });
    expect(g[0].sub).toBe('runs out Thu, Dec 3, 21:00 – Fri, Dec 4, 08:00 · before the reset');
  });
});

describe('glance: a range within one day', () => {
  it('names the day once', () => {
    const wk = { ...pace.current.sevenDay, forecast: { ratePctPerHour: 0.9, runsOutAt: NOW + 70 * H, beforeReset: true, range: { early: NOW + 54 * H, late: NOW + 58 * H } } };
    const g = glance({ pace: { ...pace, current: { sevenDay: wk } }, rhythm: null, models: null, autonomy: null, now: NOW });
    expect(g[0].sub).toBe('runs out Thu, Dec 3, 16:00–20:00 · before the reset');
  });
});

describe('Glance while a period loads', () => {
  it('dims the tiles and says so, instead of showing the previous period as current', async () => {
    const { render } = await import('@testing-library/react');
    const { Glance } = await import('./Glance');
    const tile = { label: 'Active time', value: 60, format: (n: number) => `${n}m`, sub: 'x', tone: 'plain' as const };
    const { container } = render(<Glance tiles={[tile]} busy />);
    const s = container.querySelector('section.glance')!;
    expect(s.classList.contains('busy')).toBe(true);
    expect(s.getAttribute('aria-busy')).toBe('true');
  });
});
