import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildHttp } from '../src/api/http.js';
import { openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import { LiveState } from '../src/live/liveState.js';
import { Hub } from '../src/api/ws.js';
import { loadConfig } from '../src/config.js';

const H = 3_600_000;
const NOW = Date.parse('2026-11-30T20:00:00Z');
let app: FastifyInstance, repo: Repo, live: LiveState;
beforeEach(async () => {
  repo = new Repo(openDb(':memory:'));
  live = new LiveState(600_000);
  app = await buildHttp(loadConfig({ HOME: '/nowhere' }), { repo, live, hub: new Hub(), now: () => NOW });
});
afterEach(async () => { await app.close(); });
const get = (url: string) => app.inject({ method: 'GET', url });
const patch = (payload: object) => app.inject({ method: 'PATCH', url: '/api/settings', payload });

describe('GET /api/day', () => {
  it('a local day in the viewer\'s zone (tzName wins over the fixed offset), today by default', async () => {
    repo.upsertSession({ id: 'S1', name: 'One', cwd: '/w/a', branch: 'm', source: 'cli', startedAt: NOW - 2 * H, lastEventAt: NOW });
    const rec = (key: string, ts: number, costUsd: number) => ({ key, ts, sessionId: 'S1', agentId: 'main', model: 'claude-opus-5-5', input: 1, output: 1, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 0, costUsd });
    // 22:30Z on the 29th is already the 30th in Jerusalem
    repo.insertUsage([rec('a', Date.parse('2026-11-29T22:30:00Z'), 2), rec('b', Date.parse('2026-11-29T21:30:00Z'), 5)]);
    let r = await get('/api/day?tz=0&tzName=Asia%2FJerusalem');
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ date: '2026-11-30', today: true, totals: { sessions: 1, costUsd: 2 } });
    r = await get('/api/day?date=2026-11-29&tz=-120&tzName=Asia%2FJerusalem');
    expect(r.json()).toMatchObject({ date: '2026-11-29', today: false, totals: { costUsd: 5 } });
    // an unknown zone name falls back to the offset
    r = await get('/api/day?date=2026-11-30&tz=-120&tzName=Not%2FAZone');
    expect(r.json().totals.costUsd).toBe(2);
  });

  it('a bad, future or too-old day is a 400; the oldest day follows retention', async () => {
    for (const d of ['x', '2026-13-01', '2026-12-05', '2026-11-01']) expect((await get(`/api/day?date=${d}&tz=0`)).statusCode, d).toBe(400);
    expect((await get('/api/day?tz=0')).json().oldest).toBe('2026-11-17');
  });

  it('$ is spend with an API key (no limits); on a plan $ is API-equivalent and the day\'s limits come along', async () => {
    repo.addLimitSample({ ts: NOW - H, window: 'fiveHour', usedPct: 55, resetsAt: NOW + H });
    // no account here: an API key
    let r = (await get('/api/day?tz=0')).json();
    expect(r.perToken).toBe(true);
    expect(r.limits).toBeUndefined();
    await patch({ plan: 'max' });
    r = (await get('/api/day?tz=0')).json();
    expect(r.perToken).toBe(false);
    expect(r.limits).toEqual({ fiveHourMaxPct: 55 });
  });

  it('is a read: it never writes the settings or the sessions', async () => {
    const before = JSON.stringify(repo.getSettings());
    await get('/api/day?tz=0');
    expect(JSON.stringify(repo.getSettings())).toBe(before);
    expect((await app.inject({ method: 'POST', url: '/api/day' })).statusCode).toBe(404);
  });
});

describe('showCost setting (API-equivalent $ on a plan)', () => {
  it('off by default; a boolean, persisted; anything else is refused', async () => {
    expect((await get('/api/settings')).json()).toMatchObject({ showCost: false });
    for (const bad of ['yes', 1, null]) expect((await patch({ showCost: bad })).statusCode, String(bad)).toBe(400);
    const ok = await patch({ showCost: true });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ showCost: true });
    expect(repo.getSettings().showCost).toBe(true);
  });
  it('/api/day: a plan hides $ by default (headline without $); showCost or an API key shows it', async () => {
    await patch({ plan: 'team', showCost: false });
    let d = (await get('/api/day?tz=0')).json();
    expect(d.showCost).toBe(false);
    expect(d.headline).not.toContain('$');
    await patch({ showCost: true });
    expect((await get('/api/day?tz=0')).json().showCost).toBe(true);
    await patch({ plan: 'api', showCost: false });
    d = (await get('/api/day?tz=0')).json();
    expect(d.showCost).toBe(true);
    expect(d.headline).toContain('$');
  });
});

describe('day summary settings', () => {
  it('off by default at 18:00', async () => {
    expect((await get('/api/settings')).json()).toMatchObject({ notifyDaySummary: false, daySummaryAt: '18:00' });
  });

  it('a boolean switch and a 24-hour HH:MM time; anything else is refused', async () => {
    for (const bad of ['yes', 1, null]) expect((await patch({ notifyDaySummary: bad })).statusCode, String(bad)).toBe(400);
    for (const bad of ['6pm', '24:00', '18:60', '7:30', '18:00:00', 1800, null, '']) expect((await patch({ daySummaryAt: bad })).statusCode, String(bad)).toBe(400);
    const ok = await patch({ notifyDaySummary: true, daySummaryAt: '07:05' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ notifyDaySummary: true, daySummaryAt: '07:05' });
    expect((await patch({ daySummaryAt: '23:59' })).json().daySummaryAt).toBe('23:59');
  });
});
