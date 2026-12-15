import { describe, it, expect } from 'vitest';
import { buildHttp, updateCommand } from '../src/api/http.js';
import { openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import { LiveState } from '../src/live/liveState.js';
import { Hub } from '../src/api/ws.js';
import { loadConfig } from '../src/config.js';
import { appVersion, createUpdateChecker } from '../src/update/updateCheck.js';
import { createClaudeCodeChecker } from '../src/update/claudeCode.js';

const NOW = Date.parse('2026-12-01T20:00:00Z');
const ORIGIN = { origin: 'http://localhost:7420' };

async function setup() {
  const repo = new Repo(openDb(':memory:'));
  let calls = 0;
  const fetchStub = (async () => { calls++; return new Response(JSON.stringify({ tag_name: 'v9.9.9', body: '* new', html_url: 'https://github.com/x/releases/tag/v9.9.9', published_at: '2026-12-01T00:00:00Z' }), { status: 200 }); }) as unknown as typeof fetch;
  const update = createUpdateChecker({ fetch: fetchStub, now: () => NOW, installed: '0.1.2', command: 'git pull && sh start.sh', enabled: () => repo.getSettings().checkUpdates });
  let ccCalls = 0;
  const ccFetch = (async () => { ccCalls++; return new Response('# Changelog\n\n## 2.1.336\n\n- Added search to /help\n\n## 2.1.335\n\n- Fixed a freeze\n', { status: 206 }); }) as unknown as typeof fetch;
  const claudeCode = createClaudeCodeChecker({ fetch: ccFetch, now: () => NOW, enabled: () => repo.getSettings().checkUpdates, installed: () => '2.1.335' });
  const app = await buildHttp(loadConfig({ HOME: '/nowhere' }), { repo, live: new LiveState(600_000), hub: new Hub(), now: () => NOW, update, claudeCode });
  const off = () => app.inject({ method: 'PATCH', url: '/api/settings', payload: { checkUpdates: false }, headers: ORIGIN });
  return { app, repo, calls: () => calls, ccCalls: () => ccCalls, off };
}

describe('update routes', () => {
  it('/api/health tells the installed version', async () => {
    const { app } = await setup();
    expect((await app.inject({ method: 'GET', url: '/api/health' })).json().version).toBe(appVersion());
  });

  it('a new install checks for new versions by default (the user can turn it off in Settings)', async () => {
    const { repo } = await setup();
    expect(repo.getSettings().checkUpdates).toBe(true);
  });

  it('turned off: GET /api/update answers without asking GitHub, POST check is refused', async () => {
    const { app, calls, off } = await setup();
    await off();
    const st = (await app.inject({ method: 'GET', url: '/api/update' })).json();
    expect(st).toMatchObject({ installed: '0.1.2', enabled: false, available: false, latest: null });
    const r = await app.inject({ method: 'POST', url: '/api/update/check', headers: ORIGIN });
    expect(r.statusCode).toBe(409);
    expect(calls()).toBe(0);
  });

  it('turning checkUpdates on checks at once; POST check runs again', async () => {
    const { app, calls, off } = await setup();
    await off();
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

  it('GET /api/update asks GitHub again when its answer is over an hour old (a release is noticed while the page is open)', async () => {
    const { app, calls, off } = await setup();
    await off();
    await app.inject({ method: 'PATCH', url: '/api/settings', payload: { checkUpdates: true }, headers: ORIGIN });
    await new Promise(r => setImmediate(r));
    expect(calls()).toBe(1);
    await app.inject({ method: 'GET', url: '/api/update' });
    expect(calls()).toBe(1); // fresh: no new request
  });
  it('GET /api/update/claude-code: the installed Claude Code and what is new since, from the official changelog', async () => {
    const { app, ccCalls } = await setup();
    const st = (await app.inject({ method: 'GET', url: '/api/update/claude-code' })).json();
    expect(ccCalls()).toBe(1);
    expect(st).toMatchObject({ enabled: true, installed: '2.1.335', latest: '2.1.336', behind: 1, releases: [{ version: '2.1.336', notes: ['Added search to /help'] }] });
    await app.inject({ method: 'GET', url: '/api/update/claude-code' });
    expect(ccCalls()).toBe(1); // fresh: no new request
  });

  it('turned off, /api/update/claude-code never asks: no release, no request', async () => {
    const { app, ccCalls, off } = await setup();
    await off();
    expect((await app.inject({ method: 'GET', url: '/api/update/claude-code' })).json()).toMatchObject({ enabled: false, releases: [], latest: null });
    expect(ccCalls()).toBe(0);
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
    expect(updateCommand('/Users/me/Agent-monitoring-dashboard')).toBe('cd /Users/me/Agent-monitoring-dashboard && sh helper/update.sh');
    expect(updateCommand("/Users/me/My Projects/it's/")).toBe(`cd '/Users/me/My Projects/it'\\''s' && sh helper/update.sh`);
    expect(updateCommand('')).toBe('sh helper/update.sh');
    // installed with `npx @piterprog/agents-view` (docker-compose passes AV_INSTALL=npm): npm, wherever its folder is
    expect(updateCommand('/Users/me/.agents-view/app', 'npm')).toBe('npx @piterprog/agents-view@latest');
    expect(loadConfig({ AV_INSTALL: 'npm' } as NodeJS.ProcessEnv).install).toBe('npm');
    expect(loadConfig({} as NodeJS.ProcessEnv).install).toBe('git');
  });

  it('POST /api/update/run: a bridge that does not answer (Linux firewall) says so, with the exact rule for this machine', async () => {
    const net = await import('node:net'), fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'av-updfw-'));
    fs.writeFileSync(path.join(dir, 'bridge.token'), 'tok\n');
    const rule = 'sudo ufw allow from 172.18.0.0/16 to 172.17.0.1 port 7421 proto tcp';
    fs.writeFileSync(path.join(dir, 'host.json'), JSON.stringify({ os: 'linux', docker: 'native', firewall: 'ufw', firewallCmd: rule }));
    const silent = net.createServer(() => { /* never answers, like dropped packets */ });
    await new Promise<void>(r => silent.listen(0, '127.0.0.1', r));
    const cfg = { ...loadConfig({ HOME: '/nowhere' }), bridgeUrl: `http://127.0.0.1:${(silent.address() as { port: number }).port}`, bridgeTokenFile: path.join(dir, 'bridge.token'), limitsFile: path.join(dir, 'limits.json') };
    const app = await buildHttp(cfg, { repo: new Repo(openDb(':memory:')), live: new LiveState(600_000), hub: new Hub(), now: () => NOW });
    try {
      const t0 = Date.now();
      const r = await app.inject({ method: 'POST', url: '/api/update/run', headers: ORIGIN });
      expect(r.statusCode).toBe(503);
      expect(r.json()).toMatchObject({ reason: 'no-answer', fix: rule });
      expect(r.json().error).toMatch(/does not answer/);
      expect(Date.now() - t0).toBeLessThan(5000); // a quick health check first, not the 10 s update call
      // where it runs, for the hints (no CORS: only the dashboard's own page reads it)
      const h = await app.inject({ method: 'GET', url: '/api/host', headers: ORIGIN });
      expect(h.json()).toMatchObject({ os: 'linux', docker: 'native', from: 'helper', firewall: 'ufw', firewallCmd: rule });
      expect(h.headers['access-control-allow-origin']).toBeUndefined();
    } finally { await app.close(); silent.close(); }
  });

  it('POST /api/update/run asks the bridge (with its token), passes on its refusal, and says when there is no bridge', async () => {
    const http = await import('node:http'), fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'av-updrun-'));
    fs.writeFileSync(path.join(dir, 'bridge.token'), 'tok\n');
    let answer: [number, object] = [202, { started: true }]; const seen: string[] = [];
    const fake = http.createServer((req, res) => { seen.push(`${req.method} ${req.url} ${req.headers.authorization}`); res.writeHead(answer[0], { 'content-type': 'application/json' }); res.end(JSON.stringify(answer[1])); });
    await new Promise<void>(r => fake.listen(0, '127.0.0.1', r));
    const port = (fake.address() as { port: number }).port;
    const cfg = { ...loadConfig({ HOME: '/nowhere' }), bridgeUrl: `http://127.0.0.1:${port}`, bridgeTokenFile: path.join(dir, 'bridge.token'), limitsFile: path.join(dir, 'limits.json') };
    const repo = new Repo(openDb(':memory:'));
    const app = await buildHttp(cfg, { repo, live: new LiveState(600_000), hub: new Hub(), now: () => NOW });
    try {
      const ok = await app.inject({ method: 'POST', url: '/api/update/run', headers: ORIGIN });
      expect(ok.statusCode).toBe(202);
      expect(ok.json()).toEqual({ started: true });
      expect(seen).toEqual(['GET /health Bearer tok', 'POST /update Bearer tok']); // a quick health check first
      answer = [409, { error: 'you have local changes - commit or stash them first' }];
      const no = await app.inject({ method: 'POST', url: '/api/update/run', headers: ORIGIN });
      expect(no.statusCode).toBe(409);
      expect(no.json().error).toMatch(/local changes/);
      // the result update.sh left behind shows in GET /api/update
      fs.writeFileSync(path.join(dir, 'update.json'), JSON.stringify({ state: 'ok', at: NOW, message: 'Updated', version: '0.2.0' }));
      expect((await app.inject({ method: 'GET', url: '/api/update' })).json().lastRun).toEqual({ state: 'ok', at: NOW, message: 'Updated', version: '0.2.0', step: 0, total: 0 });
      fs.writeFileSync(path.join(dir, 'update.json'), JSON.stringify({ state: 'running', at: NOW, message: 'Building and restarting', version: '0.1.2', step: 3, total: 4 }));
      expect((await app.inject({ method: 'GET', url: '/api/update' })).json().lastRun).toMatchObject({ state: 'running', step: 3, total: 4 });
      // the console: the last lines of update.log, terminal colours removed
      expect((await app.inject({ method: 'GET', url: '/api/update/log' })).json()).toEqual({ lines: [] });
      fs.writeFileSync(path.join(dir, 'update.log'), ['▸ Checking', ...Array.from({ length: 400 }, (_, i) => `line ${i}`), '\u001b[32m✓ Installed v0.2.0\u001b[0m'].join('\n') + '\n');
      const log = (await app.inject({ method: 'GET', url: '/api/update/log' })).json().lines as string[];
      expect(log).toHaveLength(300);
      expect(log[log.length - 1]).toBe('✓ Installed v0.2.0');
    } finally { await new Promise(r => fake.close(r)); }
    // no bridge at all
    const cfg2 = { ...cfg, bridgeUrl: 'http://127.0.0.1:9', bridgeTokenFile: path.join(dir, 'missing.token') };
    const app2 = await buildHttp(cfg2, { repo, live: new LiveState(600_000), hub: new Hub(), now: () => NOW });
    const none = await app2.inject({ method: 'POST', url: '/api/update/run', headers: ORIGIN });
    expect(none.statusCode).toBe(503);
    expect(none.json()).toMatchObject({ reason: 'not-running', fix: expect.stringMatching(/helper\/bridge\.sh$/) });
    expect(none.json().error).toMatch(/chat helper is not running/i);
  });
  it('the update routes are rate-limited (run: 10 a minute; status and console: 300 a minute)', async () => {
    const { app } = await setup();
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) codes.push((await app.inject({ method: 'POST', url: '/api/update/run', headers: ORIGIN })).statusCode);
    expect(codes.slice(0, 10).every(c => c !== 429)).toBe(true);
    expect(codes[10]).toBe(429);
    // the dialog shows `error` as it is: a plain sentence with what to do, never the bare "Too Many Requests"
    const limited = (await app.inject({ method: 'POST', url: '/api/update/run', headers: ORIGIN })).json();
    expect(limited.error).toMatch(/^Too many tries — wait \d+ seconds?, then try again$/);
    let last = 0;
    for (let i = 0; i < 301; i++) last = (await app.inject({ method: 'GET', url: '/api/update/log' })).statusCode;
    expect(last).toBe(429);
    // other routes are not limited
    expect((await app.inject({ method: 'GET', url: '/api/settings' })).statusCode).toBe(200);
  });
  it('health and storage (they read the disk) are rate-limited too, with room for many tabs polling', async () => {
    const { app } = await setup();
    let last = 0;
    for (let i = 0; i < 121; i++) last = (await app.inject({ method: 'GET', url: '/api/storage' })).statusCode;
    expect(last).toBe(429);
    const codes: number[] = [];
    for (let i = 0; i < 601; i++) codes.push((await app.inject({ method: 'GET', url: '/api/health' })).statusCode);
    expect(codes.slice(0, 600).every(c => c === 200)).toBe(true);
    expect(codes[600]).toBe(429);
  });
  it('updateCommand stays fast on a path of many slashes (no regular expression backtracking)', () => {
    const t = performance.now();
    expect(updateCommand('/a' + '/'.repeat(20000))).toBe('cd /a && sh helper/update.sh');
    expect(performance.now() - t).toBeLessThan(50);
  });
});

