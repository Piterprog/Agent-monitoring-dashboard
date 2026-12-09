import { describe, it, expect } from 'vitest';
import { MIGRATIONS, openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import { DayError, dayReport, type DayOpts } from '../src/api/day.js';
import type { AvEvent, LiveSession, UsageRec } from '@av/shared';

const MIN = 60_000, H = 3_600_000, DAY = 86_400_000;
// Jerusalem is UTC+2 in November: 2026-11-30 local = 2026-11-29T22:00Z … 2026-11-30T22:00Z
const NOW = Date.parse('2026-11-30T20:00:00Z');
const JLM: Partial<DayOpts> = { tz: 'Asia/Jerusalem', tzOffsetMin: -120 };
const base = (o: Partial<DayOpts> = {}): DayOpts => ({ now: NOW, tzOffsetMin: 0, retentionDays: 14, onPlan: true, perToken: false, ...JLM, ...o });

let n = 0;
const ev = (sessionId: string, ts: number, p: Partial<AvEvent> = {}): AvEvent => ({ id: `e${n++}`, ts, sessionId, agentId: 'main', kind: 'tool_call', tool: 'Bash', ...p });
const use = (sessionId: string, ts: number, costUsd: number, p: Partial<UsageRec> = {}): UsageRec => ({ key: `u${n++}`, ts, sessionId, agentId: 'main', model: 'claude-opus-5-5', input: 100, output: 50, cacheWrite: 10, cacheWrite1h: 0, cacheRead: 1000, costUsd, ...p });
/** events every 30 s from a to b (inclusive) */
const run = (sessionId: string, a: number, b: number) => { const out: AvEvent[] = []; for (let t = a; t <= b; t += 30_000) out.push(ev(sessionId, t)); return out; };

function setup() {
  const repo = new Repo(openDb(':memory:'));
  const sess = (id: string, name: string, cwd: string, lastEventAt = NOW) => repo.upsertSession({ id, name, cwd, branch: 'main', source: 'cli', startedAt: NOW - 3 * DAY, lastEventAt });
  return { repo, sess };
}

describe('dayReport: local calendar days', () => {
  it('a span across local midnight is split between the two days; requests count on their own day', () => {
    const { repo, sess } = setup();
    sess('S1', 'Fix login', '/w/alpha');
    const mid = Date.parse('2026-11-29T22:00:00Z'); // local midnight in Jerusalem
    repo.insertEvents(run('S1', mid - 2 * MIN, mid + 3 * MIN));
    repo.insertUsage([use('S1', mid - MIN, 1), use('S1', mid + MIN, 2.5)]);
    const today = dayReport(repo, base());
    expect(today.date).toBe('2026-11-30');
    expect(today.from).toBe(mid);
    expect(today.to).toBe(mid + DAY);
    expect(today.today).toBe(true);
    expect(today.sessions).toHaveLength(1);
    expect(today.sessions[0]).toMatchObject({ id: 'S1', name: 'Fix login', project: 'alpha', cwd: '/w/alpha', costUsd: 2.5, tokens: 160, cacheReadTokens: 1000 });
    expect(today.sessions[0].activeMs).toBe(3 * MIN);
    const yday = dayReport(repo, base({ date: '2026-11-29' }));
    expect(yday.today).toBe(false);
    expect(yday.sessions[0].activeMs).toBe(2 * MIN);
    expect(yday.sessions[0].costUsd).toBe(1);
    // in UTC the whole run is on the 29th's evening … the 29th: 21:58–22:00 and 22:00–22:03 are both the 29th
    const utc = dayReport(repo, base({ tz: undefined, tzOffsetMin: 0, date: '2026-11-29' }));
    expect(utc.sessions[0].activeMs).toBe(5 * MIN);
    expect(utc.sessions[0].costUsd).toBe(3.5);
  });

  it('without a zone name a fixed offset is used (getTimezoneOffset minutes)', () => {
    const { repo, sess } = setup();
    sess('S1', 'One', '/w/a');
    repo.insertUsage([use('S1', Date.parse('2026-11-29T22:30:00Z'), 1)]);
    expect(dayReport(repo, base({ tz: undefined, tzOffsetMin: -120 })).totals.costUsd).toBe(1);
    expect(dayReport(repo, base({ tz: undefined, tzOffsetMin: 0 })).totals.costUsd).toBe(0);
  });

  it('a daylight-saving day is 25 hours long (New York, 1 Nov 2026)', () => {
    const { repo } = setup();
    const r = dayReport(repo, base({ tz: 'America/New_York', tzOffsetMin: 300, date: '2026-11-01', now: Date.parse('2026-11-05T12:00:00Z') }));
    expect(r.from).toBe(Date.parse('2026-11-01T04:00:00Z'));
    expect(r.to).toBe(Date.parse('2026-11-02T05:00:00Z'));
  });

  it('refuses a malformed date, a future day and a day past the kept history', () => {
    const { repo } = setup();
    for (const d of ['2026-11-31', '30-11-2026', '2026-1-1', 'today', '2026-12-01']) expect(() => dayReport(repo, base({ date: d })), d).toThrow(DayError);
    expect(() => dayReport(repo, base({ date: '2026-11-16', retentionDays: 14 }))).toThrow(DayError);
    const r = dayReport(repo, base({ date: '2026-11-17', retentionDays: 14 }));
    expect(r.oldest).toBe('2026-11-17');
  });
});

describe('dayReport: sessions and totals', () => {
  it('folds dashboard chat branches, counts sub-agents started that day, hides removed sessions, sorts by time worked', () => {
    const { repo, sess } = setup();
    sess('S1', 'Root', '/w/alpha'); sess('B1', 'Root copy', '/w/alpha'); repo.setForkOf('B1', 'S1');
    sess('S2', 'Short', '/Users/x/.agents-view/tmp');
    sess('S3', 'Removed', '/w/gone', NOW - 5 * H); repo.hideSession('S3', NOW - 4 * H);
    const t = Date.parse('2026-11-30T08:00:00Z');
    repo.insertEvents([...run('S1', t, t + 10 * MIN), ...run('B1', t + 20 * MIN, t + 25 * MIN), ...run('S2', t, t + MIN)]);
    repo.insertUsage([use('S1', t, 1), use('B1', t + 21 * MIN, 2), use('S2', t, 0.5), use('S3', t, 9)]);
    repo.upsertAgent('S1', { id: 'a1', parentId: 'main', type: 'Explore', description: '', task: '', startedAt: t + MIN, endedAt: t + 2 * MIN });
    repo.upsertAgent('B1', { id: 'a2', parentId: 'main', type: 'Explore', description: '', task: '', startedAt: t + 21 * MIN, endedAt: t + 22 * MIN });
    repo.upsertAgent('S1', { id: 'old', parentId: 'main', type: 'Explore', description: '', task: '', startedAt: t - DAY, endedAt: t - DAY + MIN });
    const r = dayReport(repo, base());
    expect(r.sessions.map(s => s.id)).toEqual(['S1', 'S2']);
    expect(r.sessions[0]).toMatchObject({ name: 'Root', activeMs: 15 * MIN, costUsd: 3, subAgents: 2 });
    expect(r.sessions[1].project).toBe('Temporary folders');
    expect(r.totals).toMatchObject({ sessions: 2, activeMs: 16 * MIN, costUsd: 3.5, subAgents: 2, tokens: 3 * 160 });
    expect(r.sessions[0].firstAt).toBe(t);
    expect(r.sessions[0].lastAt).toBe(t + 25 * MIN);
  });

  it('busiest hour: the local hour with the most work, spans split at hour edges', () => {
    const { repo, sess } = setup();
    sess('S1', 'One', '/w/a'); sess('S2', 'Two', '/w/b');
    // 09:50–10:20 local (07:50–08:20Z) and 10:00–10:15 local in another session → 10:00 has 35 min
    repo.insertEvents([...run('S1', Date.parse('2026-11-30T07:50:00Z'), Date.parse('2026-11-30T08:20:00Z')), ...run('S2', Date.parse('2026-11-30T08:00:00Z'), Date.parse('2026-11-30T08:15:00Z'))]);
    repo.insertUsage([use('S1', Date.parse('2026-11-30T08:05:00Z'), 2)]);
    const r = dayReport(repo, base());
    expect(r.busiestHour).toEqual({ hour: 10, activeMs: 35 * MIN, costUsd: 2 });
    expect(dayReport(setup().repo, base()).busiestHour).toBeNull();
  });

  it('a quiet day: no sessions, zero totals, a headline anyway', () => {
    const r = dayReport(setup().repo, base());
    expect(r.sessions).toEqual([]);
    expect(r.totals).toMatchObject({ sessions: 0, activeMs: 0, costUsd: 0 });
    expect(r.headline).toBe('Today: 0 sessions · $0.00 · 0 unfinished');
  });

  it('$ hidden (a plan without showCost): the headline leaves the $ out and the report says so', () => {
    const r = dayReport(setup().repo, base({ showCost: false }));
    expect(r.headline).toBe('Today: 0 sessions · 0 unfinished');
    expect(r.showCost).toBe(false);
    expect(dayReport(setup().repo, base()).showCost).toBe(true);
  });
});

describe('dayReport: unfinished', () => {
  const liveSession = (p: Partial<LiveSession>): LiveSession => ({ id: 'L', name: 'L', cwd: '/w/l', branch: 'm', source: 'cli', status: 'idle', startedAt: NOW - H, lastEventAt: NOW - MIN, tokens: 0, costUsd: 0, agents: [], ...p });
  const agent = (status: 'running' | 'done') => ({ id: Math.random().toString(36), parentId: 'main', type: 'Explore', description: '', task: '', status, startedAt: NOW - MIN, tokens: 0, toolCalls: 0, children: 0 });

  it('today: open sessions waiting for input, with running sub-agents, or still working (from the live state)', () => {
    const { repo } = setup();
    const live = [
      liveSession({ id: 'W', name: 'Waits', status: 'waiting' }),
      liveSession({ id: 'J', name: 'Job asks', status: 'idle', job: { state: 'blocked', needs: 'pick a db' } }),
      liveSession({ id: 'A', name: 'Agents', status: 'idle', agents: [agent('running'), agent('running'), agent('done')] }),
      liveSession({ id: 'R', name: 'Runs', status: 'running', agents: [{ ...agent('running'), id: 'main', parentId: null, type: 'main' }] }), // its main agent is no sub-agent
      liveSession({ id: 'I', name: 'Idle', status: 'idle', agents: [agent('done')] }),
      liveSession({ id: 'E', name: 'Closed', status: 'ended', agents: [agent('running')] }),
    ];
    const r = dayReport(repo, base({ live }));
    expect(r.unfinished.map(u => [u.id, u.reason, u.agents])).toEqual([['W', 'input', 0], ['J', 'input', 0], ['A', 'agents', 2], ['R', 'working', 0]]);
    expect(r.unfinished.every(u => u.open)).toBe(true);
    expect(r.headline).toBe('Today: 0 sessions · $0.00 · 4 unfinished');
  });

  it('an earlier day: sub-agents started that day and not finished by its end', () => {
    const { repo, sess } = setup();
    sess('S1', 'One', '/w/a');
    const t = Date.parse('2026-11-29T10:00:00Z');
    repo.insertEvents(run('S1', t, t + MIN));
    repo.upsertAgent('S1', { id: 'open', parentId: 'main', type: 'x', description: '', task: '', startedAt: t });
    repo.upsertAgent('S1', { id: 'late', parentId: 'main', type: 'x', description: '', task: '', startedAt: t, endedAt: Date.parse('2026-11-30T01:00:00Z') });
    repo.upsertAgent('S1', { id: 'done', parentId: 'main', type: 'x', description: '', task: '', startedAt: t, endedAt: t + MIN });
    const r = dayReport(repo, base({ date: '2026-11-29', live: [liveSession({ id: 'S1', status: 'idle' })] }));
    expect(r.unfinished).toEqual([{ id: 'S1', name: 'One', project: 'a', reason: 'agents', agents: 2, open: true }]);
    expect(r.headline).toBe('Sun, Nov 29: 1 session · $0.00 · 1 unfinished');
  });
});

describe('dayReport: limits and edits', () => {
  it('on a plan: the highest 5-hour % that day and the weekly % at its end', () => {
    const { repo } = setup();
    const s = (ts: string, window: 'fiveHour' | 'sevenDay', usedPct: number, resetsAt: number) => repo.addLimitSample({ ts: Date.parse(ts), window, usedPct, resetsAt });
    s('2026-11-29T21:00:00Z', 'fiveHour', 90, NOW + DAY); // yesterday (local)
    s('2026-11-30T08:00:00Z', 'fiveHour', 40, NOW + DAY);
    s('2026-11-30T10:00:00Z', 'fiveHour', 72, NOW + DAY);
    s('2026-11-30T12:00:00Z', 'fiveHour', 10, NOW + DAY);
    s('2026-11-28T12:00:00Z', 'sevenDay', 20, NOW + 3 * DAY);
    s('2026-11-30T12:00:00Z', 'sevenDay', 33, NOW + 3 * DAY);
    expect(dayReport(repo, base()).limits).toEqual({ fiveHourMaxPct: 72, sevenDayEndPct: 33 });
    // an earlier day with no 5-hour reading: the weekly % carried from before
    expect(dayReport(repo, base({ date: '2026-11-29' })).limits).toEqual({ fiveHourMaxPct: 90, sevenDayEndPct: 20 });
    // with an API key there are no plan limits
    expect(dayReport(repo, base({ onPlan: false })).limits).toBeUndefined();
    expect(dayReport(setup().repo, base()).limits).toBeUndefined();
  });

  it('a weekly reading from a window that reset before the day ended is not shown', () => {
    const { repo } = setup();
    repo.addLimitSample({ ts: Date.parse('2026-11-25T12:00:00Z'), window: 'sevenDay', usedPct: 80, resetsAt: Date.parse('2026-11-30T06:00:00Z') });
    expect(dayReport(repo, base()).limits).toBeUndefined();
  });

  it('edits: skipped while the file-change table is absent, counted per session once it exists', () => {
    // a database without the file-change table (feature-detected, not assumed)
    const repo = new Repo(openDb(':memory:', { migrations: MIGRATIONS.slice(0, 1) }));
    repo.raw.exec('ALTER TABLE session_forks ADD COLUMN own INTEGER NOT NULL DEFAULT 0'); // the rest of today's schema
    repo.upsertSession({ id: 'S1', name: 'One', cwd: '/w/a', branch: 'main', source: 'cli', startedAt: NOW - 3 * DAY, lastEventAt: NOW });
    const t = Date.parse('2026-11-30T08:00:00Z');
    repo.insertEvents(run('S1', t, t + MIN));
    let r = dayReport(repo, base());
    expect(r.hasEdits).toBe(false);
    expect(r.sessions[0].edits).toBeUndefined();
    expect(r.totals.edits).toBeUndefined();
    repo.raw.exec('CREATE TABLE file_changes (session_id TEXT NOT NULL, call_id TEXT NOT NULL, agent_id TEXT, ts INTEGER NOT NULL, path TEXT NOT NULL, status TEXT NOT NULL)');
    const ins = repo.raw.prepare("INSERT INTO file_changes (session_id, call_id, agent_id, ts, path, status) VALUES (?, ?, 'main', ?, ?, ?)");
    ins.run('S1', 'c1', t, '/w/a/x.ts', 'ok'); ins.run('S1', 'c2', t + 1, '/w/a/x.ts', 'ok'); ins.run('S1', 'c3', t + 2, '/w/a/y.ts', 'ok');
    // failed or denied calls changed nothing; another day does not count
    ins.run('S1', 'c4', t + 3, '/w/a/q.ts', 'failed'); ins.run('S1', 'c5', t + 4, '/w/a/q.ts', 'denied');
    ins.run('S1', 'c6', t - DAY, '/w/a/z.ts', 'ok');
    r = dayReport(repo, base());
    expect(r.hasEdits).toBe(true);
    expect(r.sessions[0]).toMatchObject({ edits: 3, files: 2 });
    expect(r.totals).toMatchObject({ edits: 3, files: 2 });
  });
});
