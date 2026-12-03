import { describe, it, expect } from 'vitest';
import { buildHttp } from '../src/api/http.js';
import { openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import { LiveState } from '../src/live/liveState.js';
import { Hub } from '../src/api/ws.js';
import { loadConfig } from '../src/config.js';

const ORIGIN = { origin: 'http://localhost:7420' };

async function setup() {
  const repo = new Repo(openDb(':memory:'));
  const app = await buildHttp(loadConfig({ HOME: '/nowhere' }), { repo, live: new LiveState(600_000), hub: new Hub() });
  return { app, repo };
}

describe('settings.tips', () => {
  it('defaults to on', async () => {
    const { repo } = await setup();
    expect(repo.getSettings().tips).toBe('on');
  });
  it('stores quiet and off', async () => {
    const { app, repo } = await setup();
    const r = await app.inject({ method: 'PATCH', url: '/api/settings', payload: { tips: 'quiet' }, headers: ORIGIN });
    expect(r.statusCode).toBe(200);
    expect(repo.getSettings().tips).toBe('quiet');
    await app.inject({ method: 'PATCH', url: '/api/settings', payload: { tips: 'off' }, headers: ORIGIN });
    expect(repo.getSettings().tips).toBe('off');
  });
  it('rejects anything else', async () => {
    const { app } = await setup();
    const r = await app.inject({ method: 'PATCH', url: '/api/settings', payload: { tips: 'loud' }, headers: ORIGIN });
    expect(r.statusCode).toBe(400);
  });
});
