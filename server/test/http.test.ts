import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildHttp } from '../src/api/http.js';
import { openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import { LiveState } from '../src/live/liveState.js';
import { Hub } from '../src/api/ws.js';
import { loadConfig } from '../src/config.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const NOW = Date.now();
let app: FastifyInstance, repo: Repo;
beforeEach(async () => {
  repo = new Repo(openDb(':memory:'));
  app = await buildHttp(loadConfig({ HOME: '/nowhere' }), { repo, live: new LiveState(600_000), hub: new Hub(), now: () => NOW });
});
afterEach(async () => { await app.close(); });

describe('HTTP API', () => {
  it('health reports the database schema version', async () => {
    const { SCHEMA_VERSION } = await import('../src/db/db.js');
    expect((await app.inject({ method: 'GET', url: '/api/health' })).json().schemaVersion).toBe(SCHEMA_VERSION);
  });
  it('health says whether the installed hook can hold prompts for the dashboard (its newest mode file carries hv ≥ 3: older copies hold prompts whose search folder or sandbox flag the line does not show)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'av-modes-'));
    const mk = async () => buildHttp(loadConfig({ HOME: '/nowhere', AV_MODES_DIR: dir }), { repo, live: new LiveState(600_000), hub: new Hub(), now: () => NOW });
    let a = await mk();
    expect((await a.inject({ method: 'GET', url: '/api/health' })).json().helpers.hookAnswers).toBeUndefined();
    fs.writeFileSync(path.join(dir, 'old.json'), JSON.stringify({ mode: 'plan', ts: 1 }));
    expect((await a.inject({ method: 'GET', url: '/api/health' })).json().helpers.hookAnswers).toBe(false);
    fs.writeFileSync(path.join(dir, 'v2.json'), JSON.stringify({ mode: 'plan', ts: 2, hv: 2 }));
    fs.utimesSync(path.join(dir, 'v2.json'), new Date(), new Date(Date.now() + 2000));
    await a.close(); a = await mk();
    expect((await a.inject({ method: 'GET', url: '/api/health' })).json().helpers.hookAnswers).toBe(false);
    await a.close();
    fs.writeFileSync(path.join(dir, 'new.json'), JSON.stringify({ mode: 'plan', ts: 2, hv: 3 }));
    fs.utimesSync(path.join(dir, 'new.json'), new Date(), new Date(Date.now() + 5000));
    a = await mk();
    expect((await a.inject({ method: 'GET', url: '/api/health' })).json().helpers.hookAnswers).toBe(true);
    await a.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  it('health gives the helper install command with the full path of this project on the Mac', async () => {
    const a2 = await buildHttp(loadConfig({ HOME: '/nowhere', AV_HOST_REPO: '/Users/me/My Projects/agents-view-system' }), { repo, live: new LiveState(600_000), hub: new Hub(), now: () => NOW });
    expect((await a2.inject({ method: 'GET', url: '/api/health' })).json().installCmd).toBe("sh '/Users/me/My Projects/agents-view-system/helper/install.sh'");
    await a2.close();
    expect((await app.inject({ method: 'GET', url: '/api/health' })).json().installCmd).toBe('sh helper/install.sh');
  });

  it('profile: 400 on empty, 200 on a name', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/profile' })).json()).toBeNull();
    expect((await app.inject({ method: 'POST', url: '/api/profile', payload: { name: '   ' } })).statusCode).toBe(400);
    const r = await app.inject({ method: 'POST', url: '/api/profile', payload: { name: ' Alex ' } });
    expect(r.statusCode).toBe(200);
    expect(r.json().name).toBe('Alex');
  });

  it('settings: validates retention and theme', async () => {
    expect((await app.inject({ method: 'PATCH', url: '/api/settings', payload: { retentionDays: 60 } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: '/api/settings', payload: { theme: 'dark' } })).statusCode).toBe(400);
    const ok = await app.inject({ method: 'PATCH', url: '/api/settings', payload: { retentionDays: 7, theme: 'dim' } });
    expect(ok.json()).toMatchObject({ retentionDays: 7, theme: 'dim' });
  });

  it('lowering retention purges immediately', async () => {
    repo.insertEvents([{ id: 'old', ts: NOW - 3 * 86_400_000, sessionId: 'S', agentId: 'main', kind: 'tool_call' }, { id: 'new', ts: NOW - 1000, sessionId: 'S', agentId: 'main', kind: 'tool_call' }]);
    await app.inject({ method: 'PATCH', url: '/api/settings', payload: { retentionDays: 1 } });
    expect(repo.listEvents({ limit: 10 }).map(e => e.id)).toEqual(['new']);
  });

  it('events: filters by q and caps limit', async () => {
    repo.insertEvents([{ id: 'a', ts: NOW - 2, sessionId: 'S', agentId: 'main', kind: 'tool_call', tool: 'Edit', target: 'nginx.conf' }, { id: 'b', ts: NOW - 1, sessionId: 'S', agentId: 'main', kind: 'tool_call', tool: 'Bash', target: 'ls' }]);
    const r = await app.inject({ method: 'GET', url: '/api/events?q=nginx&limit=9999' });
    expect(r.json().map((e: { id: string }) => e.id)).toEqual(['a']);
  });

  it('live snapshot and sessions endpoints respond', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/live' })).json()).toMatchObject({ sessions: [], kpis: { needsYou: 0 } });
    repo.upsertSession({ id: 'S', name: 'n', cwd: '/c', branch: 'm', source: 'cli', startedAt: NOW - 10, lastEventAt: NOW });
    expect((await app.inject({ method: 'GET', url: '/api/sessions' })).json()).toHaveLength(1);
    expect((await app.inject({ method: 'GET', url: '/api/sessions/S' })).json()).toMatchObject({ summary: { id: 'S' }, agents: [] });
    expect((await app.inject({ method: 'GET', url: '/api/sessions/NOPE' })).statusCode).toBe(404);
  });

  it('GET /api/sessions/:id carries the model of the latest main request (the chat starts with it)', async () => {
    repo.upsertSession({ id: 'S', name: 'n', cwd: '/c', branch: 'm', source: 'sdk', startedAt: NOW - 10, lastEventAt: NOW - 5 });
    const u = { sessionId: 'S', agentId: 'main', input: 1, output: 1, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 0, costUsd: 0 };
    repo.insertUsage([{ ...u, key: 'a', ts: NOW - 9, model: 'claude-opus-5-5' }, { ...u, key: 'b', ts: NOW - 6, model: 'claude-haiku-5-5' }]);
    expect((await app.inject({ method: 'GET', url: '/api/sessions/S' })).json().summary.model).toBe('claude-haiku-5-5');
  });

  it('GET /api/sessions/:id of a conversation with a chat branch: agents, cost breakdown and model cover the branch too', async () => {
    repo.upsertSession({ id: 'ORIG', name: 'n', cwd: '/c', branch: 'm', source: 'cli', startedAt: NOW - 100, lastEventAt: NOW - 50 });
    repo.upsertSession({ id: 'COPY', name: 'n', cwd: '/c', branch: 'm', source: 'sdk', startedAt: NOW - 100, lastEventAt: NOW - 5 });
    repo.setForkOf('COPY', 'ORIG');
    const u = { agentId: 'main', input: 1, output: 1, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 0, costUsd: 0 };
    repo.insertUsage([{ ...u, sessionId: 'ORIG', key: 'a', ts: NOW - 60, model: 'claude-opus-5-5' }, { ...u, sessionId: 'COPY', key: 'b', ts: NOW - 6, model: 'claude-haiku-5-5', output: 10 }]);
    repo.upsertAgent('ORIG', { id: 'agent-o', parentId: 'main', type: 'Explore', description: '', task: '', startedAt: NOW - 70 });
    repo.upsertAgent('COPY', { id: 'agent-c', parentId: 'main', type: 'Plan', description: '', task: '', startedAt: NOW - 7 });
    for (const id of ['ORIG', 'COPY']) {
      const r = (await app.inject({ method: 'GET', url: `/api/sessions/${id}` })).json();
      expect(r.summary.id).toBe('ORIG');
      expect(r.summary.model).toBe('claude-haiku-5-5');
      expect(r.agents.map((a: { id: string; sessionId?: string }) => [a.id, a.sessionId]).sort()).toEqual([['agent-c', 'COPY'], ['agent-o', undefined]]);
      expect(r.costBreakdown.output.tokens).toBe(11);
    }
  });

  it('POST /api/limits/warnings/:key/shown acknowledges a warning (idempotent); cross-origin refused', async () => {
    repo.addWarning({ key: 'fiveHour:9999999999999:p80', window: 'fiveHour', kind: 'p80', usedPct: 82, resetsAt: 9999999999999 }, NOW);
    expect((await app.inject({ method: 'POST', url: '/api/limits/warnings/fiveHour:9999999999999:p80/shown', headers: { origin: 'https://evil.example' } })).statusCode).toBe(403);
    const ok = await app.inject({ method: 'POST', url: '/api/limits/warnings/fiveHour:9999999999999:p80/shown', headers: { origin: 'http://localhost:7420' } });
    expect(ok.statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/limits/warnings/fiveHour:9999999999999:p80/shown', headers: { origin: 'http://localhost:7420' } })).statusCode).toBe(200);
    expect(repo.pendingWarnings(NOW)).toEqual([]);
  });

  it('DELETE /api/sessions/:id hides it; cross-origin delete is refused', async () => {
    repo.upsertSession({ id: 'S', name: 'n', cwd: '/c', branch: 'm', source: 'cli', startedAt: NOW - 10, lastEventAt: NOW - 5 });
    expect((await app.inject({ method: 'DELETE', url: '/api/sessions/S', headers: { origin: 'https://evil.example' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/sessions' })).json()).toHaveLength(1);
    // browsers send content-type: application/json even without a body — must still work
    expect((await app.inject({ method: 'DELETE', url: '/api/sessions/S', headers: { origin: 'http://localhost:7420', 'content-type': 'application/json' } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/sessions' })).json()).toHaveLength(0);
    expect((await app.inject({ method: 'GET', url: '/api/sessions/S' })).statusCode).toBe(404);
  });

  it('archived sessions: listed, and restored on request (same-origin only)', async () => {
    repo.upsertSession({ id: 'S', name: 'n', cwd: '/c', branch: 'm', source: 'cli', startedAt: NOW - 10, lastEventAt: NOW - 5 });
    const o = { origin: 'http://localhost:7420' };
    await app.inject({ method: 'DELETE', url: '/api/sessions/S', headers: o });
    expect((await app.inject({ method: 'GET', url: '/api/sessions/archived' })).json()).toMatchObject([{ id: 'S', archivedAt: NOW }]);
    expect((await app.inject({ method: 'POST', url: '/api/sessions/S/restore', headers: { origin: 'https://evil.example' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/sessions/NOPE/restore', headers: o })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: '/api/sessions/S/restore', headers: o })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/sessions' })).json()).toHaveLength(1);
    expect((await app.inject({ method: 'GET', url: '/api/sessions/archived' })).json()).toEqual([]);
  });

  it('plan settings: plan, price, confirmed, limit warnings; bad values refused', async () => {
    const ok = await app.inject({ method: 'PATCH', url: '/api/settings', payload: { plan: 'team', planPriceUsd: 200, planConfirmed: true, notifyLimits: false } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ plan: 'team', planPriceUsd: 200, planConfirmed: true, notifyLimits: false });
    expect((await app.inject({ method: 'PATCH', url: '/api/settings', payload: { plan: 'gold' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: '/api/settings', payload: { planPriceUsd: -1 } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: '/api/settings', payload: { planPriceUsd: null } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/settings' })).json().planPriceUsd).toBeNull();
  });

  it('plan price: kept only for Team / Enterprise; any other plan (API key too) clears it', async () => {
    const patch = async (payload: object) => (await app.inject({ method: 'PATCH', url: '/api/settings', payload })).json();
    expect(await patch({ plan: 'enterprise', planPriceUsd: 60 })).toMatchObject({ plan: 'enterprise', planPriceUsd: 60 });
    expect(await patch({ plan: 'api' })).toMatchObject({ plan: 'api', planPriceUsd: null });
    expect(await patch({ plan: 'max', planPriceUsd: 999 })).toMatchObject({ plan: 'max', planPriceUsd: null });
    expect(await patch({ planPriceUsd: 50 })).toMatchObject({ plan: 'max', planPriceUsd: null });
    expect(await patch({ plan: 'team', planPriceUsd: 200 })).toMatchObject({ plan: 'team', planPriceUsd: 200 });
    expect((await app.inject({ method: 'PATCH', url: '/api/settings', payload: { planPriceUsd: '20' } })).statusCode).toBe(400);
    // back to the detected plan: no account here → an API key → no price
    expect(await patch({ plan: null })).toMatchObject({ plan: null, planPriceUsd: null });
  });

  it('plan price with plan null follows the detected plan (a Team seat keeps its price)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'av-acc-'));
    fs.writeFileSync(path.join(dir, '.claude.json'), JSON.stringify({ oauthAccount: { userRateLimitTier: 'default_claude_max_5x', seatTier: 'team_tier_1' } }));
    const a2 = await buildHttp(loadConfig({ HOME: dir }), { repo, live: new LiveState(600_000), hub: new Hub(), now: () => NOW });
    expect((await a2.inject({ method: 'PATCH', url: '/api/settings', payload: { plan: null, planPriceUsd: 125 } })).json()).toMatchObject({ plan: null, planPriceUsd: 125 });
    await a2.close();
  });

  it('account: models carry what the plan in use allows — never more', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'av-acc-'));
    fs.writeFileSync(path.join(dir, '.claude.json'), JSON.stringify({ oauthAccount: { userRateLimitTier: 'default_claude_pro' }, additionalModelOptionsCache: [{ value: 'claude-fable-5-2', label: 'Fable 5.2', description: 'most capable' }] }));
    const a2 = await buildHttp(loadConfig({ HOME: dir }), { repo, live: new LiveState(600_000), hub: new Hub(), now: () => NOW });
    const get = async () => Object.fromEntries((await a2.inject({ method: 'GET', url: '/api/account' })).json().models.map((m: { id: string; planAccess: string }) => [m.id, m.planAccess]));
    expect(await get()).toEqual({ 'claude-opus-5-5': 'included', 'claude-sonnet-5-5': 'included', 'claude-haiku-5-5': 'included', 'claude-fable-5-2': 'credits' });
    const acc = (await a2.inject({ method: 'GET', url: '/api/account' })).json();
    expect(acc).toMatchObject({ detectedPlan: 'pro', effectivePlan: 'pro' });
    repo.updateSettings({ plan: 'free' });
    expect(await get()).toEqual({ 'claude-opus-5-5': 'none', 'claude-sonnet-5-5': 'included', 'claude-haiku-5-5': 'included', 'claude-fable-5-2': 'none' });
    await a2.close();
  });

  it('custom local name: blocked until saved; only reserved local names; health probe proves it is this dashboard', async () => {
    const get = (host: string, extra: Record<string, string> = {}) => app.inject({ method: 'GET', url: '/api/health?probe=n123', headers: { host: `${host}:7420`, ...extra } });
    expect((await get('agents.view')).statusCode).toBe(403);
    // public-looking domains are refused (a DNS-rebinding attacker could point them at 127.0.0.1)
    for (const bad of ['evil.com', 'agents.view.example.org', 'a b', 'x'.repeat(300)])
      expect((await app.inject({ method: 'PATCH', url: '/api/settings', payload: { customHost: bad } })).statusCode).toBe(400);
    for (const ok of ['agents.localhost', 'av.test', 'agents.local', 'dash.home.arpa', 'agents.internal', 'agentsview', 'av.lan'])
      expect((await app.inject({ method: 'PATCH', url: '/api/settings', payload: { customHost: ok } })).statusCode).toBe(200);
    await app.inject({ method: 'PATCH', url: '/api/settings', payload: { customHost: 'Agents.View.test' } });
    expect(repo.getSettings().customHost).toBe('agents.view.test');
    const r = await get('agents.view.test', { origin: 'http://localhost:7420' });
    expect(r.statusCode).toBe(200);
    expect(r.headers['access-control-allow-origin']).toBe('http://localhost:7420');
    expect(r.json()).toMatchObject({ probe: 'n123', instance: expect.any(String) });
    expect((await get('localhost')).json().instance).toBe(r.json().instance);
    // a WebSocket/page opened on the new name is accepted too
    expect((await app.inject({ method: 'GET', url: '/api/live', headers: { host: 'agents.view.test:7420', origin: 'http://agents.view.test:7420' } })).statusCode).toBe(200);
    await app.inject({ method: 'PATCH', url: '/api/settings', payload: { customHost: null } });
    expect((await get('agents.view.test')).statusCode).toBe(403);
  });

  it('rejects cross-origin requests (WebSocket hijack / CSRF guard)', async () => {
    const ws = await app.inject({ method: 'GET', url: '/ws', headers: { origin: 'https://evil.example.com', connection: 'upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' } });
    expect(ws.statusCode).toBe(403);
    const patch = await app.inject({ method: 'PATCH', url: '/api/settings', payload: { retentionDays: 1 }, headers: { origin: 'http://evil.example.com' } });
    expect(patch.statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/live', headers: { origin: 'http://localhost:7420' } })).statusCode).toBe(200);
  });

  it('another program on localhost (another port) can neither write nor open the live socket', async () => {
    const h = { host: 'localhost:7420' };
    const ws = (origin: string) => app.inject({ method: 'GET', url: '/ws', headers: { ...h, origin, connection: 'upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' } });
    expect((await ws('http://localhost:8080')).statusCode).toBe(403);
    expect((await ws('http://127.0.0.1:3000')).statusCode).toBe(403);
    for (const method of ['PATCH', 'POST', 'DELETE'] as const) {
      const url = method === 'PATCH' ? '/api/settings' : method === 'POST' ? '/api/profile' : '/api/sessions/S';
      const payload = method === 'PATCH' ? { retentionDays: 1 } : method === 'POST' ? { name: 'x' } : undefined;
      expect((await app.inject({ method, url, payload, headers: { ...h, origin: 'http://localhost:8080' } })).statusCode).toBe(403);
    }
    expect(repo.getSettings().retentionDays).toBe(14);
    // the dashboard's own page (same host and port) still works, and so does a port-mapped one (Host and Origin agree)
    expect((await app.inject({ method: 'PATCH', url: '/api/settings', payload: { theme: 'dim' }, headers: { ...h, origin: 'http://localhost:7420' } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'PATCH', url: '/api/settings', payload: { theme: 'light' }, headers: { host: 'localhost:9000', origin: 'http://localhost:9000' } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'PATCH', url: '/api/settings', payload: { theme: 'light' }, headers: { host: '[::1]:7420', origin: 'http://[::1]:7420' } })).statusCode).toBe(200);
  });

  it('published on another port (start.sh --port 8000): a page on 7420 is another program, not the dashboard', async () => {
    const a2 = await buildHttp(loadConfig({ HOME: '/nowhere', AV_PUBLIC_PORT: '8000' }), { repo, live: new LiveState(600_000), hub: new Hub(), now: () => NOW });
    const h = { host: 'localhost:8000' };
    expect((await a2.inject({ method: 'POST', url: '/api/profile', payload: { name: 'x' }, headers: { ...h, origin: 'http://localhost:7420' } })).statusCode).toBe(403);
    await a2.close();
  });

  it('DNS rebinding and odd hosts are refused; local hosts pass', async () => {
    for (const host of ['evil.com', 'evil.com:7420', 'localhost.evil.com:7420', '127.0.0.1.nip.io:7420', 'agents.localhost:7420'])
      expect((await app.inject({ method: 'GET', url: '/api/settings', headers: { host } })).statusCode, host).toBe(403);
    for (const host of ['localhost:7420', '127.0.0.1:7420', '[::1]:7420', 'localhost'])
      expect((await app.inject({ method: 'GET', url: '/api/settings', headers: { host } })).statusCode, host).toBe(200);
    // Origin: a public site, a sandboxed frame ("null") and a malformed value are refused even on reads
    for (const origin of ['https://evil.com', 'null', 'not a url', 'http://localhost.evil.com:7420'])
      expect((await app.inject({ method: 'GET', url: '/api/live', headers: { host: 'localhost:7420', origin } })).statusCode, origin).toBe(403);
  });

  it('customHost: only local-only names; whitespace or an empty value means none', async () => {
    for (const bad of ['evil.com', 'localhost.evil.com', '10.0.0.5', 'a..test', '-x.test', 'x_y.test', 'agents.localhost.', 42, true, {}])
      expect((await app.inject({ method: 'PATCH', url: '/api/settings', payload: { customHost: bad } })).statusCode, String(bad)).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: '/api/settings', payload: { customHost: '  ' } })).json().customHost).toBeNull();
  });

  it('storage reports where data lives and how much', async () => {
    repo.insertEvents([{ id: 'a', ts: 1000, sessionId: 'S', agentId: 'main', kind: 'prompt' }]);
    const r = (await app.inject({ method: 'GET', url: '/api/storage' })).json();
    expect(r).toMatchObject({ events: 1, oldestEventAt: 1000, retentionDays: 14 });
    expect(typeof r.dbFile).toBe('string');
    expect(typeof r.claudeDir).toBe('string');
  });

  it('health reports whether the Claude dir is readable', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/health' })).json()).toMatchObject({ claudeDirOk: false });
  });

  it('rejects requests whose Host is not local (DNS-rebinding guard)', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/live', headers: { host: 'evil.example.com' } });
    expect(r.statusCode).toBe(403);
  });

  it('serves web files added after startup; missing assets are 404, not index.html', async () => {
    const web = fs.mkdtempSync(path.join(os.tmpdir(), 'av-web-'));
    fs.writeFileSync(path.join(web, 'index.html'), '<html>app</html>');
    const a2 = await buildHttp(loadConfig({ HOME: '/nowhere' }), { repo, live: new LiveState(600_000), hub: new Hub(), webDir: web });
    fs.mkdirSync(path.join(web, 'assets'));
    fs.writeFileSync(path.join(web, 'assets', 'index-NEW.js'), 'console.log(1)');
    const js = await a2.inject({ method: 'GET', url: '/assets/index-NEW.js' });
    expect(js.statusCode).toBe(200);
    expect(js.headers['content-type']).toContain('javascript');
    expect((await a2.inject({ method: 'GET', url: '/assets/missing.js' })).statusCode).toBe(404);
    expect((await a2.inject({ method: 'GET', url: '/history/abc' })).body).toContain('app');
    await a2.close();
  });

  describe('installable app files (PWA)', () => {
    let web: string, a2: FastifyInstance;
    beforeEach(async () => {
      web = fs.mkdtempSync(path.join(os.tmpdir(), 'av-pwa-'));
      fs.writeFileSync(path.join(web, 'index.html'), '<html>app</html>');
      fs.writeFileSync(path.join(web, 'manifest.webmanifest'), '{"name":"Agent Monitor"}');
      fs.writeFileSync(path.join(web, 'sw.js'), 'self.addEventListener("fetch",()=>{})');
      fs.writeFileSync(path.join(web, 'version.json'), '{"build":"b1"}');
      fs.mkdirSync(path.join(web, 'assets'));
      fs.writeFileSync(path.join(web, 'assets', 'index-BVhLLmNd.js'), 'console.log(1)');
      a2 = await buildHttp(loadConfig({ HOME: '/nowhere' }), { repo, live: new LiveState(600_000), hub: new Hub(), webDir: web });
    });
    afterEach(async () => { await a2.close(); });

    it('serves the manifest as application/manifest+json, revalidated every time', async () => {
      const r = await a2.inject({ method: 'GET', url: '/manifest.webmanifest' });
      expect(r.statusCode).toBe(200);
      expect(r.headers['content-type']).toContain('application/manifest+json');
      expect(r.headers['cache-control']).toBe('no-cache');
    });
    it('serves sw.js as JavaScript with no-cache, so a rebuilt image is picked up at once', async () => {
      const r = await a2.inject({ method: 'GET', url: '/sw.js' });
      expect(r.statusCode).toBe(200);
      expect(r.headers['content-type']).toContain('javascript');
      expect(r.headers['cache-control']).toBe('no-cache');
    });
    it('index.html (direct and SPA fallback) and version.json are no-cache; hashed assets are immutable', async () => {
      expect((await a2.inject({ method: 'GET', url: '/' })).headers['cache-control']).toBe('no-cache');
      const spa = await a2.inject({ method: 'GET', url: '/history/abc' });
      expect(spa.body).toContain('app');
      expect(spa.headers['cache-control']).toBe('no-cache');
      expect((await a2.inject({ method: 'GET', url: '/version.json' })).headers['cache-control']).toBe('no-cache');
      expect((await a2.inject({ method: 'GET', url: '/assets/index-BVhLLmNd.js' })).headers['cache-control']).toContain('immutable');
    });
    it('the Host guard still applies to the manifest and the service worker', async () => {
      for (const url of ['/manifest.webmanifest', '/sw.js']) {
        expect((await a2.inject({ method: 'GET', url, headers: { host: 'evil.example.com' } })).statusCode).toBe(403);
      }
    });
  });

  it('events: a (before, beforeId) cursor and a kinds list', async () => {
    repo.upsertSession({ id: 'S', name: 'n', cwd: '/c', branch: '', source: 'cli', startedAt: 1, lastEventAt: 5 });
    repo.insertEvents([{ id: 'a', ts: 5, sessionId: 'S', agentId: 'main', kind: 'prompt', target: 'x' }, { id: 'b', ts: 5, sessionId: 'S', agentId: 'main', kind: 'tool_call', tool: 'Bash' }, { id: 'c', ts: 5, sessionId: 'S', agentId: 'main', kind: 'narration', snippet: 'y' }]);
    const ids = async (u: string) => (await app.inject({ method: 'GET', url: u })).json().map((e: { id: string }) => e.id);
    expect(await ids('/api/events?sessionId=S&before=5&beforeId=c')).toEqual(['b', 'a']);
    expect(await ids('/api/events?sessionId=S&kinds=prompt,narration,bogus')).toEqual(['c', 'a']);
  });
});
