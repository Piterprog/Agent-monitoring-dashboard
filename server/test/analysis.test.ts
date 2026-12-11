import { describe, it, expect } from 'vitest';
import { openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import { autonomy, delegation, limitPace, modelFamily, modelMix, repoRoot, rhythm, weekSplit } from '../src/api/analysis.js';
import { purgeExpired } from '../src/retention.js';
import type { AvEvent, Limits, UsageRec } from '@av/shared';

const MIN = 60_000, H = 3_600_000, DAY = 86_400_000;
const NOW = Date.parse('2026-11-30T20:00:00Z'); // a Monday
const UTC = { tzOffsetMin: 0 };
const JLM = { tz: 'Asia/Jerusalem', tzOffsetMin: -120 };

let n = 0;
const ev = (sessionId: string, ts: number, p: Partial<AvEvent> = {}): AvEvent => ({ id: `e${n++}`, ts, sessionId, agentId: 'main', kind: 'tool_call', tool: 'Bash', ...p });
const prompt = (sessionId: string, ts: number) => ev(sessionId, ts, { kind: 'prompt', tool: undefined, target: 'do it' });
const use = (sessionId: string, ts: number, costUsd: number, p: Partial<UsageRec> = {}): UsageRec => ({ key: `u${n++}`, ts, sessionId, agentId: 'main', model: 'claude-opus-5-5', input: 1, output: 1, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 0, costUsd, ...p });

function setup() {
  const repo = new Repo(openDb(':memory:'));
  const sess = (id: string, cwd = '/w/a', name = id) => repo.upsertSession({ id, name, cwd, branch: 'main', source: 'cli', startedAt: NOW - 20 * DAY, lastEventAt: NOW });
  const sample = (window: 'fiveHour' | 'sevenDay', ts: number, usedPct: number, resetsAt: number) => repo.raw.prepare('INSERT INTO limit_samples (ts, window, used_pct, resets_at) VALUES (?, ?, ?, ?)').run(ts, window, usedPct, resetsAt);
  return { repo, sess, sample };
}

describe('helpers', () => {
  it('repoRoot folds a worktree into its repository; temporary folders are one row', () => {
    expect(repoRoot('/w/repo/.claude/worktrees/feat-x')).toBe('/w/repo');
    expect(repoRoot('/w/repo/.claude/worktrees/feat-x/sub')).toBe('/w/repo');
    expect(repoRoot('/w/repo/')).toBe('/w/repo');
    expect(repoRoot('/private/tmp/x')).toBe('Background runs');
    expect(repoRoot(null)).toBe('(unknown)');
  });
  it('modelFamily', () => {
    expect(modelFamily('claude-opus-5-5')).toBe('opus');
    expect(modelFamily('claude-sonnet-5-5')).toBe('sonnet');
    expect(modelFamily('claude-haiku-5-5')).toBe('haiku');
    expect(modelFamily('claude-fable-5')).toBe('fable');
    expect(modelFamily('gpt-x')).toBe('other');
    expect(modelFamily(null)).toBe('other');
  });
});

describe('limitPace after an early reset', () => {
  it('the current week starts at the reset; the line holds only readings since it', () => {
    const { repo, sample } = setup();
    const reset = NOW + 4 * DAY, start = reset - 7 * DAY, at = NOW - 10 * H;
    sample('sevenDay', start + H, 40, reset);
    sample('sevenDay', start + 2 * DAY, 99, reset);
    sample('sevenDay', at, 2, reset);
    sample('sevenDay', at + 2 * H, 5, reset);
    const limits: Limits = { ts: NOW, sevenDay: { usedPct: 9, resetsAt: reset }, earlyReset: { sevenDay: { at, fromPct: 99 } } };
    const w = limitPace(repo, { now: NOW, limits, ...UTC }).current.sevenDay!;
    expect(w.start).toBe(at);
    expect(w.points.map(p => p.usedPct)).toEqual([2, 5, 9]);
  });
});

describe('modelMix burn after an early reset', () => {
  it('readings after the reset count as burn again', () => {
    const { repo, sample } = setup();
    const reset = NOW + 4 * DAY, start = reset - 7 * DAY;
    sample('sevenDay', start + H, 10, reset);
    sample('sevenDay', start + 2 * DAY, 90, reset);
    sample('sevenDay', NOW - 3 * H, 2, reset);
    sample('sevenDay', NOW - H, 8, reset);
    const r = modelMix(repo, { now: NOW, days: 7, ...UTC });
    expect(r.days.at(-1)!.burnPct).toBe(8);
  });
});

describe('limitPace', () => {
  it('an honest empty report with no readings', () => {
    const { repo } = setup();
    expect(limitPace(repo, { now: NOW, limits: null, ...UTC })).toEqual({ since: null, current: {}, past: [] });
  });

  it('the current weekly window: rising readings, the forecast at the reset, and past windows with their peak day', () => {
    const { repo, sample } = setup();
    const reset = NOW + 4 * DAY, start = reset - 7 * DAY; // started 3 days ago
    sample('sevenDay', start + H, 5, reset);
    sample('sevenDay', start + DAY, 20, reset);
    sample('sevenDay', start + DAY + MIN, 10, reset); // an idle session's stale reading: dropped
    sample('sevenDay', start + 2 * DAY, 30, reset);
    // the window before: ended when this one started
    const r1 = start;
    sample('sevenDay', r1 - 7 * DAY + 2 * H, 3, r1);
    sample('sevenDay', r1 - 6 * DAY, 10, r1);
    sample('sevenDay', r1 - 3 * DAY, 50, r1);
    sample('sevenDay', r1 - H, 60, r1);
    const limits: Limits = { ts: NOW, sevenDay: { usedPct: 42, resetsAt: reset } };
    const r = limitPace(repo, { now: NOW, limits, ...JLM });
    expect(r.since).toBe(r1 - 7 * DAY + 2 * H);
    const w = r.current.sevenDay!;
    expect(w.start).toBe(start);
    expect(w.usedPct).toBe(42);
    expect(w.points.map(p => p.usedPct)).toEqual([5, 20, 30, 42]);
    expect(w.points[w.points.length - 1].ts).toBe(NOW);
    // weekly pace: the average since the window started (42% in 72 h), 96 h left → 98% at the reset
    expect(w.forecast!.ratePctPerHour).toBeCloseTo(42 / 72, 6);
    expect(w.forecast!.beforeReset).toBe(false);
    expect(w.atResetPct).toBeCloseTo(98, 6);
    expect(r.current.fiveHour).toBeUndefined();
    expect(r.past).toHaveLength(1);
    const p = r.past[0];
    expect(p).toMatchObject({ start: r1 - 7 * DAY, resetsAt: r1, finalPct: 60, partial: false });
    // +40 points between the 2nd and 3rd reading, on 24 Nov (22:00 local in Jerusalem)
    expect(p.peakDay).toEqual({ day: '2026-11-24', pct: 40 });
  });

  it('a week reset early: its line and pace start at the reset, not at the 99 % from before', () => {
    const { repo, sample } = setup();
    const reset = NOW + 9 * H;
    sample('sevenDay', NOW - 60 * MIN, 98, reset);
    sample('sevenDay', NOW - 50 * MIN, 99, reset);
    sample('sevenDay', NOW - 30 * MIN, 0, reset);
    sample('sevenDay', NOW - 20 * MIN, 1, reset);
    sample('sevenDay', NOW - 10 * MIN, 2, reset);
    const w = limitPace(repo, { now: NOW, limits: { ts: NOW, sevenDay: { usedPct: 3, resetsAt: reset } }, ...UTC }).current.sevenDay!;
    expect(Math.max(...w.points.map(p => p.usedPct))).toBe(3);
    expect(w.points[0]!.ts).toBeGreaterThanOrEqual(NOW - 30 * MIN);
    expect(w.forecast?.beforeReset ?? false).toBe(false);
  });
  it('a window the helper joined late is partial; the forecast is capped at 100%', () => {
    const { repo, sample } = setup();
    const reset = NOW + 2 * H, start = reset - 5 * H;
    sample('fiveHour', NOW - 20 * MIN, 50, reset);
    sample('fiveHour', NOW - 10 * MIN, 70, reset);
    const r = limitPace(repo, { now: NOW, limits: { ts: NOW, fiveHour: { usedPct: 80, resetsAt: reset } }, ...UTC });
    const w = r.current.fiveHour!;
    expect(w.start).toBe(start);
    expect(w.forecast!.beforeReset).toBe(true);
    expect(w.atResetPct).toBe(100);
    const old = NOW - 10 * DAY;
    sample('sevenDay', old, 30, old + 2 * DAY); // first reading 5 days into its window
    sample('sevenDay', old + DAY, 45, old + 2 * DAY);
    expect(limitPace(repo, { now: NOW, limits: null, ...UTC }).past[0]).toMatchObject({ finalPct: 45, partial: true, peakDay: { day: '2026-11-21', pct: 15 } });
  });
});

describe('weekSplit', () => {
  function fixture() {
    const s = setup();
    s.sess('S1', '/w/repo'); s.sess('S2', '/w/repo/.claude/worktrees/feat-x'); s.sess('S3', '/w/other');
    s.repo.insertUsage([
      use('S1', NOW - DAY, 3), use('S2', NOW - 2 * DAY, 1), use('S3', NOW - H, 1, { model: 'claude-haiku-5-5' }),
      use('S1', NOW - 5 * DAY, 100), // before the window
    ]);
    return s;
  }
  it('background runs are one "Background runs" row (project and session), never their own hidden sessions', () => {
    const s = setup();
    s.sess('S1', '/w/repo'); s.sess('B1', '/tmp/eval/a'); s.sess('B2', '/var/folders/ab/xyz123/T/x');
    s.repo.insertUsage([use('S1', NOW - DAY, 3), use('B1', NOW - DAY, 1), use('B2', NOW - H, 1)]);
    const r = weekSplit(s.repo, { now: NOW, limits: { ts: NOW, sevenDay: { usedPct: 40, resetsAt: NOW + 4 * DAY } }, retentionDays: 30 });
    expect(r.byProject.map(x => [x.key, x.share])).toEqual([['/w/repo', 0.6], ['Background runs', 0.4]]);
    expect(r.bySession.map(x => [x.key, x.label, x.share])).toEqual([['S1', 'S1', 0.6], ['background', 'Background runs', 0.4]]);
  });
  it('splits the current weekly window by repository, model and session, in points of the % used', () => {
    const { repo } = fixture();
    const limits: Limits = { ts: NOW, sevenDay: { usedPct: 40, resetsAt: NOW + 4 * DAY } };
    const r = weekSplit(repo, { now: NOW, limits, retentionDays: 30 });
    expect(r.window).toEqual({ start: NOW - 3 * DAY, resetsAt: NOW + 4 * DAY, current: true });
    expect(r.usedPct).toBe(40);
    expect(r.covered).toBe(true);
    expect(r.byProject.map(x => [x.key, x.share, x.pts])).toEqual([['/w/repo', 0.8, 32], ['/w/other', 0.2, 8]]);
    expect(r.byModel.map(x => [x.key, x.share])).toEqual([['claude-opus-5-5', 0.8], ['claude-haiku-5-5', 0.2]]);
    expect(r.bySession.map(x => [x.key, x.label, x.share])).toEqual([['S1', 'S1', 0.6], ['S2', 'S2', 0.2], ['S3', 'S3', 0.2]]);
    expect(r.windows[0]).toEqual({ start: NOW - 3 * DAY, resetsAt: NOW + 4 * DAY, usedPct: 40, current: true });
  });
  it('after an early reset the current window starts at the reset: use before it does not count', () => {
    const { repo } = fixture();
    const at = NOW - 1.5 * DAY;
    const limits: Limits = { ts: NOW, sevenDay: { usedPct: 9, resetsAt: NOW + 4 * DAY }, earlyReset: { sevenDay: { at, fromPct: 99 } } };
    const r = weekSplit(repo, { now: NOW, limits, retentionDays: 30 });
    expect(r.window).toEqual({ start: at, resetsAt: NOW + 4 * DAY, current: true });
    expect(r.from).toBe(at);
    expect(r.windows[0]!.start).toBe(at);
    expect(r.bySession.map(x => x.key).sort()).toEqual(['S1', 'S3']); // S2's use (2 days ago) was before the reset
  });
  it('with no live reading, an early reset is found in the readings: the window and the % are those since it', () => {
    const { repo, sample } = fixture();
    const reset = NOW + 4 * DAY;
    sample('sevenDay', NOW - 3 * DAY, 40, reset); sample('sevenDay', NOW - 2 * DAY, 99, reset);
    sample('sevenDay', NOW - 1.5 * DAY, 2, reset); sample('sevenDay', NOW - DAY, 9, reset);
    const r = weekSplit(repo, { now: NOW, limits: null, retentionDays: 30 });
    expect(r.usedPct).toBe(9);
    expect(r.from).toBe(NOW - 1.5 * DAY);
  });
  it('a previous window picked by its reset; the last 7 days without any limit reading', () => {
    const { repo, sample } = fixture();
    const prev = NOW - 3 * DAY;
    sample('sevenDay', prev - DAY, 70, prev);
    sample('sevenDay', prev - 2 * DAY, 75, prev + 1000); // the same window, reset time jitter
    const limits: Limits = { ts: NOW, sevenDay: { usedPct: 40, resetsAt: NOW + 4 * DAY } };
    const all = weekSplit(repo, { now: NOW, limits, retentionDays: 30 });
    expect(all.windows.map(w => [w.current, w.usedPct])).toEqual([[true, 40], [false, 75]]);
    const p = weekSplit(repo, { now: NOW, limits, retentionDays: 30, resetsAt: prev });
    expect(p.window!.current).toBe(false);
    expect(p.usedPct).toBe(75);
    expect(p.byProject.map(x => [x.key, x.share])).toEqual([['/w/repo', 1]]);
    expect(weekSplit(repo, { now: NOW, limits, retentionDays: 1, resetsAt: prev }).covered).toBe(false);
    const none = weekSplit(setup().repo, { now: NOW, limits: null, retentionDays: 30 });
    expect(none.window).toBeNull();
    expect(none.usedPct).toBeNull();
    expect(none.from).toBe(NOW - 7 * DAY);
    const r = weekSplit(repo, { now: NOW, limits: null, retentionDays: 30 });
    expect(r.byProject[0].pts).toBeNull();
  });
});

describe('modelMix', () => {
  it('daily share of usage by model family and the weekly % burned per day', () => {
    const { repo, sess, sample } = setup();
    sess('S1');
    const d = (iso: string) => Date.parse(iso);
    repo.insertUsage([
      use('S1', d('2026-11-28T10:00:00Z'), 3),
      use('S1', d('2026-11-29T10:00:00Z'), 1, { model: 'claude-sonnet-5-5' }),
      use('S1', d('2026-11-30T10:00:00Z'), 2), use('S1', d('2026-11-30T11:00:00Z'), 1, { model: 'claude-fable-5' }), use('S1', d('2026-11-30T12:00:00Z'), 1, { model: 'gpt-x' }),
    ]);
    const reset = NOW + 4 * DAY;
    sample('sevenDay', d('2026-11-29T10:00:00Z'), 10, reset);
    sample('sevenDay', d('2026-11-29T18:00:00Z'), 15, reset);
    sample('sevenDay', d('2026-11-30T09:00:00Z'), 12, reset); // stale
    sample('sevenDay', d('2026-11-30T12:00:00Z'), 25, reset);
    const r = modelMix(repo, { now: NOW, days: 3, ...UTC });
    expect(r.days.map(x => x.day)).toEqual(['2026-11-28', '2026-11-29', '2026-11-30']);
    expect(r.days[0].byFamily).toEqual({ opus: 3 / 8, sonnet: 0, haiku: 0, fable: 0, other: 0 });
    expect(r.days[2].byFamily).toEqual({ opus: 2 / 8, sonnet: 0, haiku: 0, fable: 1 / 8, other: 1 / 8 });
    expect(r.total.opus).toBeCloseTo(5 / 8, 9);
    expect(r.days.map(x => x.burnPct)).toEqual([null, 5, 10]);
    expect(r.burnKnown).toBe(true);
    // history began mid-window: the 10% used before it is said, not lost
    expect(r.beforeHistory).toEqual({ pct: 10, since: d('2026-11-29T10:00:00Z') });
  });
  it('Opus work by agent type, with the read-only kinds marked as ones a cheaper model could do', () => {
    const { repo, sess } = setup();
    sess('S1');
    const t = NOW - 2 * 3_600_000;
    repo.upsertAgent('S1', { id: 'e1', parentId: 'main', type: 'Explore', description: '', task: '', startedAt: t, endedAt: t + 60_000 });
    repo.upsertAgent('S1', { id: 'e2', parentId: 'main', type: 'Explore', description: '', task: '', startedAt: t, endedAt: t + 60_000 });
    repo.upsertAgent('S1', { id: 'g1', parentId: 'main', type: 'general-purpose', description: '', task: '', startedAt: t, endedAt: t + 60_000 });
    repo.upsertAgent('S1', { id: 'w1', parentId: 'main', type: 'web-fetch', description: '', task: '', startedAt: t, endedAt: t + 60_000 });
    repo.insertUsage([
      use('S1', t, 4),                                   // the main conversation on Opus
      use('S1', t, 2, { agentId: 'e1' }), use('S1', t, 1, { agentId: 'e2' }),
      use('S1', t, 1, { agentId: 'g1' }),
      use('S1', t, 1, { agentId: 'w1', model: 'claude-haiku-5-5' }), // already cheap: not Opus work
      use('S1', t, 1, { agentId: 'w1' }),
    ]);
    const r = modelMix(repo, { now: NOW, days: 3, ...UTC });
    expect(r.opusWork).toEqual([
      { type: 'main', share: 4 / 10, runs: 1, light: false },
      { type: 'Explore', share: 3 / 10, runs: 2, light: true },
      { type: 'general-purpose', share: 1 / 10, runs: 1, light: false },
      { type: 'web-fetch', share: 1 / 10, runs: 1, light: true },
    ]);
  });
  it('a reset starts the count again from the new window\'s reading', () => {
    const { repo, sample } = setup();
    const d = (iso: string) => Date.parse(iso);
    sample('sevenDay', d('2026-11-29T10:00:00Z'), 90, d('2026-11-30T00:00:00Z'));
    sample('sevenDay', d('2026-11-30T10:00:00Z'), 4, d('2026-12-07T00:00:00Z'));
    const r = modelMix(repo, { now: NOW, days: 2, ...UTC });
    expect(r.days.map(x => x.burnPct)).toEqual([0, 4]);
    expect(modelMix(setup().repo, { now: NOW, days: 2, ...UTC }).burnKnown).toBe(false);
  });
});

describe('rhythm', () => {
  it('active minutes per day (gaps over 5 min idle, sessions overlapping count once) and prompts by weekday × hour', () => {
    const { repo, sample } = setup();
    const t = (hm: string, day = '2026-11-30') => Date.parse(`${day}T${hm}:00Z`);
    const evs: AvEvent[] = [];
    for (let m = 0; m <= 30; m++) evs.push(ev('S1', t('10:00') + m * MIN));
    for (let m = 20; m <= 50; m++) evs.push(ev('S2', t('10:00') + m * MIN));
    evs.push(ev('S1', t('12:00')));
    evs.push(prompt('S1', t('10:05')), prompt('S1', t('10:15')), prompt('S1', t('23:30', '2026-11-29')));
    repo.insertEvents(evs);
    sample('fiveHour', t('10:30'), 96, t('14:00'));
    sample('sevenDay', t('13:10'), 50, NOW + DAY);
    const r = rhythm(repo, { now: NOW, days: 2, ...UTC });
    expect(r.days).toEqual([{ day: '2026-11-29', activeMin: 0 }, { day: '2026-11-30', activeMin: 50 }]);
    expect(r.prompts[0][10]).toBe(2);
    expect(r.prompts[6][23]).toBe(1);
    expect(r.totalPrompts).toBe(3);
    expect(r.hot).toEqual([[0, 10]]);
    // in Jerusalem (UTC+2) the Sunday 23:30 prompt is Monday 01:30
    const j = rhythm(repo, { now: NOW, days: 2, ...JLM });
    expect(j.prompts[0][1]).toBe(1);
    expect(j.prompts[0][12]).toBe(2);
  });
});

describe('autonomy', () => {
  it('weekly median tool calls per prompt and the longest run with no human turn; sub-agent calls count toward the prompt', () => {
    const { repo } = setup();
    const t = (s: string) => Date.parse(s);
    repo.insertEvents([
      prompt('S1', t('2026-11-30T10:00:00Z')),
      ev('S1', t('2026-11-30T10:01:00Z')), ev('S1', t('2026-11-30T10:02:00Z')), ev('S1', t('2026-11-30T10:03:00Z'), { kind: 'agent_spawn', tool: 'Agent' }),
      ev('S1', t('2026-11-30T10:04:00Z'), { agentId: 'a1' }), ev('S1', t('2026-11-30T10:05:00Z'), { agentId: 'a1' }),
      ev('S1', t('2026-11-30T10:06:00Z'), { kind: 'tool_result' }),
      prompt('S1', t('2026-11-30T10:10:00Z')), ev('S1', t('2026-11-30T10:11:00Z')),
      prompt('S1', t('2026-11-30T10:20:00Z')),
      prompt('S2', t('2026-11-24T10:00:00Z')), ...[1, 2, 3, 4].map(m => ev('S2', t('2026-11-24T10:00:00Z') + m * MIN)),
      ev('S3', t('2026-11-30T09:00:00Z')), // before any prompt in the period: not a turn
    ]);
    const r = autonomy(repo, { now: NOW, days: 14, ...UTC });
    expect(r.weeks).toEqual([
      { week: '2026-11-16', prompts: 0, medianTools: 0, maxRun: 0 },
      { week: '2026-11-23', prompts: 1, medianTools: 4, maxRun: 4 },
      { week: '2026-11-30', prompts: 3, medianTools: 1, maxRun: 5 },
    ]);
  });
});

describe('delegation', () => {
  it('sub-agent types, skills and MCP servers: runs, active time and share of usage', () => {
    const { repo, sess } = setup();
    sess('S1');
    const t = (hm: string) => Date.parse(`2026-11-30T${hm}Z`);
    repo.upsertAgent('S1', { id: 'a1', parentId: 'main', type: 'Explore', description: '', task: '', startedAt: t('10:01:00'), endedAt: t('10:03:00') });
    repo.upsertAgent('S1', { id: 'a2', parentId: 'main', type: 'general-purpose', description: '', task: '', startedAt: t('10:05:00'), endedAt: t('10:15:00') });
    repo.upsertAgent('S1', { id: 'a3', parentId: 'main', type: 'Explore', description: '', task: '', startedAt: t('11:00:00'), endedAt: t('11:01:00') });
    repo.insertUsage([use('S1', t('10:00:10'), 5), use('S1', t('10:02:00'), 1, { agentId: 'a1' }), use('S1', t('10:06:00'), 2, { agentId: 'a2' }), use('S1', t('11:00:30'), 2, { agentId: 'a3' })]);
    repo.insertEvents([
      prompt('S1', t('10:00:00')), ev('S1', t('10:00:30'), { tool: 'Skill', target: 'dataviz' }), ev('S1', t('10:02:00')), ev('S1', t('10:04:00')), ev('S1', t('10:20:00')),
      prompt('S1', t('10:30:00')),
      ev('S1', t('11:00:10'), { tool: 'mcp__claude-in-chrome__navigate', callId: 'c1' }), ev('S1', t('11:00:40'), { kind: 'tool_result', tool: undefined, callId: 'c1' }),
      ev('S1', t('11:01:00'), { tool: 'mcp__claude-in-chrome__computer', callId: 'c2' }), ev('S1', t('11:01:10'), { kind: 'tool_result', tool: undefined, callId: 'c2' }),
    ]);
    const r = delegation(repo, { now: NOW, days: 7, ...UTC });
    expect(r.agents).toEqual([
      { name: 'Explore', runs: 2, activeMs: 3 * MIN, share: 0.3 },
      { name: 'general-purpose', runs: 1, activeMs: 10 * MIN, share: 0.2 },
    ]);
    expect(r.skills).toEqual([{ name: 'dataviz', runs: 1, activeMs: 4 * MIN, share: 0.8 }]);
    expect(r.mcp).toEqual([{ name: 'claude-in-chrome', runs: 2, activeMs: 40_000, share: 0.2 }]);
  });
});

describe('limit_samples retention', () => {
  it('keeps the last 8 weekly windows even when history is kept for fewer days; 5-hour readings follow retention (at least 8 days)', () => {
    const { repo, sample } = setup();
    const now = NOW;
    repo.updateSettings({ retentionDays: 7 });
    sample('sevenDay', now - 50 * DAY, 40, now - 45 * DAY); // reset 45 days ago: one of the last 8 weeks
    sample('sevenDay', now - 70 * DAY, 40, now - 63 * DAY); // reset 9 weeks ago: gone
    sample('fiveHour', now - 7.5 * DAY, 10, now - 7.4 * DAY); // inside 8 days: kept
    sample('fiveHour', now - 9 * DAY, 10, now - 9 * DAY + H); // gone
    purgeExpired(repo, now);
    const left = repo.raw.prepare('SELECT window, resets_at FROM limit_samples ORDER BY ts').all() as { window: string; resets_at: number }[];
    expect(left).toEqual([{ window: 'sevenDay', resets_at: now - 45 * DAY }, { window: 'fiveHour', resets_at: now - 7.4 * DAY }]);
    // with 30 days kept, 5-hour readings stay 30 days (the rhythm chart marks hours over 95%)
    repo.updateSettings({ retentionDays: 30 });
    sample('fiveHour', now - 20 * DAY, 96, now - 20 * DAY + H);
    purgeExpired(repo, now);
    expect((repo.raw.prepare("SELECT COUNT(*) AS n FROM limit_samples WHERE window = 'fiveHour'").get() as { n: number }).n).toBe(2);
  });
});

describe('outcomes and friction', () => {
  it('each session of the period lands in one outcome: shipped (commit or PR), edited, explored, or abandoned', async () => {
    const { outcomes } = await import('../src/api/analysis.js');
    const { repo, sess } = setup();
    for (const id of ['P', 'C', 'E', 'X', 'A']) sess(id);
    const t = NOW - 2 * H;
    repo.insertEvents([
      prompt('P', t), ev('P', t + MIN, { tool: 'Edit', target: '/w/a.ts' }), ev('P', t + 2 * MIN, { target: 'git add . && git commit -m x && gh pr create --fill' }), ev('P', t + 30 * MIN, { target: 'ls' }),
      prompt('C', t), ev('C', t + MIN, { tool: 'Write', target: '/w/b.ts' }), ev('C', t + 2 * MIN, { target: 'cd /w && git commit -qm "fix"' }), ev('C', t + 20 * MIN, { target: 'ls' }),
      prompt('E', t), ev('E', t + MIN, { tool: 'Edit', target: '/w/c.ts' }), ev('E', t + 25 * MIN, { target: 'npm test' }),
      prompt('X', t), ev('X', t + MIN, { tool: 'Read', target: '/w/c.ts' }), ev('X', t + 25 * MIN, { tool: 'Grep', target: 'foo' }),
      prompt('A', t), ev('A', t + MIN, { tool: 'Read', target: '/w/c.ts' }),
    ]);
    const r = outcomes(repo, { now: NOW, days: 7, ...UTC });
    expect(r.counts).toEqual({ pr: 1, commit: 1, edited: 1, explored: 1, abandoned: 1 });
    expect(r.sessions.find(s => s.id === 'P')).toMatchObject({ outcome: 'pr', commits: 1, edits: 1 });
  });
  it('a shipped session shows its active time, not how long it stayed open', async () => {
    const { outcomes } = await import('../src/api/analysis.js');
    const { repo, sess } = setup();
    sess('L');
    const t = NOW - 3 * 24 * H, t2 = NOW - H;
    repo.insertEvents([
      prompt('L', t), ev('L', t + 3 * MIN, { tool: 'Edit', target: '/w/a.ts' }), ev('L', t + 6 * MIN, { target: 'ls' }), ev('L', t + 9 * MIN, { target: 'git commit -qm a' }),
      // two days later, a few more minutes in the same (still open) session
      prompt('L', t2), ev('L', t2 + 4 * MIN, { target: 'git commit -qm b' }),
    ]);
    const r = outcomes(repo, { now: NOW, days: 7, ...UTC });
    expect(r.sessions.find(s => s.id === 'L')).toMatchObject({ outcome: 'commit', commits: 2, durationMs: 13 * MIN });
  });
  it('each session carries its project, so two sessions with one name can be told apart', async () => {
    const { outcomes } = await import('../src/api/analysis.js');
    const { repo, sess } = setup();
    sess('F1', '/w/web-shop', 'Fix flaky test'); sess('F2', '/w/infra', 'Fix flaky test');
    const t = NOW - H;
    repo.insertEvents([prompt('F1', t), ev('F1', t + MIN, { target: 'git commit -qm a' }), prompt('F2', t), ev('F2', t + MIN, { target: 'git commit -qm b' })]);
    const r = outcomes(repo, { now: NOW, days: 7, ...UTC });
    expect(r.sessions.find(s => s.id === 'F1')!.project).toBe('web-shop');
    expect(r.sessions.find(s => s.id === 'F2')!.project).toBe('infra');
  });
  it('friction: failed tool calls by tool, denied permissions, interrupts', async () => {
    const { friction } = await import('../src/api/analysis.js');
    const { repo, sess } = setup();
    sess('S1');
    const t = NOW - H;
    repo.insertEvents([
      ev('S1', t, { kind: 'tool_result', tool: 'Bash', ok: false }), ev('S1', t + 1, { kind: 'tool_result', tool: 'Bash', ok: false }), ev('S1', t + 2, { kind: 'tool_result', tool: 'Edit', ok: false }),
      ev('S1', t + 3, { kind: 'tool_result', tool: 'Bash', ok: true }), ev('S1', t + 4, { kind: 'permission_denied', tool: 'Bash' }),
      ev('S1', t + 5, { kind: 'tool_result', tool: 'Bash', ok: false, interrupted: true }),
      // as stored: a result names no tool, only the call it answers
      ev('S1', t + 6, { kind: 'tool_call', tool: 'Grep', callId: 'c9' }), ev('S1', t + 7, { kind: 'tool_result', tool: undefined, ok: false, callId: 'c9' }),
    ]);
    const r = friction(repo, { now: NOW, days: 7, ...UTC });
    expect(r.errorsByTool).toEqual([{ tool: 'Bash', errors: 2, calls: 4 }, { tool: 'Edit', errors: 1, calls: 1 }, { tool: 'Grep', errors: 1, calls: 1 }]);
    expect(r.denied).toBe(1);
    expect(r.interrupted).toBe(1);
  });
});
