import { describe, it, expect } from 'vitest';
import { forecast } from '../src/live/forecast.js';
import { openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';

const NOW = Date.parse('2026-11-30T14:00:00Z'), M = 60_000, H = 3_600_000;
const s = (minAgo: number, usedPct: number, resetsAt: number) => ({ ts: NOW - minAgo * M, window: 'fiveHour' as const, usedPct, resetsAt });

describe('forecast', () => {
  it('40% → 50% in 30 min runs out in 2.5 h: before a reset 3 h away', () => {
    const r = forecast([s(30, 40, NOW + 3 * H), s(0, 50, NOW + 3 * H)], { usedPct: 50, resetsAt: NOW + 3 * H }, NOW, 'fiveHour');
    if ('insufficient' in r) throw new Error('expected a forecast');
    expect(r.ratePctPerHour).toBeCloseTo(20, 5);
    expect(r.runsOutAt).toBeCloseTo(NOW + 2.5 * H, -3);
    expect(r.beforeReset).toBe(true);
  });
  it('the same pace with the reset 1 h away lasts until the reset', () => {
    const r = forecast([s(30, 40, NOW + H), s(0, 50, NOW + H)], { usedPct: 50, resetsAt: NOW + H }, NOW, 'fiveHour');
    expect(r).toMatchObject({ beforeReset: false });
  });
  it('one sample, or samples only 2 min apart, 5 min into the window: not enough data', () => {
    const R = NOW + 5 * H - 5 * M;
    expect(forecast([s(0, 50, R)], { usedPct: 50, resetsAt: R }, NOW, 'fiveHour')).toEqual({ insufficient: true });
    expect(forecast([s(2, 49, R), s(0, 50, R)], { usedPct: 50, resetsAt: R }, NOW, 'fiveHour')).toEqual({ insufficient: true });
  });
  it('5-hour without recent samples falls back to the average since the window started', () => {
    // window started 2 h ago (reset in 3 h), 30% used → 15 %/h → 70% left lasts 4h40m: after the reset
    const r = forecast([], { usedPct: 30, resetsAt: NOW + 3 * H }, NOW, 'fiveHour');
    if ('insufficient' in r) throw new Error('expected a forecast');
    expect(r.ratePctPerHour).toBeCloseTo(15, 5);
    expect(r.runsOutAt).toBeCloseTo(NOW + (70 / 15) * H, -3);
    expect(r.beforeReset).toBe(false);
  });
});

describe('forecast: weekly window', () => {
  const RESET = NOW + 5 * 24 * H; // 2 days into the 7-day window
  it('uses the average pace since the window started, not a recent burst', () => {
    const burst = [{ ts: NOW - 30 * M, window: 'sevenDay' as const, usedPct: 18, resetsAt: RESET }, { ts: NOW, window: 'sevenDay' as const, usedPct: 19, resetsAt: RESET }];
    const r = forecast(burst, { usedPct: 19, resetsAt: RESET }, NOW, 'sevenDay');
    if ('insufficient' in r) throw new Error('expected a forecast');
    expect(r.ratePctPerHour).toBeCloseTo(19 / 48, 5); // ≈ 0.396 %/h
    expect(r.runsOutAt).toBeCloseTo(NOW + (81 / (19 / 48)) * H, -3);
    expect(r.beforeReset).toBe(false);
  });
  it('needs no samples, but at least 1 h into the window', () => {
    expect(forecast([], { usedPct: 19, resetsAt: RESET }, NOW, 'sevenDay')).toMatchObject({ beforeReset: false });
    expect(forecast([], { usedPct: 3, resetsAt: NOW + 7 * 24 * H - 30 * M }, NOW, 'sevenDay')).toEqual({ insufficient: true });
  });
  it('a heavy week runs out before the reset; nothing used never runs out', () => {
    const r = forecast([], { usedPct: 60, resetsAt: RESET }, NOW, 'sevenDay'); // 1.25 %/h → 32 h left, reset in 120 h
    expect(r).toMatchObject({ beforeReset: true });
    expect(forecast([], { usedPct: 0, resetsAt: RESET }, NOW, 'sevenDay')).toMatchObject({ runsOutAt: null, beforeReset: false });
  });
  it('samples of the previous window are ignored', () => {
    const r = forecast([s(28, 90, NOW - 10 * M), s(20, 95, NOW - 10 * M), s(3, 2, NOW + 5 * H)], { usedPct: 2, resetsAt: NOW + 5 * H }, NOW, 'fiveHour');
    expect(r).toEqual({ insufficient: true });
  });
  it('flat use never runs out', () => {
    expect(forecast([s(30, 40, NOW + H), s(0, 40, NOW + H)], { usedPct: 40, resetsAt: NOW + H }, NOW, 'fiveHour')).toMatchObject({ runsOutAt: null, beforeReset: false });
  });
});

describe('limit samples', () => {
  it('a reading identical to the last one of its window is not stored again', () => {
    const repo = new Repo(openDb(':memory:'));
    expect(repo.addLimitSample({ ts: 1, window: 'fiveHour', usedPct: 10, resetsAt: 99 })).toBe(true);
    expect(repo.addLimitSample({ ts: 2, window: 'fiveHour', usedPct: 10, resetsAt: 99 })).toBe(false);
    expect(repo.addLimitSample({ ts: 3, window: 'fiveHour', usedPct: 11, resetsAt: 99 })).toBe(true);
    expect(repo.addLimitSample({ ts: 3, window: 'sevenDay', usedPct: 11, resetsAt: 99 })).toBe(true);
    expect(repo.limitSamples('fiveHour', 0).map(x => x.usedPct)).toEqual([10, 11]);
  });
});

describe('forecast margin', () => {
  it('running out within 10 minutes of the reset is not "before the reset" (no pointless warning)', () => {
    const R = NOW + 32 * M; // the pace reaches 100% at NOW + 30 min, 2 min before the reset
    // 5-hour window, flat-out pace that reaches 100% 2 min before the reset
    const r = forecast([s(30, 40, R), s(0, 70, R)], { usedPct: 70, resetsAt: R }, NOW, 'fiveHour');
    if ('insufficient' in r) throw new Error('expected a forecast');
    expect(r.runsOutAt! > R - 10 * M).toBe(true);
    expect(r.beforeReset).toBe(false);
  });
});

describe('stale readings from other sessions', () => {
  // Every Claude Code session writes limits.json from its own last API reply: an idle session reports an old, lower %.
  // Within one window the used % only grows, so a lower reading is stale and must not bend the forecast.
  it('a lower reading of the same window is ignored by the 5-hour slope', () => {
    const R = NOW + 50 * M;
    const pts = [s(28, 49, R), s(27, 10, R), s(26, 52, R), s(18, 24, R), s(14, 55, R), s(7, 58, R), s(1, 61, R)];
    const r = forecast(pts, { usedPct: 61, resetsAt: R }, NOW, 'fiveHour');
    if ('insufficient' in r) throw new Error('expected a forecast');
    expect(r.ratePctPerHour).toBeGreaterThan(20);
    expect(r.ratePctPerHour).toBeLessThan(30); // ≈ 26 %/h from 49 → 61 in 27 min, not ≈ 41 with the stale 10% and 24%
    expect(r.beforeReset).toBe(false);
  });
});

import { trackLimits } from '../src/live/limitsTrack.js';
describe('trackLimits keeps the highest reading of the current window', () => {
  const R5 = NOW + 2 * H, R7 = NOW + 5 * 24 * H;
  it('a stale lower reading (another session) shows the known higher %, not a drop', () => {
    const repo = new Repo(openDb(':memory:'));
    trackLimits(repo, { ts: NOW - 5 * M, fiveHour: { usedPct: 54, resetsAt: R5 }, sevenDay: { usedPct: 20, resetsAt: R7 }, stale: false }, NOW - 5 * M);
    const out = trackLimits(repo, { ts: NOW, fiveHour: { usedPct: 24, resetsAt: R5 }, sevenDay: { usedPct: 12, resetsAt: R7 }, stale: false }, NOW)!;
    expect(out.fiveHour!.usedPct).toBe(54);
    expect(out.sevenDay!.usedPct).toBe(20);
  });
  it('a reading of a new window is taken as is', () => {
    const repo = new Repo(openDb(':memory:'));
    trackLimits(repo, { ts: NOW - 5 * M, fiveHour: { usedPct: 90, resetsAt: NOW - M }, stale: false }, NOW - 5 * M);
    const out = trackLimits(repo, { ts: NOW, fiveHour: { usedPct: 3, resetsAt: NOW + 5 * H }, stale: false }, NOW)!;
    expect(out.fiveHour!.usedPct).toBe(3);
  });
  it('a stale reading of the previous window does not hide the current one', () => {
    const repo = new Repo(openDb(':memory:'));
    trackLimits(repo, { ts: NOW - 5 * M, fiveHour: { usedPct: 7, resetsAt: R5 }, stale: false }, NOW - 5 * M);
    const out = trackLimits(repo, { ts: NOW, fiveHour: { usedPct: 96, resetsAt: NOW - 3 * H }, stale: false }, NOW)!;
    expect(out.fiveHour).toEqual({ usedPct: 7, resetsAt: R5 });
  });
  it('per-model weekly limits pass through to the snapshot (no forecast, no samples)', () => {
    const repo = new Repo(openDb(':memory:'));
    const out = trackLimits(repo, { ts: NOW, sevenDaySonnet: { usedPct: 12, resetsAt: R7 }, modelScoped: [{ name: 'Opus', usedPct: 4, resetsAt: R7 }], stale: false }, NOW)!;
    expect(out.sevenDaySonnet).toEqual({ usedPct: 12, resetsAt: R7 });
    expect(out.modelScoped).toEqual([{ name: 'Opus', usedPct: 4, resetsAt: R7 }]);
    expect(out.forecast).toBeUndefined();
  });
});

describe('forecast range', () => {
  const H = 3_600_000;
  it('5-hour: the earliest and latest run-out from the 15, 30 and 60 minute paces (an honest spread, not one point)', () => {
    const now = 10 * H, resetsAt = now + 3 * H;
    // slow an hour ago, faster lately
    const s = [0, 15, 30, 45, 50, 55].map((m, i) => ({ ts: now - (60 - m) * 60_000, window: 'fiveHour' as const, usedPct: [20, 22, 24, 26, 30, 34][i], resetsAt }));
    const f = forecast(s, { usedPct: 38, resetsAt }, now, 'fiveHour');
    if ('insufficient' in f) throw new Error('no forecast');
    expect(f.range).toBeDefined();
    expect(f.range!.early).toBeLessThan(f.range!.late);
    expect(f.runsOutAt).toBeGreaterThanOrEqual(f.range!.early);
    expect(f.runsOutAt).toBeLessThanOrEqual(f.range!.late);
  });
  it('weekly: the average since the window began and the last day\'s pace bound the range', () => {
    const now = 100 * H, resetsAt = now + 80 * H, start = resetsAt - 168 * H;
    const s = [{ ts: now - 30 * H, window: 'sevenDay' as const, usedPct: 20, resetsAt }, { ts: now - 24 * H, window: 'sevenDay' as const, usedPct: 22, resetsAt }];
    const f = forecast(s, { usedPct: 40, resetsAt }, now, 'sevenDay');
    if ('insufficient' in f) throw new Error('no forecast');
    expect(f.range!.early).toBeLessThan(f.range!.late);
    void start;
  });
});
