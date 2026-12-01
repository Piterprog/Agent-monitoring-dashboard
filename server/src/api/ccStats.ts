/** Claude Code's own `/stats`, recomputed from its stats-cache.json (numbers and dates only — nothing else is read). */
import type { CcStats, CcStatsDay, StatsPeriod } from '@av/shared';
export type { CcStats, StatsPeriod };

const DAY = 86_400_000;
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const dayMs = (d: string) => Date.parse(`${d}T00:00:00Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function ccStats(cache: unknown, period: StatsPeriod, today: string): CcStats | null {
  if (!cache || typeof cache !== 'object') return null;
  const c = cache as Record<string, unknown>;
  if (!Array.isArray(c.dailyActivity)) return null;
  const end = isDate(today) ? today : iso(Date.now());
  const from = period === 'all' ? null : iso(dayMs(end) - (period - 1) * DAY);
  const inRange = (d: string) => d <= end && (from === null || d >= from);

  const days: CcStatsDay[] = [];
  for (const r of c.dailyActivity as unknown[]) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    if (!isDate(o.date) || !inRange(o.date)) continue;
    days.push({ date: o.date, messages: num(o.messageCount), sessions: num(o.sessionCount), tools: num(o.toolCallCount) });
  }
  days.sort((a, b) => a.date.localeCompare(b.date));
  const active = days.filter(d => d.messages > 0 || d.sessions > 0);
  const activeSet = new Set(active.map(d => d.date));

  let longestStreak = 0, run = 0, prev: string | null = null;
  for (const d of active) {
    run = prev && dayMs(d.date) - dayMs(prev) === DAY ? run + 1 : 1;
    longestStreak = Math.max(longestStreak, run);
    prev = d.date;
  }
  const streakFrom = (anchor: string) => {
    let n = 0, cur = activeSet.has(anchor) ? dayMs(anchor) : dayMs(anchor) - DAY;
    while (activeSet.has(iso(cur)) && (from === null || iso(cur) >= from)) { n++; cur -= DAY; }
    return n;
  };
  // anchored at today; when Claude Code's file lags (its last computed day is behind), at that day instead
  const asOf = isDate(c.lastComputedDate) ? c.lastComputedDate : null;
  let currentStreak = streakFrom(end);
  if (!currentStreak && asOf && asOf < end) currentStreak = streakFrom(asOf);

  const mostActiveDay = active.reduce<CcStatsDay | null>((b, d) => (!b || d.messages > b.messages ? d : b), null)?.date ?? null;

  // the first session is a UTC timestamp, activity days are local: take the earlier of the two
  const firstRaw = typeof c.firstSessionDate === 'string' ? c.firstSessionDate.slice(0, 10) : null;
  const firstActive = days.find(d => d.messages > 0 || d.sessions > 0)?.date ?? null;
  const allDays = (c.dailyActivity as unknown[]).map(r => (r && typeof r === 'object' ? (r as Record<string, unknown>).date : null)).filter(isDate).sort();
  const firstUse = [isDate(firstRaw) ? firstRaw : null, allDays[0] ?? null, firstActive].filter((x): x is string => !!x).sort()[0] ?? end;
  const startDay = from && from > firstUse ? from : firstUse;
  const spanDays = Math.max(1, Math.round((dayMs(end) - dayMs(startDay)) / DAY) + 1);

  const byModel = new Map<string, number>();
  let tokens: CcStats['tokens'] = null, totalTokens = 0, sessions = 0, longestSessionMs: number | null = null;
  if (period === 'all') {
    tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    const mu = c.modelUsage && typeof c.modelUsage === 'object' ? (c.modelUsage as Record<string, unknown>) : {};
    for (const [model, u] of Object.entries(mu)) {
      if (!u || typeof u !== 'object') continue;
      const o = u as Record<string, unknown>;
      const t = { input: num(o.inputTokens), output: num(o.outputTokens), cacheRead: num(o.cacheReadInputTokens), cacheWrite: num(o.cacheCreationInputTokens) };
      tokens.input += t.input; tokens.output += t.output; tokens.cacheRead += t.cacheRead; tokens.cacheWrite += t.cacheWrite;
      byModel.set(model, t.input + t.output + t.cacheRead + t.cacheWrite);
    }
    totalTokens = tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite;
    sessions = num(c.totalSessions) || days.reduce((a, d) => a + d.sessions, 0);
    const ls = c.longestSession as Record<string, unknown> | undefined;
    longestSessionMs = ls && typeof ls === 'object' && num(ls.duration) > 0 ? num(ls.duration) : null;
  } else {
    for (const r of Array.isArray(c.dailyModelTokens) ? (c.dailyModelTokens as unknown[]) : []) {
      if (!r || typeof r !== 'object') continue;
      const o = r as Record<string, unknown>;
      if (!isDate(o.date) || !inRange(o.date) || !o.tokensByModel || typeof o.tokensByModel !== 'object') continue;
      for (const [m, n] of Object.entries(o.tokensByModel as Record<string, unknown>)) byModel.set(m, (byModel.get(m) ?? 0) + num(n));
    }
    totalTokens = [...byModel.values()].reduce((a, b) => a + b, 0);
    sessions = days.reduce((a, d) => a + d.sessions, 0);
  }
  const favoriteModel = [...byModel.entries()].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

  return {
    period, asOf: isDate(c.lastComputedDate) ? c.lastComputedDate : null, favoriteModel, totalTokens, sessions, longestSessionMs,
    activeDays: active.length, spanDays, longestStreak, currentStreak, mostActiveDay, tokens, days,
  };
}

import fs from 'node:fs';
import path from 'node:path';
export const parsePeriod = (v: unknown): StatsPeriod => (v === '7' ? 7 : v === '30' ? 30 : 'all');
/** reads <claudeDir>/stats-cache.json (read-only); missing or broken → null */
export function readCcStats(claudeDir: string, period: StatsPeriod, today: string): CcStats | null {
  try { return ccStats(JSON.parse(fs.readFileSync(path.join(claudeDir, 'stats-cache.json'), 'utf8')), period, today); } catch { return null; }
}
