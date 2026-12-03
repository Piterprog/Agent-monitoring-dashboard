import { describe, it, expect } from 'vitest';
import { buildHttp } from '../src/api/http.js';
import { openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import { LiveState } from '../src/live/liveState.js';
import { Hub } from '../src/api/ws.js';
import { loadConfig } from '../src/config.js';
import { TipEngine } from '../src/tips/engine.js';

const ORIGIN = { origin: 'http://localhost:7420' };
const NOW = Date.parse('2026-12-03T12:00:00Z');

async function setup() {
  const repo = new Repo(openDb(':memory:'));
  const tips = new TipEngine({ repo, claudeDir: '/nowhere' });
  let changed = 0;
  const app = await buildHttp(loadConfig({ HOME: '/nowhere' }), { repo, live: new LiveState(600_000), hub: new Hub(), now: () => NOW, tips, onChange: () => { changed++; } });
  return { app, repo, tips, changed: () => changed };
}

describe('tips API', () => {
  it('GET /api/tips/library lists the catalog', async () => {
    const { app } = await setup();
    const r = await app.inject({ method: 'GET', url: '/api/tips/library' });
    expect(r.statusCode).toBe(200);
    expect(r.json().entries.length).toBeGreaterThanOrEqual(12);
  });

  it('GET /api/tips/library also says which habits you use and what is next for you', async () => {
    const { app, tips } = await setup();
    tips.refreshHistory(NOW);
    const body = (await app.inject({ method: 'GET', url: '/api/tips/library' })).json();
    expect(body.habits['plan-mode']).toEqual({ doing: false, evidence: expect.any(String) });
    expect(Array.isArray(body.next)).toBe(true);
    expect(body.next.length).toBeLessThanOrEqual(3);
  });

  it('POST an action with no body works (the empty-JSON gotcha) and pushes a snapshot', async () => {
    const { app, repo, changed } = await setup();
    for (const action of ['dismiss', 'snooze', 'acted', 'shown']) {
      const r = await app.inject({ method: 'POST', url: `/api/tips/${encodeURIComponent(`ctx-high:s-${action}:0`)}/${action}`, headers: { ...ORIGIN, 'content-type': 'application/json' } });
      expect(r.statusCode).toBe(200);
    }
    expect(repo.tipStates().get('ctx-high:s-dismiss:0')!.state).toBe('dismissed');
    expect(repo.tipStates().get('ctx-high:s-snooze:0')!.until).toBe(NOW + 86_400_000);
    expect(changed()).toBe(4);
  });

  it('POST shown says whether this tab was first (the pop-up is shown once across tabs)', async () => {
    const { app } = await setup();
    const k = encodeURIComponent('ctx-high:s1:0');
    expect((await app.inject({ method: 'POST', url: `/api/tips/${k}/shown`, headers: ORIGIN })).json()).toEqual({ ok: true, first: true });
    expect((await app.inject({ method: 'POST', url: `/api/tips/${k}/shown`, headers: ORIGIN })).json()).toEqual({ ok: true, first: false });
  });

  it('a key of an unknown rule is a 404', async () => {
    const { app } = await setup();
    expect((await app.inject({ method: 'POST', url: '/api/tips/nope:x:0/acted', headers: ORIGIN })).statusCode).toBe(404);
  });

  it('an unknown action is a 400', async () => {
    const { app } = await setup();
    expect((await app.inject({ method: 'POST', url: '/api/tips/k/explode', headers: ORIGIN })).statusCode).toBe(400);
  });

  it('mute / unmute a rule; an unknown rule is a 404; GET muted names them', async () => {
    const { app } = await setup();
    expect((await app.inject({ method: 'POST', url: '/api/tips/rules/model-mix/mute', headers: ORIGIN })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/tips/muted' })).json()).toEqual({ rules: [{ rule: 'model-mix', title: 'Pick the model per task' }] });
    expect((await app.inject({ method: 'POST', url: '/api/tips/rules/model-mix/unmute', headers: ORIGIN })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/tips/muted' })).json()).toEqual({ rules: [] });
    expect((await app.inject({ method: 'POST', url: '/api/tips/rules/nope/mute', headers: ORIGIN })).statusCode).toBe(404);
  });

  it('GET /api/tips/picked lists habits picked up', async () => {
    const { app, repo } = await setup();
    repo.setTipRest('plugin-match', 'typescript-lsp', NOW + 20 * 86_400_000, 'adopted');
    expect((await app.inject({ method: 'GET', url: '/api/tips/picked' })).json()).toEqual({ picked: [{ rule: 'plugin-match', subject: 'typescript-lsp', at: NOW - 10 * 86_400_000, text: 'Installed typescript-lsp' }] });
  });

  it('the Host guard still applies', async () => {
    const { app } = await setup();
    const r = await app.inject({ method: 'POST', url: '/api/tips/k/dismiss', headers: { host: 'evil.example.com', origin: 'http://evil.example.com' } });
    expect(r.statusCode).toBe(403);
  });
});
