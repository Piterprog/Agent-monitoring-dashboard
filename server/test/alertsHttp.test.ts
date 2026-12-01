import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildHttp } from '../src/api/http.js';
import { openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import { LiveState } from '../src/live/liveState.js';
import { Hub } from '../src/api/ws.js';
import { loadConfig } from '../src/config.js';

const NOW = Date.parse('2026-11-30T12:00:00Z');
const MIN = 60_000;
let app: FastifyInstance, repo: Repo, live: LiveState, changes: number;
beforeEach(async () => {
  repo = new Repo(openDb(':memory:'));
  live = new LiveState(600_000);
  changes = 0;
  app = await buildHttp(loadConfig({ HOME: '/nowhere' }), { repo, live, hub: new Hub(), now: () => NOW, onChange: () => { changes++; } });
});
afterEach(async () => { await app.close(); });
const patch = (payload: object) => app.inject({ method: 'PATCH', url: '/api/settings', payload });

describe('alert settings and presence', () => {
  it('defaults: stuck after 10 min, waiting after 5 min', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/settings' })).json()).toMatchObject({ alertStuckMin: 10, alertWaitMin: 5 });
  });

  it('minutes: whole numbers 0 (off) … 240; anything else is refused', async () => {
    for (const bad of [-1, 1.5, 241, '10', null, true]) {
      expect((await patch({ alertStuckMin: bad })).statusCode, `stuck ${String(bad)}`).toBe(400);
      expect((await patch({ alertWaitMin: bad })).statusCode, `wait ${String(bad)}`).toBe(400);
    }
    const ok = await patch({ alertStuckMin: 0, alertWaitMin: 240 });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ alertStuckMin: 0, alertWaitMin: 240 });
  });

  it('a change reaches the live alerts at once (and pushes a new snapshot)', async () => {
    live.applySession({ id: 'A', name: 'A', cwd: '/w', branch: 'm', source: 'cli', startedAt: NOW - 1e7, lastEventAt: NOW - 12 * MIN });
    live.applyRegistry([{ pid: 1, sessionId: 'A', cwd: '/w', status: 'running', startedAt: NOW - 1e7, updatedAt: NOW - 1000 }]);
    const alerts = async () => (await app.inject({ method: 'GET', url: '/api/live' })).json().alerts;
    expect(await alerts()).toHaveLength(1);
    await patch({ alertStuckMin: 15 });
    expect(await alerts()).toEqual([]);
    expect(changes).toBeGreaterThan(0);
  });

  it('the stored thresholds apply from the start', async () => {
    repo.updateSettings({ alertStuckMin: 0 });
    const live2 = new LiveState(600_000);
    const app2 = await buildHttp(loadConfig({ HOME: '/nowhere' }), { repo, live: live2, hub: new Hub(), now: () => NOW });
    live2.applySession({ id: 'A', name: 'A', cwd: '/w', branch: 'm', source: 'cli', startedAt: NOW - 1e7, lastEventAt: NOW - 60 * MIN });
    live2.applyRegistry([{ pid: 1, sessionId: 'A', cwd: '/w', status: 'running', startedAt: NOW - 1e7, updatedAt: NOW - 1000 }]);
    expect((await app2.inject({ method: 'GET', url: '/api/live' })).json().alerts).toEqual([]);
    await app2.close();
  });

  it('POST /api/presence: booleans only, same-origin only; shows up in /api/live', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/presence', payload: { visible: 'yes', notify: false } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/presence', payload: { visible: true, notify: false }, headers: { origin: 'https://evil.example' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/presence', payload: { visible: true, notify: false }, headers: { origin: 'http://localhost:8080' } })).statusCode).toBe(403);
    const ok = await app.inject({ method: 'POST', url: '/api/presence', payload: { visible: true, notify: true }, headers: { origin: 'http://localhost:7420' } });
    expect(ok.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/live' })).json().presence).toEqual({ visibleAt: NOW, notifyAt: NOW });
  });
});
