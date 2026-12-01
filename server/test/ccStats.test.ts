import { describe, it, expect } from 'vitest';
import { ccStats } from '../src/api/ccStats.js';

const cache = {
  lastComputedDate: '2026-11-30', firstSessionDate: '2026-08-10T09:00:00Z', totalSessions: 121, totalMessages: 5000,
  longestSession: { sessionId: 'x', timestamp: '2026-11-02T10:00:00Z', duration: 28 * 86_400_000 + 3_780_000, messageCount: 900 },
  dailyActivity: [
    { date: '2026-11-25', messageCount: 10, sessionCount: 1, toolCallCount: 3 },
    { date: '2026-11-26', messageCount: 40, sessionCount: 2, toolCallCount: 9 },
    { date: '2026-11-28', messageCount: 5, sessionCount: 1, toolCallCount: 1 },
    { date: '2026-11-29', messageCount: 7, sessionCount: 1, toolCallCount: 2 },
    { date: '2026-11-30', messageCount: 9, sessionCount: 3, toolCallCount: 4 },
  ],
  dailyModelTokens: [{ date: '2026-11-26', tokensByModel: { 'claude-opus-5-5': 900, 'claude-haiku-5-5': 100 } }, { date: '2026-10-01', tokensByModel: { 'claude-fable-5': 5000 } }],
  modelUsage: {
    'claude-opus-5-5': { inputTokens: 100, outputTokens: 300, cacheReadInputTokens: 9000, cacheCreationInputTokens: 600, costUSD: 12 },
    'claude-fable-5': { inputTokens: 10, outputTokens: 20, cacheReadInputTokens: 50, cacheCreationInputTokens: 20, costUSD: 1 },
  },
};

describe('ccStats (Claude Code /stats, from its own stats-cache.json)', () => {
  it('all time: favourite model, total tokens, sessions, longest session, active days, streaks, busiest day, token mix, the calendar', () => {
    const r = ccStats(cache, 'all', '2026-11-30');
    expect(r.favoriteModel).toBe('claude-opus-5-5');
    expect(r.totalTokens).toBe(100 + 300 + 9000 + 600 + 10 + 20 + 50 + 20);
    expect(r.sessions).toBe(121);
    expect(r.longestSessionMs).toBe(28 * 86_400_000 + 3_780_000);
    expect(r.activeDays).toBe(5);
    expect(r.spanDays).toBe(113); // Aug 10 → Nov 30
    expect(r.longestStreak).toBe(3); // 28, 29, 30
    expect(r.currentStreak).toBe(3);
    expect(r.mostActiveDay).toBe('2026-11-26');
    expect(r.tokens).toEqual({ input: 110, output: 320, cacheRead: 9050, cacheWrite: 620 });
    expect(r.days.find(d => d.date === '2026-11-26')!.messages).toBe(40);
    expect(r.asOf).toBe('2026-11-30');
  });
  it('last 7 days: counts only those days; favourite model and tokens from the daily model tokens', () => {
    const r = ccStats(cache, 7, '2026-11-30');
    expect(r.sessions).toBe(8);
    expect(r.activeDays).toBe(5);
    expect(r.favoriteModel).toBe('claude-opus-5-5');
    expect(r.totalTokens).toBe(1000);
    expect(r.tokens).toBeNull(); // the split is only kept for all time
    expect(r.longestSessionMs).toBeNull();
  });
  it('no or broken cache: null', () => {
    expect(ccStats(null, 'all', '2026-11-30')).toBeNull();
    expect(ccStats({ dailyActivity: 'x' }, 'all', '2026-11-30')).toBeNull();
  });
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readCcStats, parsePeriod } from '../src/api/ccStats.js';
describe('readCcStats (the file on disk)', () => {
  it('reads <claudeDir>/stats-cache.json; a missing or broken file is null', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccs-'));
    expect(readCcStats(dir, 'all', '2026-11-30')).toBeNull();
    fs.writeFileSync(path.join(dir, 'stats-cache.json'), '{oops');
    expect(readCcStats(dir, 'all', '2026-11-30')).toBeNull();
    fs.writeFileSync(path.join(dir, 'stats-cache.json'), JSON.stringify(cache));
    expect(readCcStats(dir, 30, '2026-11-30')!.sessions).toBe(8);
  });
  it('the period is all / 7 / 30, anything else is all', () => {
    expect([parsePeriod('7'), parsePeriod('30'), parsePeriod('all'), parsePeriod('x'), parsePeriod(undefined)]).toEqual([7, 30, 'all', 'all', 'all']);
  });
});

describe('ccStats fixes from QA', () => {
  const base = { lastComputedDate: '2026-11-28', firstSessionDate: '2026-11-29T02:00:00Z', totalSessions: 1, modelUsage: {} };
  it('the current streak falls back to the stats file\'s own last day when it lags behind today', () => {
    const dailyActivity = ['2026-11-26', '2026-11-27', '2026-11-28'].map(date => ({ date, messageCount: 1, sessionCount: 1, toolCallCount: 0 }));
    expect(ccStats({ ...base, dailyActivity }, 'all', '2026-12-01')!.currentStreak).toBe(3);
  });
  it('active days count from the first day of use, not before (30 days, started 3 days ago → x/3)', () => {
    const dailyActivity = ['2026-11-29', '2026-12-01'].map(date => ({ date, messageCount: 1, sessionCount: 1, toolCallCount: 0 }));
    const r = ccStats({ ...base, dailyActivity }, 30, '2026-12-01')!;
    expect(r.spanDays).toBe(3);
  });
  it('the all-time span starts at the earlier of the first session (UTC) and the first active (local) day', () => {
    const dailyActivity = [{ date: '2026-11-28', messageCount: 1, sessionCount: 1, toolCallCount: 0 }];
    expect(ccStats({ ...base, firstSessionDate: '2026-11-29T02:00:00Z', dailyActivity }, 'all', '2026-12-01')!.spanDays).toBe(4);
  });
});
