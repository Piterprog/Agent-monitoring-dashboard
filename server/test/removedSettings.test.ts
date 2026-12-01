import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildHttp } from '../src/api/http.js';
import { openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import { LiveState } from '../src/live/liveState.js';
import { Hub } from '../src/api/ws.js';
import { loadConfig } from '../src/config.js';

let app: FastifyInstance, repo: Repo;
beforeEach(async () => {
  repo = new Repo(openDb(':memory:'));
  app = await buildHttp(loadConfig({ HOME: '/nowhere' }), { repo, live: new LiveState(600_000), hub: new Hub(), now: () => 0, onChange: () => {} });
});
afterEach(async () => { await app.close(); });
const patch = (payload: object) => app.inject({ method: 'PATCH', url: '/api/settings', payload });

describe('removed settings are ignored harmlessly', () => {
  it('groupBy (the removed Status | Project toggle): a stored value is not read back, and a stale tab sending it is not refused', async () => {
    (repo as unknown as { db: { prepare(q: string): { run(...a: unknown[]): void } } }).db.prepare("INSERT INTO settings (key, value) VALUES ('groupBy', '\"project\"')").run();
    expect(repo.getSettings()).not.toHaveProperty('groupBy');
    expect((await app.inject({ method: 'GET', url: '/api/settings' })).json()).not.toHaveProperty('groupBy');
    const r = await patch({ groupBy: 'project' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).not.toHaveProperty('groupBy');
  });
  it('view "wall" (the removed Wall): a stored one reads as the graph; a stale tab saving it gets the graph, not an error', async () => {
    (repo as unknown as { db: { prepare(q: string): { run(...a: unknown[]): void } } }).db.prepare("INSERT INTO settings (key, value) VALUES ('view', '\"wall\"')").run();
    expect(repo.getSettings().view).toBe('graph');
    const r = await patch({ view: 'wall' });
    expect(r.statusCode).toBe(200);
    expect(r.json().view).toBe('graph');
    expect((await patch({ view: 'nope' })).statusCode).toBe(400);
  });
  it('apiKeyMode, logOpen and logHeight (the old API-key switch and the removed bottom log) are gone: not read back, not refused', async () => {
    const db = (repo as unknown as { db: { prepare(q: string): { run(...a: unknown[]): void } } }).db;
    for (const [k, v] of [['apiKeyMode', 'true'], ['logOpen', 'false'], ['logHeight', '490']]) db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(k, v);
    for (const k of ['apiKeyMode', 'logOpen', 'logHeight']) expect(repo.getSettings()).not.toHaveProperty(k);
    const r = await patch({ apiKeyMode: true, logOpen: true, logHeight: 300 });
    expect(r.statusCode).toBe(200);
    for (const k of ['apiKeyMode', 'logOpen', 'logHeight']) expect(r.json()).not.toHaveProperty(k);
  });
});
