import { describe, it, expect } from 'vitest';
import { rangePeriod } from '../src/api/analysis.js';
import { buildHttp } from '../src/api/http.js';
import { openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import { LiveState } from '../src/live/liveState.js';
import { Hub } from '../src/api/ws.js';
import { loadConfig } from '../src/config.js';

const DAY = 86_400_000;
const NOW = Date.parse('2026-11-30T20:00:00Z');
const base = { now: NOW, retention: 30, tz: undefined, tzOffsetMin: 0 };

describe('rangePeriod: a from–to range becomes the end of the last day and a number of days', () => {
  it('a past range ends at the last moment of its "to" day', () => {
    expect(rangePeriod({ ...base, from: '2026-11-23', to: '2026-11-27' })).toEqual({ now: Date.parse('2026-11-27T23:59:59.999Z'), days: 5, from: '2026-11-23', to: '2026-11-27' });
  });
  it('a range ending today (or later) ends now', () => {
    expect(rangePeriod({ ...base, from: '2026-11-29', to: '2026-12-05' })).toEqual({ now: NOW, days: 2, from: '2026-11-29', to: '2026-11-30' });
  });
  it('days before the kept history are cut off; at most 90 days', () => {
    expect(rangePeriod({ ...base, from: '2026-01-01', to: '2026-11-10' })).toEqual({ now: Date.parse('2026-11-10T23:59:59.999Z'), days: 10, from: '2026-11-01', to: '2026-11-10' });
    expect(rangePeriod({ ...base, retention: 365, from: '2026-01-01', to: '2026-11-30' })!.days).toBe(90);
  });
  it('the viewer\'s zone decides where a day ends', () => {
    // UTC+2: 27 Nov ends at 21:59:59.999Z
    expect(rangePeriod({ ...base, tzOffsetMin: -120, from: '2026-11-27', to: '2026-11-27' })!.now).toBe(Date.parse('2026-11-27T21:59:59.999Z'));
  });
  it('nonsense is refused: bad dates, from after to, a range wholly before the history', () => {
    for (const [from, to] of [['2026-13-01', '2026-11-30'], ['yesterday', '2026-11-30'], ['2026-11-28', '2026-11-27'], ['2026-01-01', '2026-01-05'], ['', '']])
      expect(rangePeriod({ ...base, from, to })).toBeNull();
  });
});

describe('GET /api/analysis/* with from and to', () => {
  it('a chart shows only the sessions of the range', async () => {
    const repo = new Repo(openDb(':memory:'));
    for (const [id, ts] of [['OLD', NOW - 5 * DAY], ['NEW', NOW - 3_600_000]] as const) {
      repo.upsertSession({ id, name: id, cwd: '/w', branch: 'm', source: 'cli', startedAt: ts, lastEventAt: ts });
      repo.insertEvents([{ id: id + '1', ts, sessionId: id, agentId: 'main', kind: 'tool_call', tool: 'Edit', target: 'a.ts' }, { id: id + '2', ts: ts + 60_000, sessionId: id, agentId: 'main', kind: 'tool_call', tool: 'Edit', target: 'b.ts' }]);
    }
    const app = await buildHttp(loadConfig({ HOME: '/nowhere' }), { repo, live: new LiveState(600_000), hub: new Hub(), now: () => NOW });
    try {
      const ids = async (q: string) => ((await app.inject({ method: 'GET', url: `/api/analysis/outcomes?tz=0&${q}` })).json().sessions as { id: string }[]).map(s => s.id).sort();
      expect(await ids('days=30')).toEqual(['NEW', 'OLD']);
      expect(await ids('from=2026-11-25&to=2026-11-25')).toEqual(['OLD']);
      // a bad range falls back to days
      expect(await ids('from=2026-11-28&to=2026-11-20&days=1')).toEqual(['NEW']);
    } finally { await app.close(); }
  });
});
