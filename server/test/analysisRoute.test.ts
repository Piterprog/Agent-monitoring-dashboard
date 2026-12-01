import { describe, it, expect } from 'vitest';
import { buildHttp } from '../src/api/http.js';
import { openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import { LiveState } from '../src/live/liveState.js';
import { Hub } from '../src/api/ws.js';
import { loadConfig } from '../src/config.js';

const H = 3_600_000, DAY = 86_400_000;
const NOW = Date.parse('2026-11-30T20:00:00Z');

describe('GET /api/analysis/*', () => {
  it('answers every chart; the period is capped by retention; no dollars in any answer', async () => {
    const repo = new Repo(openDb(':memory:'));
    repo.updateSettings({ retentionDays: 14 });
    const live = new LiveState(600_000);
    live.limits = { ts: NOW, sevenDay: { usedPct: 25, resetsAt: NOW + 5 * DAY } };
    repo.upsertSession({ id: 'S1', name: 'One', cwd: '/w/a', branch: 'm', source: 'cli', startedAt: NOW - 3 * DAY, lastEventAt: NOW });
    repo.insertUsage([{ key: 'a', ts: NOW - H, sessionId: 'S1', agentId: 'main', model: 'claude-opus-5-5', input: 1, output: 1, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 0, costUsd: 4 }]);
    const app = await buildHttp(loadConfig({ HOME: '/nowhere' }), { repo, live, hub: new Hub(), now: () => NOW });
    try {
      for (const c of ['pace', 'week', 'models', 'rhythm', 'autonomy', 'delegation']) {
        const res = await app.inject({ method: 'GET', url: `/api/analysis/${c}?days=90&tz=-120&tzName=Asia%2FJerusalem` });
        expect(res.statusCode, c).toBe(200);
        expect(res.body, c).not.toMatch(/usd|cost|\$/i);
      }
      const m = (await app.inject({ method: 'GET', url: '/api/analysis/models?days=90&tz=0' })).json();
      expect(m.days).toHaveLength(14);
      const w = (await app.inject({ method: 'GET', url: '/api/analysis/week' })).json();
      expect(w.usedPct).toBe(25);
      expect(w.byModel).toEqual([{ key: 'claude-opus-5-5', label: 'claude-opus-5-5', share: 1, pts: 25 }]);
    } finally { await app.close(); }
  });
});
