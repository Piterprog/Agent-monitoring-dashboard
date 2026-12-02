import { describe, it, expect } from 'vitest';
import { openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import { usageReport } from '../src/api/usage.js';
import { FALLBACK_PRICES } from '../src/ingest/pricing.js';
import type { UsageRec } from '@av/shared';

const DAY = 86_400_000;
const NOW = Date.parse('2026-11-30T12:00:00Z');
const u = (key: string, ts: number, p: Partial<UsageRec> = {}): UsageRec => ({ key, ts, sessionId: 'S1', agentId: 'main', model: 'claude-opus-5-5', input: 0, output: 1_000_000, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 1_000_000, costUsd: 20.2, ...p });

describe('usageReport', () => {
  it('each day says which models did the work: requests, new tokens, $ and the last request per model', () => {
    const repo = new Repo(openDb(':memory:'));
    repo.upsertSession({ id: 'S1', name: 'One', cwd: '/w/alpha', branch: 'm', source: 'cli', startedAt: NOW - 2 * DAY, lastEventAt: NOW });
    repo.insertUsage([
      u('k1', NOW - 5000, { costUsd: 3 }),
      u('k2', NOW - 1000, { costUsd: 2, output: 500 }),
      u('k3', NOW - 2000, { model: 'claude-haiku-5-5', costUsd: 0.5, output: 10, input: 5, cacheWrite: 7, cacheWrite1h: 1 }),
      u('k4', NOW - DAY, { model: 'claude-haiku-5-5', costUsd: 1 }),
    ]);
    const r = usageReport(repo, { days: 30, now: NOW, tzOffsetMin: 0, prices: FALLBACK_PRICES });
    const today = r.byDay.find(d => d.day === '2026-11-30')!, before = r.byDay.find(d => d.day === '2026-11-29')!;
    expect(today.byModel['claude-opus-5-5']).toEqual({ requests: 2, tokens: 1_000_500, costUsd: 5, last: NOW - 1000 });
    // new tokens = input + output + cache writes (never cache reads)
    expect(today.byModel['claude-haiku-5-5']).toEqual({ requests: 1, tokens: 23, costUsd: 0.5, last: NOW - 2000 });
    expect(Object.keys(before.byModel)).toEqual(['claude-haiku-5-5']);
  });
  it('aggregates by day, project, session, agent type, model; cache savings', () => {
    const repo = new Repo(openDb(':memory:'));
    repo.upsertSession({ id: 'S1', name: 'One', cwd: '/w/alpha', branch: 'm', source: 'cli', startedAt: NOW - 2 * DAY, lastEventAt: NOW });
    repo.upsertSession({ id: 'S2', name: 'Two', cwd: '/w/beta', branch: 'm', source: 'cli', startedAt: NOW - DAY, lastEventAt: NOW });
    repo.upsertAgent('S1', { id: 'A1', parentId: 'main', type: 'Explore', description: '', task: '', startedAt: NOW });
    repo.insertUsage([u('k1', NOW - 1000), u('k2', NOW - DAY - 1000, { agentId: 'A1', costUsd: 1 }), u('k3', NOW - 1000, { sessionId: 'S2', costUsd: 5 })]);
    repo.insertEvents([{ id: 'e1', ts: NOW - 10, sessionId: 'S1', agentId: 'main', kind: 'tool_call', tool: 'Bash' }, { id: 'e2', ts: NOW - 10, sessionId: 'S1', agentId: 'main', kind: 'tool_call', tool: 'mcp__jenkins__getJob' }]);
    const r = usageReport(repo, { days: 30, now: NOW, tzOffsetMin: 0, prices: FALLBACK_PRICES });
    expect(r.byDay.map(d => d.day)).toEqual(['2026-11-29', '2026-11-30']);
    expect(r.byDay[1].costUsd).toBeCloseTo(25.2);
    expect(r.byDay[1].output).toBe(2_000_000);
    expect(r.byProject[0]).toEqual(['/w/alpha', 21.2]);
    expect(r.bySession[0]).toMatchObject({ id: 'S1', name: 'One', costUsd: 21.2 });
    // who spends: share of cost, not of (cache-read dominated) tokens
    expect(Object.fromEntries(r.byAgentType.map(([k, v]) => [k, Number(v.toFixed(2))]))).toEqual({ main: 25.2, Explore: 1 });
    // token totals count new tokens only (output here), never cache reads
    expect(r.totals.today.tokens).toBe(2_000_000);
    expect(r.byModel[0]).toMatchObject({ model: 'claude-opus-5-5', requests: 3 });
    expect(r.topTools).toEqual(expect.arrayContaining([['Bash', 1], ['mcp:jenkins', 1]]));
    // 3M cache-read tokens × (4 − 0.2) $/M
    expect(r.cacheSavedUsd).toBeCloseTo(11.4);
    expect(r.totals.today.costUsd).toBeCloseTo(25.2);
  });
});

describe('usageReport: top sessions', () => {
  it('a dashboard chat branch is folded into its conversation (named after the original); totals unchanged', () => {
    const repo = new Repo(openDb(':memory:'));
    repo.upsertSession({ id: 'ORIG', name: 'Original', cwd: '/w/a', branch: 'm', source: 'cli', startedAt: NOW - DAY, lastEventAt: NOW - 5000 });
    repo.upsertSession({ id: 'COPY', name: 'Copy name', cwd: '/w/a', branch: 'm', source: 'sdk', startedAt: NOW - 1000, lastEventAt: NOW - 100 });
    repo.upsertSession({ id: 'OTHER', name: 'Other', cwd: '/w/a', branch: 'm', source: 'cli', startedAt: NOW - 1000, lastEventAt: NOW - 100 });
    repo.setForkOf('COPY', 'ORIG');
    repo.insertUsage([u('k0', NOW - 900, { sessionId: 'COPY', costUsd: 3 }), u('k1', NOW - 5000, { sessionId: 'ORIG', costUsd: 2 }), u('k2', NOW - 500, { sessionId: 'OTHER', costUsd: 4 })]);
    const r = usageReport(repo, { days: 30, now: NOW, tzOffsetMin: 0, prices: FALLBACK_PRICES });
    expect(r.bySession.map(s => [s.id, s.name, s.costUsd])).toEqual([['ORIG', 'Original', 5], ['OTHER', 'Other', 4]]);
    expect(r.bySession[0].startedAt).toBe(NOW - DAY);
    expect(r.totals.today.costUsd).toBeCloseTo(9);
  });
});

import { costBreakdown } from '../src/api/usage.js';
describe('costBreakdown', () => {
  it('splits a session cost by token type so tokens and dollars add up', () => {
    const repo = new Repo(openDb(':memory:'));
    repo.upsertSession({ id: 'S1', name: 'One', cwd: '/w/a', branch: 'm', source: 'cli', startedAt: NOW - 1000, lastEventAt: NOW });
    repo.insertUsage([u('k1', NOW - 500, { input: 1000, output: 100_000, cacheWrite: 200_000, cacheWrite1h: 100_000, cacheRead: 10_000_000, costUsd: 0 })]);
    const b = costBreakdown(repo, 'S1', FALLBACK_PRICES);
    // claude-opus-5-5: in 4, out 20, write 5m 5, write 1h 8, read 0.2 $/M
    expect(b.input).toEqual({ tokens: 1000, usd: 0.004 });
    expect(b.output).toEqual({ tokens: 100_000, usd: 2 });
    expect(b.cacheWrite.tokens).toBe(300_000);
    expect(b.cacheWrite.usd).toBeCloseTo(1.8);
    expect(b.cacheRead).toEqual({ tokens: 10_000_000, usd: 2 });
  });
});

describe('usageReport — windows and cache', () => {
  const mk = () => { const repo = new Repo(openDb(':memory:')); repo.upsertSession({ id: 'S1', name: 'One', cwd: '/w/a', branch: 'm', source: 'cli', startedAt: NOW - 40 * DAY, lastEventAt: NOW }); return repo; };
  it('7 and 30 days are calendar days (today + 6 / 29 before), the same days the chart shows', () => {
    const repo = mk();
    // NOW is 12:00 UTC; tz 0 → today starts 00:00. 7 days back at 06:00 is outside the 7-day window, 6 days back at 01:00 is inside
    repo.insertUsage([u('a', NOW - 7 * DAY + 6 * 3_600_000, { costUsd: 1 }), u('b', NOW - 6 * DAY - 11 * 3_600_000, { costUsd: 2 })]);
    const r = usageReport(repo, { days: 30, now: NOW, tzOffsetMin: 0, prices: FALLBACK_PRICES });
    expect(r.totals.d7.costUsd).toBeCloseTo(2);
    expect(r.totals.d30.costUsd).toBeCloseTo(3);
    expect(r.byDay.reduce((a, d) => a + d.costUsd, 0)).toBeCloseTo(3);
  });
  it('cache savings are net of the cache-write premium; cache-read tokens and cost by type come with the totals', () => {
    const repo = mk();
    repo.insertUsage([u('a', NOW - 1000, { input: 0, output: 0, cacheRead: 10_000_000, cacheWrite: 1_000_000, cacheWrite1h: 1_000_000, costUsd: 15 })]);
    const r = usageReport(repo, { days: 30, now: NOW, tzOffsetMin: 0, prices: FALLBACK_PRICES });
    // opus 5.5: in 4, read 0.2, w5 5, w1h 8 → 10×3.8 − 1×1 − 1×4 = 33
    expect(r.cacheSavedUsd).toBeCloseTo(33);
    expect(r.totals.today.cacheRead).toBe(10_000_000);
    expect(r.costByType).toEqual({ input: 0, output: 0, cacheWrite: 13, cacheRead: 2 });
  });
  it('cache "savings" stay negative when writes cost more than reads saved (never clamped)', () => {
    const repo = mk();
    repo.insertUsage([u('a', NOW - 1000, { input: 0, output: 0, cacheRead: 100_000, cacheWrite: 0, cacheWrite1h: 1_000_000, costUsd: 8 })]);
    const r = usageReport(repo, { days: 30, now: NOW, tzOffsetMin: 0, prices: FALLBACK_PRICES });
    // 0.1×3.8 − 1×4 = −3.62
    expect(r.cacheSavedUsd).toBeCloseTo(-3.62);
  });
});

describe('fast mode', () => {
  it('the split by token type (chart bars, cost split) uses the fast price the cost was charged at, so it adds up to the total', () => {
    const repo = new Repo(openDb(':memory:'));
    repo.upsertSession({ id: 'S1', name: 'One', cwd: '/w/alpha', branch: 'm', source: 'cli', startedAt: NOW - DAY, lastEventAt: NOW });
    // fast Opus 5.5: output $40/M, cache read $0.4/M → 40 + 0.4
    repo.insertUsage([u('f1', NOW - 1000, { speed: 'fast', costUsd: 40.4 })]);
    const r = usageReport(repo, { days: 30, now: NOW, tzOffsetMin: 0, prices: FALLBACK_PRICES });
    const t = r.byDay[0].costByType;
    expect(t.input + t.output + t.cacheWrite + t.cacheRead).toBeCloseTo(40.4, 6);
    expect(r.costByType.output).toBeCloseTo(40, 6);
  });
});

describe('usageReport — projects', () => {
  it('groups by the full folder (two folders with the same name stay apart); temporary folders are one row', () => {
    const repo = new Repo(openDb(':memory:'));
    const cwds = { A: '/Users/me/work/chat-test', B: '/Users/me/play/chat-test', T1: '/Users/me/.agents-view/qa-1', T2: '/private/tmp/claude-501/x/scratchpad', T3: '/var/folders/ab/T/tmp1', T4: '/tmp/zz' };
    for (const [id, cwd] of Object.entries(cwds)) repo.upsertSession({ id, name: id, cwd, branch: 'm', source: 'cli', startedAt: NOW - 1000, lastEventAt: NOW });
    repo.insertUsage(Object.keys(cwds).map((id, i) => u('k' + i, NOW - 100, { sessionId: id, costUsd: i + 1 })));
    const r = usageReport(repo, { days: 30, now: NOW, tzOffsetMin: 0, prices: FALLBACK_PRICES });
    expect(Object.fromEntries(r.byProject)).toEqual({ '/Users/me/work/chat-test': 1, '/Users/me/play/chat-test': 2, 'Temporary folders': 3 + 4 + 5 + 6 });
  });
});

describe('usageReport — time zone with daylight saving (the viewer\'s zone name, not one fixed offset)', () => {
  // New York leaves DST on 2026-11-01: Oct 31 is UTC−4, Nov 10 is UTC−5 (getTimezoneOffset 300)
  const NY_NOW = Date.parse('2026-11-10T17:00:00Z'); // 12:00 EST
  const mk = () => { const repo = new Repo(openDb(':memory:')); repo.upsertSession({ id: 'S1', name: 'One', cwd: '/w/a', branch: 'm', source: 'cli', startedAt: NY_NOW - 40 * DAY, lastEventAt: NY_NOW }); return repo; };
  it('a request at 00:30 local before the switch counts on its own calendar day, not the day before', () => {
    const repo = mk();
    repo.insertUsage([u('a', Date.parse('2026-10-31T04:30:00Z'), { costUsd: 1 })]); // 00:30 EDT, Oct 31
    const r = usageReport(repo, { days: 30, now: NY_NOW, tzOffsetMin: 300, tz: 'America/New_York', prices: FALLBACK_PRICES });
    expect(r.byDay.map(d => d.day)).toEqual(['2026-10-31']);
  });
  it('the window starts at local midnight of the first day, across the switch', () => {
    const repo = mk();
    // 12 days back from Nov 10 is Oct 30: its midnight is 04:00Z (EDT), so 04:30Z is inside
    repo.insertUsage([u('a', Date.parse('2026-10-30T04:30:00Z'), { costUsd: 1 }), u('b', Date.parse('2026-10-30T03:30:00Z'), { costUsd: 2 })]);
    const r = usageReport(repo, { days: 12, now: NY_NOW, tzOffsetMin: 300, tz: 'America/New_York', prices: FALLBACK_PRICES });
    expect(r.totals.d30.costUsd).toBeCloseTo(1);
    expect(r.byDay.map(d => d.day)).toEqual(['2026-10-30']);
  });
  it('7 days: local midnight 6 days back even when the week crosses the switch', () => {
    const repo = mk();
    const now = Date.parse('2026-11-05T17:00:00Z'); // Thu 12:00 EST; 6 days back = Fri Oct 30, midnight 04:00Z (EDT)
    repo.insertUsage([u('a', Date.parse('2026-10-30T04:10:00Z'), { costUsd: 1 }), u('b', Date.parse('2026-11-05T05:10:00Z'), { costUsd: 2 })]);
    const r = usageReport(repo, { days: 30, now, tzOffsetMin: 300, tz: 'America/New_York', prices: FALLBACK_PRICES });
    expect(r.totals.d7.costUsd).toBeCloseTo(3);
    expect(r.totals.today.costUsd).toBeCloseTo(2);
  });
  it('an unknown zone name falls back to the fixed offset', () => {
    const repo = mk();
    repo.insertUsage([u('a', Date.parse('2026-11-10T04:30:00Z'), { costUsd: 1 })]); // 23:30 Nov 9 at UTC−5
    const r = usageReport(repo, { days: 30, now: NY_NOW, tzOffsetMin: 300, tz: 'Not/AZone', prices: FALLBACK_PRICES });
    expect(r.byDay.map(d => d.day)).toEqual(['2026-11-09']);
  });
  it('midnight belongs to the new day (Israel, UTC+2)', () => {
    const repo = mk();
    const now = Date.parse('2026-11-30T20:00:00Z');
    repo.insertUsage([u('a', Date.parse('2026-11-29T22:00:00Z'), { costUsd: 1 }), u('b', Date.parse('2026-11-29T21:59:59.999Z'), { costUsd: 2 })]);
    const r = usageReport(repo, { days: 30, now, tzOffsetMin: -120, tz: 'Asia/Jerusalem', prices: FALLBACK_PRICES });
    expect(r.byDay.map(d => [d.day, d.costUsd])).toEqual([['2026-11-29', 2], ['2026-11-30', 1]]);
    expect(r.totals.today.costUsd).toBeCloseTo(1);
  });
});

describe('usageReport — API-equivalent $ inside the current limit windows', () => {
  const mk = () => { const repo = new Repo(openDb(':memory:')); repo.upsertSession({ id: 'S1', name: 'One', cwd: '/w/a', branch: 'm', source: 'cli', startedAt: NOW - 40 * DAY, lastEventAt: NOW }); return repo; };
  it('sums the cost since each window started', () => {
    const repo = mk();
    repo.insertUsage([u('a', NOW - 6 * 3_600_000, { costUsd: 1 }), u('b', NOW - 2 * 3_600_000, { costUsd: 2 }), u('c', NOW - 3 * DAY, { costUsd: 4 })]);
    const r = usageReport(repo, { days: 30, now: NOW, tzOffsetMin: 0, prices: FALLBACK_PRICES, windows: { fiveHour: NOW - 3 * 3_600_000, sevenDay: NOW - 5 * DAY } });
    expect(r.windowCost).toEqual({ fiveHour: 2, sevenDay: 7 });
  });
  it('a window that starts before the kept days is not summed (part of it would be missing)', () => {
    const repo = mk();
    repo.insertUsage([u('a', NOW - 1000, { costUsd: 1 })]);
    const r = usageReport(repo, { days: 1, now: NOW, tzOffsetMin: 0, prices: FALLBACK_PRICES, windows: { fiveHour: NOW - 3_600_000, sevenDay: NOW - 5 * DAY } });
    expect(r.windowCost).toEqual({ fiveHour: 1 });
  });
  it('no windows: no window cost', () => {
    const r = usageReport(mk(), { days: 30, now: NOW, tzOffsetMin: 0, prices: FALLBACK_PRICES });
    expect(r.windowCost).toEqual({});
  });
});

import { taskKeyOf } from '../src/api/usage.js';
describe('taskKeyOf: what a session works on', () => {
  it('a ticket id in the name wins (case-insensitive, upper-cased, first match)', () => {
    expect(taskKeyOf({ name: 'ABC-615 : support desk ticket', branch: 'feature/x', cwd: '/w/a' })).toEqual({ key: 'ticket:ABC-615', kind: 'ticket', label: 'ABC-615' });
    expect(taskKeyOf({ name: 'fix rs-7881 then abc-12', branch: '', cwd: '/w/a' })).toMatchObject({ key: 'ticket:RS-7881' });
  });
  it('else a ticket id in the branch', () => {
    expect(taskKeyOf({ name: 'Fix the login', branch: 'feature/abc-123-login', cwd: '/w/a' })).toMatchObject({ key: 'ticket:ABC-123', label: 'ABC-123' });
  });
  it('version-like words are not tickets (utf-8, sha-256, opus-4, phase-2)', () => {
    for (const n of ['utf-8 bug', 'sha-256 check', 'try opus-4 model', 'phase-2 plan', 'v2-3', 'iso-8601 dates']) expect(taskKeyOf({ name: n, branch: '', cwd: '/w/a' }).kind).toBe('project');
  });
  it('else the git branch, kept apart per project folder', () => {
    expect(taskKeyOf({ name: 'Work', branch: 'feature/traces-tab', cwd: '/w/a' })).toEqual({ key: 'branch:/w/a:feature/traces-tab', kind: 'branch', label: 'feature/traces-tab', project: '/w/a' });
  });
  it('main / master / develop are the main line of their project', () => {
    for (const b of ['main', 'master', 'develop']) expect(taskKeyOf({ name: 'Work', branch: b, cwd: '/w/a/' })).toEqual({ key: 'main:/w/a', kind: 'main', label: 'main line', project: '/w/a' });
  });
  it('no branch (or a detached HEAD): the project folder', () => {
    expect(taskKeyOf({ name: 'Work', branch: '', cwd: '/w/a' })).toEqual({ key: 'project:/w/a', kind: 'project', label: '/w/a', project: '/w/a' });
    expect(taskKeyOf({ name: 'Work', branch: 'HEAD', cwd: '/w/a' }).kind).toBe('project');
    expect(taskKeyOf({ name: 'Work', branch: '', cwd: '/Users/me/.agents-view/qa' })).toMatchObject({ key: 'project:Temporary folders', label: 'Temporary folders' });
  });
});

describe('usageReport — cost by task', () => {
  const mk = () => {
    const repo = new Repo(openDb(':memory:'));
    repo.upsertSession({ id: 'T1', name: 'ABC-615 : desk', cwd: '/w/a', branch: 'main', source: 'cli', startedAt: NOW - 10 * DAY, lastEventAt: NOW });
    repo.upsertSession({ id: 'T2', name: 'Follow-up', cwd: '/w/b', branch: 'feature/abc-615-fix', source: 'cli', startedAt: NOW - 2 * DAY, lastEventAt: NOW });
    repo.upsertSession({ id: 'B1', name: 'Traces', cwd: '/w/a', branch: 'feature/traces', source: 'cli', startedAt: NOW - DAY, lastEventAt: NOW });
    repo.upsertSession({ id: 'M1', name: 'Chores', cwd: '/w/a', branch: 'master', source: 'cli', startedAt: NOW - DAY, lastEventAt: NOW });
    repo.upsertSession({ id: 'P1', name: 'Notes', cwd: '/w/c', branch: '', source: 'cli', startedAt: NOW - DAY, lastEventAt: NOW });
    // a dashboard chat branch of T1 (its own name has no ticket): it counts under the conversation's task
    repo.upsertSession({ id: 'T1c', name: 'copy', cwd: '/w/a', branch: 'main', source: 'sdk', startedAt: NOW - 1000, lastEventAt: NOW });
    repo.setForkOf('T1c', 'T1');
    repo.insertUsage([
      u('a', NOW - 1000, { sessionId: 'T1', costUsd: 3, input: 10, output: 20, cacheWrite: 30, cacheWrite1h: 40, cacheRead: 999 }),
      u('b', NOW - 500, { sessionId: 'T1c', costUsd: 2, output: 5, cacheRead: 0 }),
      u('c', NOW - 3 * DAY, { sessionId: 'T2', costUsd: 4, output: 7, cacheRead: 0 }),
      u('d', NOW - 2000, { sessionId: 'B1', costUsd: 1.5, output: 1, cacheRead: 0 }),
      u('e', NOW - 20 * DAY, { sessionId: 'M1', costUsd: 8, output: 1, cacheRead: 0 }),
      u('f', NOW - 3000, { sessionId: 'P1', costUsd: 0.5, output: 1, cacheRead: 0 }),
    ]);
    return repo;
  };
  it('groups $, new tokens, conversations and last activity by task; sessions listed per task', () => {
    const r = usageReport(mk(), { days: 30, now: NOW, tzOffsetMin: 0, prices: FALLBACK_PRICES });
    const d30 = r.byTask.d30;
    expect(d30.map(t => [t.key, t.costUsd])).toEqual([['ticket:ABC-615', 9], ['main:/w/a', 8], ['branch:/w/a:feature/traces', 1.5], ['project:/w/c', 0.5]]);
    const ds = d30[0];
    expect(ds).toMatchObject({ kind: 'ticket', label: 'ABC-615', tokens: 10 + 20 + 30 + 40 + 5 + 7, lastActive: NOW - 500 });
    // the chat branch is folded into its conversation: 2 sessions, not 3
    expect(ds.sessions.map(s => [s.id, s.name, s.costUsd])).toEqual([['T1', 'ABC-615 : desk', 5], ['T2', 'Follow-up', 4]]);
    expect(ds.sessions[0]).toMatchObject({ tokens: 105, lastActive: NOW - 500, branch: 'main', project: '/w/a' });
    // every dollar of the window is in exactly one task
    expect(d30.reduce((a, t) => a + t.costUsd, 0)).toBeCloseTo(r.totals.d30.costUsd);
  });
  it('follows the window: today and 7 days hold only what happened in them', () => {
    const r = usageReport(mk(), { days: 30, now: NOW, tzOffsetMin: 0, prices: FALLBACK_PRICES });
    expect(r.byTask.today.map(t => [t.key, t.costUsd])).toEqual([['ticket:ABC-615', 5], ['branch:/w/a:feature/traces', 1.5], ['project:/w/c', 0.5]]);
    expect(r.byTask.today[0].sessions.map(s => s.id)).toEqual(['T1']);
    expect(r.byTask.d7.map(t => [t.key, t.costUsd])).toEqual([['ticket:ABC-615', 9], ['branch:/w/a:feature/traces', 1.5], ['project:/w/c', 0.5]]);
    for (const w of ['today', 'd7', 'd30'] as const) expect(r.byTask[w].reduce((a, t) => a + t.costUsd, 0)).toBeCloseTo(r.totals[w].costUsd);
  });
});

describe('usageReport — biggest users of the current limit windows', () => {
  it('top 3 conversations by $ since each window started (chat branches folded), matching the window cost', () => {
    const repo = new Repo(openDb(':memory:'));
    for (const [id, name] of [['A', 'Alpha'], ['B', 'Beta'], ['C', 'Gamma'], ['D', 'Delta'], ['Ac', 'copy']]) repo.upsertSession({ id, name, cwd: '/w/a', branch: '', source: 'cli', startedAt: NOW - 3 * DAY, lastEventAt: NOW });
    repo.setForkOf('Ac', 'A');
    repo.insertUsage([
      u('1', NOW - 2 * DAY, { sessionId: 'D', costUsd: 50 }),
      u('2', NOW - 6 * DAY, { sessionId: 'B', costUsd: 100 }), // before the weekly window
      u('3', NOW - 1 * DAY, { sessionId: 'B', costUsd: 10 }),
      u('4', NOW - 2 * 3_600_000, { sessionId: 'A', costUsd: 6 }),
      u('5', NOW - 1 * 3_600_000, { sessionId: 'Ac', costUsd: 4 }),
      u('6', NOW - 1 * 3_600_000, { sessionId: 'C', costUsd: 5 }),
      u('7', NOW - 4 * 3_600_000, { sessionId: 'B', costUsd: 1 }), // before the 5-hour window
    ]);
    const r = usageReport(repo, { days: 30, now: NOW, tzOffsetMin: 0, prices: FALLBACK_PRICES, windows: { fiveHour: NOW - 3 * 3_600_000, sevenDay: NOW - 5 * DAY } });
    expect(r.windowCost).toEqual({ fiveHour: 15, sevenDay: 76 });
    expect(r.windowTop.sevenDay!.map(s => [s.id, s.name, s.costUsd])).toEqual([['D', 'Delta', 50], ['B', 'Beta', 11], ['A', 'Alpha', 10]]);
    expect(r.windowTop.fiveHour!.map(s => [s.id, s.costUsd])).toEqual([['A', 10], ['C', 5]]);
  });
  it('no window (or one older than the kept days): no top list', () => {
    const repo = new Repo(openDb(':memory:'));
    const r = usageReport(repo, { days: 1, now: NOW, tzOffsetMin: 0, prices: FALLBACK_PRICES, windows: { sevenDay: NOW - 5 * DAY } });
    expect(r.windowTop).toEqual({});
  });
});
