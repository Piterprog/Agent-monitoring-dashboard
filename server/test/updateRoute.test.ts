import { describe, it, expect } from 'vitest';
import { buildHttp, updateCommand } from '../src/api/http.js';
import { openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import { LiveState } from '../src/live/liveState.js';
import { Hub } from '../src/api/ws.js';
import { loadConfig } from '../src/config.js';
import { appVersion, createUpdateChecker } from '../src/update/updateCheck.js';

const NOW = Date.parse('2026-12-01T20:00:00Z');
const ORIGIN = { origin: 'http://localhost:7420' };

async function setup() {
  const repo = new Repo(openDb(':memory:'));
  let calls = 0;
  const fetchStub = (async () => { calls++; return new Response(JSON.stringify({ tag_name: 'v9.9.9', body: '* new', html_url: 'https://github.com/x/releases/tag/v9.9.9', published_at: '2026-12-01T00:00:00Z' }), { status: 200 }); }) as unknown as typeof fetch;
  const update = createUpdateChecker({ fetch: fetchStub, now: () => NOW, installed: '0.1.2', command: 'git pull && sh start.sh', enabled: () => repo.getSettings().checkUpdates });
  const app = await buildHttp(loadConfig({ HOME: '/nowhere' }), { repo, live: new LiveState(600_000), hub: new Hub(), now: () => NOW, update });
  return { app, repo, calls: () => calls };
}

describe('update routes', () => {
  it('/api/health tells the installed version', async () => {
    const { app } = await setup();
    expect((await app.inject({ method: 'GET', url: '/api/health' })).json().version).toBe(appVersion());
  });

  it('the check is off by default: GET /api/update answers without asking GitHub, POST check is refused', async () => {
    const { app, calls } = await setup();
    const st = (await app.inject({ method: 'GET', url: '/api/update' })).json();
    expect(st).toMatchObject({ installed: '0.1.2', enabled: false, available: false, latest: null });
    const r = await app.inject({ method: 'POST', url: '/api/update/check', headers: ORIGIN });
    expect(r.statusCode).toBe(409);
    expect(calls()).toBe(0);
  });

  it('turning checkUpdates on checks at once; POST check runs again', async () => {
    const { app, calls } = await setup();
    const put = await app.inject({ method: 'PATCH', url: '/api/settings', payload: { checkUpdates: true }, headers: ORIGIN });
    expect(put.statusCode).toBe(200);
    await new Promise(r => setImmediate(r));
    expect(calls()).toBe(1);
    const st = (await app.inject({ method: 'GET', url: '/api/update' })).json();
    expect(st).toMatchObject({ enabled: true, available: true, latest: { version: '9.9.9' } });
    const again = await app.inject({ method: 'POST', url: '/api/update/check', headers: ORIGIN });
    expect(again.statusCode).toBe(200);
    expect(calls()).toBe(2);
  });

  it('checkUpdates must be a boolean', async () => {
    const { app } = await setup();
    expect((await app.inject({ method: 'PATCH', url: '/api/settings', payload: { checkUpdates: 'yes' }, headers: ORIGIN })).statusCode).toBe(400);
  });

  it('without a checker (tests, old callers) /api/update still answers, disabled', async () => {
    const repo = new Repo(openDb(':memory:'));
    const app = await buildHttp(loadConfig({ HOME: '/nowhere' }), { repo, live: new LiveState(600_000), hub: new Hub(), now: () => NOW });
    expect((await app.inject({ method: 'GET', url: '/api/update' })).json()).toMatchObject({ installed: appVersion(), enabled: false, available: false });
  });

  it('the update command cds into the project folder, quoted when the path has spaces', () => {
    expect(updateCommand('/Users/me/Agent-monitoring-dashboard')).toBe('cd /Users/me/Agent-monitoring-dashboard && git pull && sh start.sh');
    expect(updateCommand("/Users/me/My Projects/it's/")).toBe(`cd '/Users/me/My Projects/it'\\''s' && git pull && sh start.sh`);
    expect(updateCommand('')).toBe('git pull && sh start.sh');
  });
});
