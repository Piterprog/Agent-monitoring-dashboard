import { describe, it, expect } from 'vitest';
import { buildHttp } from '../src/api/http.js';
import { openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import { LiveState } from '../src/live/liveState.js';
import { Hub } from '../src/api/ws.js';
import { loadConfig } from '../src/config.js';

const H = 3_600_000;
const NOW = Date.parse('2026-11-30T20:00:00Z');

describe('GET /api/usage', () => {
  it('takes the viewer\'s zone name and sums $ inside the current limit windows', async () => {
    const repo = new Repo(openDb(':memory:'));
    const live = new LiveState(600_000);
    live.limits = { ts: NOW, stale: false, fiveHour: { usedPct: 15, resetsAt: NOW + 2 * H }, sevenDay: { usedPct: 25, resetsAt: NOW + 5 * 24 * H } };
    repo.upsertSession({ id: 'S1', name: 'One', cwd: '/w/a', branch: 'm', source: 'cli', startedAt: NOW - 40 * 24 * H, lastEventAt: NOW });
    const rec = (key: string, ts: number, costUsd: number) => ({ key, ts, sessionId: 'S1', agentId: 'main', model: 'claude-opus-5-5', input: 0, output: 0, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 0, costUsd });
    // 5-hour window started 3 h ago, weekly 2 days ago; 22:00Z is midnight in Jerusalem (UTC+2)
    repo.insertUsage([rec('a', NOW - H, 1), rec('b', NOW - 4 * H, 2), rec('c', Date.parse('2026-11-29T22:00:00Z'), 4)]);
    const app = await buildHttp(loadConfig({ HOME: '/nowhere' }), { repo, live, hub: new Hub(), now: () => NOW });
    try {
      const r = (await app.inject({ method: 'GET', url: '/api/usage?days=30&tz=-120&tzName=Asia%2FJerusalem' })).json();
      expect(r.windowCost).toEqual({ fiveHour: 1, sevenDay: 7 });
      expect(r.windowTop.sevenDay).toEqual([{ id: 'S1', name: 'One', startedAt: NOW - 40 * 24 * H, costUsd: 7 }]);
      expect(r.byTask.d30.map((t: { key: string; costUsd: number }) => [t.key, t.costUsd])).toEqual([['branch:/w/a:m', 7]]);
      expect(r.byDay.map((d: { day: string }) => d.day)).toEqual(['2026-11-30']);
    } finally { await app.close(); }
  });
});
