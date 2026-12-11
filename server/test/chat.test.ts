import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
// @ts-expect-error plain ESM helper without types
import { createBridge, encodeCwd } from '../../helper/bridge.mjs';
import { buildHttp } from '../src/api/http.js';
import { openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import { LiveState } from '../src/live/liveState.js';
import { Hub } from '../src/api/ws.js';
import { loadConfig } from '../src/config.js';
import { helperOutdated } from '../src/api/chat.js';

const SID = '11111111-2222-3333-4444-555555555555';
const NOW = Date.now();
let dir: string, cwd: string, bridge: any, app: FastifyInstance, live: LiveState, repo: Repo;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'av-chat-'));
  const claudeDir = path.join(dir, 'claude'); cwd = path.join(dir, 'proj'); fs.mkdirSync(cwd);
  fs.mkdirSync(path.join(claudeDir, 'projects', encodeCwd(cwd)), { recursive: true });
  fs.writeFileSync(path.join(claudeDir, 'projects', encodeCwd(cwd), `${SID}.jsonl`), '');
  const bin = path.join(dir, 'fake-claude');
  fs.writeFileSync(bin, `#!/usr/bin/env node
import readline from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
if (process.argv[2] === 'stop') process.exit(0);
if (process.argv[2] === 'plugin') { fs.appendFileSync(path.join(process.env.FAKE_REG, '..', '.pluginargs'), JSON.stringify(process.argv.slice(2)) + '\\n'); process.stdout.write(process.argv.includes('marketplace') ? '[{"name":"m","repo":"o/r"},{"name":"priv","url":"https://me:ghp_SECRETTOKENabcdefghijklmnopqrstuvwxyz0123@git.example/r.git?token=QWERTY123456"}]' : process.argv.includes('list') ? JSON.stringify({ installed: [{ id: 'a@m', version: '1', scope: 'user', enabled: true }], available: [] }) : '{"ok":true}'); process.exit(0); }
if (process.argv[2] === 'mcp' && process.argv.includes('boom')) process.exit(3); // fails without a word
if (process.argv[2] === 'mcp') { fs.writeFileSync(path.join(process.env.FAKE_REG, '..', '.mcpargs'), JSON.stringify(process.argv.slice(2))); process.exit(0); }
if (process.argv.includes('--bg')) { // Claude Code's background session: registered at once, prints its short id, no stdin
  const a = process.argv.slice(2), r = a.indexOf('--resume');
  const id = a.includes('--fork-session') ? '77777777-2222-3333-4444-555555555555' : r >= 0 ? (fs.existsSync('.copy') ? '44444444-2222-3333-4444-555555555555' : a[r + 1]) : '66666666-2222-3333-4444-555555555555';
  fs.mkdirSync(process.env.FAKE_REG, { recursive: true });
  fs.writeFileSync(path.join(process.env.FAKE_REG, '424242.json'), JSON.stringify({ pid: 424242, sessionId: id, cwd: process.cwd(), kind: 'bg', status: 'busy' }));
  fs.writeFileSync('.bgargs', JSON.stringify(a));
  process.stdout.write('Started in the background. claude attach ' + id.slice(0, 8) + '\\n');
  process.exit(0);
}
readline.createInterface({ input: process.stdin }).once('line', l => {
  const m = JSON.parse(l);
  if (process.argv.includes('--session-id')) fs.writeFileSync('.args', process.argv.slice(2).join(' '));
  const fork = process.argv.includes('--fork-session');
  process.stdout.write(JSON.stringify({ type: 'system', subtype: 'init', slash_commands: ['compact', 'review', 'superpowers:brainstorming', 'bad name <x>', 'doctor', '__remote-workflow'], terminal_slash_commands: ['doctor'], session_id: fork ? '33333333-2222-3333-4444-555555555555' : process.argv[Math.max(process.argv.indexOf('--resume'), process.argv.indexOf('--session-id')) + 1] }) + '\\n');
  process.stdout.write(JSON.stringify({ type: 'result', result: 'echo: ' + m.message.content, args: process.argv.slice(2).join(' ') }) + '\\n');
});
`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, '.claude.json'), JSON.stringify({ projects: { [fs.realpathSync(cwd)]: { hasTrustDialogAccepted: true } } })); // Claude Code's trust dialog was accepted in proj
  process.env.FAKE_REG = path.join(claudeDir, 'sessions');
  bridge = createBridge({ token: 'TT', claudeDir, bin, home: dir, stateDir: path.join(dir, 'state') });
  await new Promise<void>(r => bridge.listen(0, '127.0.0.1', r));
  fs.mkdirSync(path.join(dir, 'av')); fs.writeFileSync(path.join(dir, 'av', 'bridge.token'), 'TT\n');
  const cfg = loadConfig({ HOME: dir, AV_LIMITS_FILE: path.join(dir, 'av', 'limits.json'), AV_BRIDGE_URL: `http://127.0.0.1:${(bridge.address() as AddressInfo).port}` });
  live = new LiveState(600_000);
  live.setShowBackground(true); // these sessions run in a real temp folder (os.tmpdir), which counts as a background run
  live.applySession({ id: SID, name: 'n', cwd, branch: 'm', source: 'cli', startedAt: NOW - 1e5, lastEventAt: NOW - 1e4 });
  live.applyRegistry([{ pid: 1, sessionId: SID, cwd, status: 'idle', startedAt: NOW - 1e5, updatedAt: NOW - 1e4 }]);
  repo = new Repo(openDb(':memory:'));
  repo.updateSettings({ showBackground: true });
  app = await buildHttp(cfg, { repo, live, hub: new Hub(), now: () => NOW });
});
afterEach(async () => { await app.close(); bridge.close(); });

const claudeDirOf = () => path.join(dir, 'claude');
const chat = (b: object) => app.inject({ method: 'POST', url: '/api/chat', payload: b, headers: { origin: 'http://localhost:7420' } });

describe('chat API', () => {
  it('status reports the bridge is up', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/chat/status' })).json()).toEqual({ available: true });
  });
  it('a chat helper from another version (or one too old to say) is flagged: restart it', () => {
    expect(helperOutdated('0.9.0', { version: '0.9.0' })).toBe(false);
    expect(helperOutdated('0.9.0', { version: '0.8.1' })).toBe(true);
    expect(helperOutdated('0.9.0', {})).toBe(true);
  });
  it('health gives the full chat helper commands (start and stop) next to the install command', async () => {
    const h = (await app.inject({ method: 'GET', url: '/api/health' })).json();
    expect(h.bridgeCmd).toMatch(/^sh .*helper\/bridge\.sh$/);
  });

  it('the slash commands Claude Code reports at the start of a chat are kept for the message box (names only; odd, internal and terminal-only ones dropped)', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/chat/commands' })).json()).toEqual({ names: [] });
    await chat({ sessionId: SID, message: 'hi', model: 'claude-haiku-5-5', mode: 'ask' });
    expect((await app.inject({ method: 'GET', url: '/api/chat/commands' })).json()).toEqual({ names: ['compact', 'review', 'superpowers:brainstorming'] });
  });
  it('sends to the session in its own folder and streams the reply', async () => {
    const r = await chat({ sessionId: SID, message: 'hi', model: 'claude-haiku-5-5', mode: 'ask' });
    expect(r.statusCode).toBe(200);
    const line = JSON.parse(r.body.trim().split('\n').pop()!);
    expect(line.result).toBe('echo: hi');
    expect(line.args).toContain('--permission-mode manual');
    // this session is in the registry (open in a terminal) → the message goes to a copy
    expect(line.args).toContain('--fork-session');
  });

  it('effort goes through to claude as --effort; a level Claude Code does not know is refused here', async () => {
    const r = await chat({ sessionId: SID, message: 'hi', mode: 'ask', effort: 'xhigh' });
    expect(JSON.parse(r.body.trim().split('\n').pop()!).args).toContain('--effort xhigh');
    expect((await chat({ sessionId: SID, message: 'hi', mode: 'ask', effort: 'turbo' })).statusCode).toBe(400);
  });

  it('pictures go through to the helper; a bad one is refused here', async () => {
    const r = await chat({ sessionId: SID, message: 'look', mode: 'ask', images: [{ mediaType: 'image/png', data: 'A'.repeat(2_000_000) }] });
    expect(r.statusCode).toBe(200);
    expect((await chat({ sessionId: SID, message: 'look', mode: 'ask', images: [{ mediaType: 'text/html', data: 'AAAA' }] })).statusCode).toBe(400);
  });

  it('a copy made by the chat is a branch of its original: one card, never a card of its own', async () => {
    const COPY = '33333333-2222-3333-4444-555555555555';
    await chat({ sessionId: SID, message: 'hi', mode: 'ask' });
    await new Promise(r => setTimeout(r, 50));
    const snap = live.snapshot(Date.now());
    expect(snap.sessions.map(x => x.id)).toEqual([SID]);
    expect(snap.sessions[0].branches?.map(b => b.id)).toEqual([COPY]);
    expect(snap.sessions[0].forkOf).toBeUndefined();
    expect(repo.forks()).toEqual([{ id: COPY, forkOf: SID, own: false }]);
  });

  it('the next message continues the chat branch in place (no new copy) once it is the newest part; runs are keyed by the card', async () => {
    const COPY = '33333333-2222-3333-4444-555555555555';
    fs.writeFileSync(path.join(dir, 'claude', 'projects', encodeCwd(cwd), `${COPY}.jsonl`), '');
    live.setForkOf(COPY, SID);
    live.applySession({ id: COPY, name: 'n', cwd, branch: 'm', source: 'sdk', startedAt: NOW - 1e5, lastEventAt: NOW - 100 }); // the branch's transcript was read
    const r = await chat({ sessionId: SID, message: 'again', mode: 'ask' });
    const args = JSON.parse(r.body.trim().split('\n').pop()!).args as string;
    expect(args).toContain(`--resume ${COPY}`);
    expect(args).not.toContain('--fork-session');
    // the branch id resolves to the same conversation (once the first run is over)
    for (let i = 0; i < (process.env.CI ? 250 : 50) && live.snapshot(Date.now()).sessions.find(x => x.id === SID)!.status === 'running'; i++) await new Promise(res => setTimeout(res, 20));
    const r2 = await chat({ sessionId: COPY, message: 'and again', mode: 'ask' });
    expect(JSON.parse(r2.body.trim().split('\n').pop()!).args).toContain(`--resume ${COPY}`);
  });

  it('refuses while the chat branch is working (the card is busy)', async () => {
    const COPY = '33333333-2222-3333-4444-555555555555';
    live.setForkOf(COPY, SID);
    live.setChat(COPY, true, NOW);
    expect((await chat({ sessionId: SID, message: 'hi', mode: 'ask' })).statusCode).toBe(409);
  });

  it('the copy is recognised even when its first line arrives in two pieces', async () => {
    const bin2 = path.join(dir, 'slow-claude');
    fs.writeFileSync(bin2, `#!/usr/bin/env node
const line = JSON.stringify({ type: 'system', subtype: 'init', session_id: '44444444-2222-3333-4444-555555555555' });
const cut = line.indexOf('"init"') + 6;
process.stdout.write(line.slice(0, cut));
setTimeout(() => { process.stdout.write(line.slice(cut) + '\\n' + JSON.stringify({ type: 'result', result: 'ok' }) + '\\n'); process.exit(0); }, 80);
process.stdin.resume();
`, { mode: 0o755 });
    const b2 = createBridge({ token: 'TT', claudeDir: path.join(dir, 'claude'), bin: bin2 });
    await new Promise<void>(r => b2.listen(0, '127.0.0.1', r));
    const cfg = loadConfig({ HOME: dir, AV_LIMITS_FILE: path.join(dir, 'av', 'limits.json'), AV_BRIDGE_URL: `http://127.0.0.1:${(b2.address() as AddressInfo).port}` });
    const app2 = await buildHttp(cfg, { repo: new Repo(openDb(':memory:')), live, hub: new Hub(), now: () => NOW });
    try {
      await app2.inject({ method: 'POST', url: '/api/chat', payload: { sessionId: SID, message: 'hi', mode: 'ask' }, headers: { origin: 'http://localhost:7420' } });
      expect(live.snapshot(Date.now()).sessions.find(x => x.id === SID)?.branches?.map(b => b.id)).toEqual(['44444444-2222-3333-4444-555555555555']);
    } finally { await app2.close(); b2.close(); }
  });

  it('a closed session (not open anywhere) is continued directly, no copy', async () => {
    live.applyRegistry([]);
    const r = await chat({ sessionId: SID, message: 'hi', mode: 'ask' });
    expect(JSON.parse(r.body.trim().split('\n').pop()!).args).not.toContain('--fork-session');
    // the slash commands are read on a direct continuation too (no copy to look for)
    expect((await app.inject({ method: 'GET', url: '/api/chat/commands' })).json().names).toContain('compact');
  });

  it('an old closed session that is only in History can be chatted too (continued directly)', async () => {
    const OLD = '22222222-2222-3333-4444-555555555555';
    const claudeDir = path.join(dir, 'claude');
    fs.writeFileSync(path.join(claudeDir, 'projects', encodeCwd(cwd), `${OLD}.jsonl`), '');
    repo.upsertSession({ id: OLD, name: 'old one', cwd, branch: '', source: 'cli', startedAt: NOW - 9e8, lastEventAt: NOW - 9e8 });
    const r = await chat({ sessionId: OLD, message: 'hi again', mode: 'ask' });
    expect(r.statusCode).toBe(200);
    const line = JSON.parse(r.body.trim().split('\n').pop()!);
    expect(line.result).toBe('echo: hi again');
    expect(line.args).not.toContain('--fork-session');
  });

  it('refuses while the session is working or waiting for approval, and for unknown sessions', async () => {
    live.applyRegistry([{ pid: 1, sessionId: SID, cwd, status: 'running', startedAt: NOW - 1e5, updatedAt: NOW - 1000 }]);
    expect((await chat({ sessionId: SID, message: 'hi', mode: 'ask' })).statusCode).toBe(409);
    expect((await chat({ sessionId: '99999999-2222-3333-4444-555555555555', message: 'hi', mode: 'ask' })).statusCode).toBe(404);
  });

  it('answers a permission question through the bridge', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/chat/answer', payload: { sessionId: SID, requestId: 'none', allow: true }, headers: { origin: 'http://localhost:7420' } });
    expect(r.statusCode).toBe(404); // nothing pending — but the route reaches the bridge
    expect((await app.inject({ method: 'POST', url: '/api/chat/answer', payload: { sessionId: SID, requestId: 'x', allow: true }, headers: { origin: 'https://evil.example' } })).statusCode).toBe(403);
  });

  it('a chat question (can_use_tool) makes the card Approval needed until it is answered, then Working again', async () => {
    const bin3 = path.join(dir, 'asking-claude');
    fs.writeFileSync(bin3, `#!/usr/bin/env node
import readline from 'node:readline';
const out = o => process.stdout.write(JSON.stringify(o) + '\\n');
let step = 0;
readline.createInterface({ input: process.stdin }).on('line', l => {
  const m = JSON.parse(l);
  if (step === 0) { step = 1; out({ type: 'system', subtype: 'init', session_id: process.argv[process.argv.indexOf('--resume') + 1] }); out({ type: 'control_request', request_id: 'R1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls' } } }); }
  else if (step === 1) { step = 2; setTimeout(() => out({ type: 'result', result: 'done ' + m.response.response.behavior }), 150); }
});
`, { mode: 0o755 });
    const b3 = createBridge({ token: 'TT', claudeDir: path.join(dir, 'claude'), bin: bin3 });
    await new Promise<void>(r => b3.listen(0, '127.0.0.1', r));
    live.applyRegistry([]); // closed: continued in place
    const cfg = loadConfig({ HOME: dir, AV_LIMITS_FILE: path.join(dir, 'av', 'limits.json'), AV_BRIDGE_URL: `http://127.0.0.1:${(b3.address() as AddressInfo).port}` });
    const app3 = await buildHttp(cfg, { repo: new Repo(openDb(':memory:')), live, hub: new Hub(), now: () => Date.now() });
    const card = () => live.snapshot(Date.now()).sessions.find(x => x.id === SID)!;
    const until = async (f: () => boolean) => { for (let i = 0; i < (process.env.CI ? 500 : 100) && !f(); i++) await new Promise(r => setTimeout(r, 20)); };
    try {
      const run = app3.inject({ method: 'POST', url: '/api/chat', payload: { sessionId: SID, message: 'hi', mode: 'ask' }, headers: { origin: 'http://localhost:7420' } });
      await until(() => card().status === 'waiting');
      expect(card()).toMatchObject({ status: 'waiting', waitingFor: 'permission prompt' });
      expect(live.snapshot(Date.now()).kpis.needsYou).toBe(1);
      const a = await app3.inject({ method: 'POST', url: '/api/chat/answer', payload: { sessionId: SID, requestId: 'R1', allow: true }, headers: { origin: 'http://localhost:7420' } });
      expect(a.statusCode).toBe(200);
      expect(card().status).toBe('running');
      expect(JSON.parse((await run).body.trim().split('\n').pop()!).result).toBe('done allow');
    } finally { await app3.close(); b3.close(); }
  });

  it('the server keeps following a run after the browser leaves: a question asked later still makes the card Approval needed', async () => {
    const bin4 = path.join(dir, 'late-asking-claude');
    fs.writeFileSync(bin4, `#!/usr/bin/env node
import readline from 'node:readline';
const out = o => process.stdout.write(JSON.stringify(o) + '\\n');
readline.createInterface({ input: process.stdin }).once('line', () => {
  out({ type: 'system', subtype: 'init', session_id: process.argv[process.argv.indexOf('--resume') + 1] });
  setTimeout(() => out({ type: 'control_request', request_id: 'R9', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls' } } }), 400);
});
`, { mode: 0o755 });
    const b4 = createBridge({ token: 'TT', claudeDir: path.join(dir, 'claude'), bin: bin4 });
    await new Promise<void>(r => b4.listen(0, '127.0.0.1', r));
    live.applyRegistry([]);
    const cfg = loadConfig({ HOME: dir, AV_LIMITS_FILE: path.join(dir, 'av', 'limits.json'), AV_BRIDGE_URL: `http://127.0.0.1:${(b4.address() as AddressInfo).port}` });
    const app4 = await buildHttp(cfg, { repo: new Repo(openDb(':memory:')), live, hub: new Hub(), now: () => Date.now() });
    await app4.listen({ port: 0, host: '127.0.0.1' });
    const card = () => live.snapshot(Date.now()).sessions.find(x => x.id === SID)!;
    try {
      const ac = new AbortController();
      const r = await fetch(`http://127.0.0.1:${(app4.server.address() as AddressInfo).port}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:7420' }, body: JSON.stringify({ sessionId: SID, message: 'hi', mode: 'ask' }), signal: ac.signal });
      expect(r.status).toBe(200);
      ac.abort(); // the tab is closed before Claude asks
      for (let i = 0; i < 100 && card().status !== 'waiting'; i++) await new Promise(res => setTimeout(res, 20));
      expect(card()).toMatchObject({ status: 'waiting', waitingFor: 'permission prompt' });
      await fetch(`http://127.0.0.1:${(b4.address() as AddressInfo).port}/stop`, { method: 'POST', headers: { authorization: 'Bearer TT' }, body: JSON.stringify({ sessionId: SID }) });
    } finally { app4.server.closeAllConnections(); await app4.close(); b4.close(); }
  });

  it('after a dashboard restart, a chat run still going in the helper is followed again: its question makes the card Approval needed', async () => {
    const bin5 = path.join(dir, 'slow-asking-claude');
    fs.writeFileSync(bin5, `#!/usr/bin/env node
import readline from 'node:readline';
const out = o => process.stdout.write(JSON.stringify(o) + '\\n');
readline.createInterface({ input: process.stdin }).once('line', () => {
  out({ type: 'system', subtype: 'init', session_id: process.argv[process.argv.indexOf('--resume') + 1] });
  setTimeout(() => out({ type: 'control_request', request_id: 'R5', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls' } } }), 300);
});
`, { mode: 0o755 });
    const b5 = createBridge({ token: 'TT', claudeDir: path.join(dir, 'claude'), bin: bin5 });
    await new Promise<void>(r => b5.listen(0, '127.0.0.1', r));
    const bport = (b5.address() as AddressInfo).port;
    const cfg = loadConfig({ HOME: dir, AV_LIMITS_FILE: path.join(dir, 'av', 'limits.json'), AV_BRIDGE_URL: `http://127.0.0.1:${bport}` });
    // the run is started straight at the helper (as the dashboard did before it restarted): this server never relayed it
    const started = await fetch(`http://127.0.0.1:${bport}/chat`, { method: 'POST', headers: { authorization: 'Bearer TT', 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: SID, cwd, message: 'hi', model: 'claude-haiku-5-5', mode: 'ask' }) });
    expect(started.status).toBe(200);
    void started.body?.cancel();
    const live2 = new LiveState(600_000);
    live2.setShowBackground(true);
    live2.applySession({ id: SID, name: 'n', cwd, branch: 'm', source: 'cli', startedAt: NOW - 1e5, lastEventAt: NOW - 1e4 });
    const app5 = await buildHttp(cfg, { repo: new Repo(openDb(':memory:')), live: live2, hub: new Hub(), now: () => Date.now() });
    const card = () => live2.snapshot(Date.now()).sessions.find(x => x.id === SID)!;
    try {
      expect((await app5.inject({ method: 'GET', url: '/api/chat/status' })).json()).toMatchObject({ running: [SID] });
      for (let i = 0; i < 150 && card().status !== 'waiting'; i++) await new Promise(res => setTimeout(res, 20));
      expect(card()).toMatchObject({ status: 'waiting', waitingFor: 'permission prompt' });
      await fetch(`http://127.0.0.1:${bport}/stop`, { method: 'POST', headers: { authorization: 'Bearer TT' }, body: JSON.stringify({ sessionId: SID }) });
    } finally { await app5.close(); b5.close(); }
  });

  it('attach to a run that is not there → 404; status lists running sessions', async () => {
    expect((await app.inject({ method: 'GET', url: `/api/chat/attach/${SID}` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/chat/status' })).json()).toEqual({ available: true });
  });

  it('cross-origin pages cannot chat', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/chat', payload: { sessionId: SID, message: 'hi', mode: 'ask' }, headers: { origin: 'https://evil.example' } });
    expect(r.statusCode).toBe(403);
  });

  it('the bridge dying in the middle of a reply does not take the server down', async () => {
    const net = await import('node:net');
    // a fake bridge that starts a stream and then drops the connection
    const evil = net.createServer(sock => { sock.on('data', () => { sock.write('HTTP/1.1 200 OK\r\ncontent-type: application/x-ndjson\r\ntransfer-encoding: chunked\r\n\r\n5\r\n{"a":\r\n'); setTimeout(() => sock.destroy(), 20); }); });
    await new Promise<void>(r => evil.listen(0, '127.0.0.1', r));
    const cfg = loadConfig({ HOME: dir, AV_LIMITS_FILE: path.join(dir, 'av', 'limits.json'), AV_BRIDGE_URL: `http://127.0.0.1:${(evil.address() as AddressInfo).port}` });
    const app2 = await buildHttp(cfg, { repo: new Repo(openDb(':memory:')), live, hub: new Hub(), now: () => NOW });
    const errors: unknown[] = []; const onErr = (e: unknown) => errors.push(e);
    process.on('uncaughtException', onErr);
    try {
      // the reply is cut off (the chat reconnects in the browser) — what matters is that nothing is left unhandled
      await app2.inject({ method: 'POST', url: '/api/chat', payload: { sessionId: SID, message: 'hi', mode: 'ask' }, headers: { origin: 'http://localhost:7420' } }).catch(() => undefined);
      await new Promise(r => setTimeout(r, 200));
      expect(errors).toEqual([]);
    } finally { process.off('uncaughtException', onErr); await app2.close(); evil.close(); }
  });

  it('bridge silent (a firewall dropping Docker → host on Linux) → no-answer, not "not running"', async () => {
    const net = await import('node:net');
    const silent = net.createServer(() => { /* accepts, never answers: like a dropped packet, the request only times out */ });
    await new Promise<void>(r => silent.listen(0, '127.0.0.1', r));
    const cfg = loadConfig({ HOME: dir, AV_LIMITS_FILE: path.join(dir, 'av', 'limits.json'), AV_BRIDGE_URL: `http://127.0.0.1:${(silent.address() as AddressInfo).port}` });
    const app2 = await buildHttp(cfg, { repo: new Repo(openDb(':memory:')), live, hub: new Hub(), now: () => NOW });
    try {
      const s = (await app2.inject({ method: 'GET', url: '/api/chat/status' })).json();
      expect(s).toMatchObject({ available: false, reason: 'no-answer' });
    } finally { await app2.close(); silent.close(); }
  });

  it('bridge down → status explains how to start it', async () => {
    bridge.close(); await new Promise(r => setTimeout(r, 20));
    const s = (await app.inject({ method: 'GET', url: '/api/chat/status' })).json();
    expect(s).toMatchObject({ available: false, reason: 'not-running' });
  });
});

const start = (b: object) => app.inject({ method: 'POST', url: '/api/sessions/new', payload: b, headers: { origin: 'http://localhost:7420' } });
const UUID4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** what the fake claude wrote to <dir>/.args: waits for the content (a Node cold start on a busy CI runner can take over 1 s) */
const argsIn = async (dir: string) => {
  let t = '';
  await vi.waitFor(() => { try { t = fs.readFileSync(path.join(dir, '.args'), 'utf8'); } catch { t = ''; } expect(t).toContain('--'); }, { timeout: 10_000, interval: 20 });
  return t;
};

describe('new session API', () => {
  it('makes a fresh id, starts claude there with --session-id and answers the id at once', async () => {
    const r = await start({ cwd, message: 'hi', model: 'claude-haiku-5-5', mode: 'edits' });
    expect(r.statusCode).toBe(200);
    const { sessionId } = r.json() as { sessionId: string };
    expect(sessionId).toMatch(UUID4);
    const args = await argsIn(cwd);
    expect(args).toContain(`--session-id ${sessionId}`);
    expect(args).toContain('--permission-mode acceptEdits');
    expect(args).toContain('--model claude-haiku-5-5');
  });
  it('a new session can be named (claude --name); a bad name is refused', async () => {
    const r = await start({ cwd, message: 'hi', mode: 'ask', name: 'Fix login' });
    expect(r.statusCode).toBe(200);
    expect(await argsIn(cwd)).toContain('--name Fix login');
    expect((await start({ cwd, message: 'hi', mode: 'ask', name: 'a\nb' })).statusCode).toBe(400);
  });
  it('the run is a dashboard chat: Working while it runs', async () => {
    const r = await start({ cwd, message: 'hi', mode: 'ask' });
    const { sessionId } = r.json() as { sessionId: string };
    live.applySession({ id: sessionId, name: 'new', cwd, branch: 'm', source: 'cli', startedAt: NOW, lastEventAt: NOW });
    expect(live.snapshot(NOW).sessions.find(x => x.id === sessionId)?.status).toBe('running');
  });
  it('refuses bad input without calling the bridge: bypassPermissions, an empty message, a relative folder', async () => {
    expect((await start({ cwd, message: 'hi', mode: 'bypassPermissions' })).statusCode).toBe(400);
    expect((await start({ cwd, message: '  ', mode: 'ask' })).statusCode).toBe(400);
    expect((await start({ cwd: 'proj', message: 'hi', mode: 'ask' })).statusCode).toBe(400);
  });
  it('a folder Claude Code was not trusted in: refused with the reason, started once you say you trust it', async () => {
    const fresh = path.join(dir, 'cloned'); fs.mkdirSync(fresh);
    const no = await start({ cwd: fresh, message: 'hi', mode: 'ask' });
    expect(no.statusCode).toBe(400);
    expect(no.json()).toEqual({ error: 'folder not trusted' });
    expect((await start({ cwd: fresh, message: 'hi', mode: 'ask', trust: 'yes' })).statusCode).toBe(400);
    expect((await start({ cwd: fresh, message: 'hi', mode: 'ask', trust: true })).statusCode).toBe(200);
  });
  it("passes the bridge's reason on: a folder outside your home", async () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'av-out-'));
    const r = await start({ cwd: out, message: 'hi', mode: 'ask' });
    expect(r.statusCode).toBe(400);
    expect(r.json()).toEqual({ error: 'folder outside your home' });
    fs.rmSync(out, { recursive: true, force: true });
  });
  it('bridge down → 503', async () => {
    bridge.close();
    await new Promise(res => setTimeout(res, 50));
    const r = await start({ cwd, message: 'hi', mode: 'ask' });
    expect(r.statusCode).toBe(503);
  });
  it('folders: the folders of your sessions, newest use first, with counts', async () => {
    const s = (id: string, c: string, t: number) => repo.upsertSession({ id, name: 'x', cwd: c, branch: 'm', source: 'cli', startedAt: t, lastEventAt: t });
    const app_ = path.join(dir, 'app'), site = path.join(dir, 'site'); fs.mkdirSync(app_); fs.mkdirSync(site);
    s('a', app_, NOW - 3000); s('b', app_, NOW - 1000); s('c', site, NOW - 2000);
    // Claude Code's and the dashboard's own folders are never offered (the bridge refuses them)
    s('d', '/Users/u/.agents-view/qa-chat', NOW); s('e', '/Users/u/.claude/plugins/x', NOW); s('f', '/Users/u/.claude', NOW);
    // a folder deleted since: picking it could only fail, so it is not offered (the chat helper checks the disk)
    s('g', path.join(dir, 'deleted-since'), NOW - 500);
    const r = (await app.inject({ method: 'GET', url: '/api/sessions/folders' })).json() as { folders: { cwd: string; name: string; lastUsed: number; sessions: number }[] };
    expect(r.folders).toEqual([
      { cwd: app_, name: 'app', lastUsed: NOW - 1000, sessions: 2, trust: 'none' },
      { cwd: site, name: 'site', lastUsed: NOW - 2000, sessions: 1, trust: 'none' },
    ]);
    // chat helper not running: nothing can be checked, the list is shown as it is
    bridge.close(); await new Promise(res => setTimeout(res, 20));
    const r2 = (await app.inject({ method: 'GET', url: '/api/sessions/folders' })).json() as { folders: { cwd: string }[] };
    expect(r2.folders.map(f => f.cwd)).toContain(path.join(dir, 'deleted-since'));
  });
  it('folders: each says whether Claude Code trusts it, or you trusted it here — known before you press Start', async () => {
    const s = (id: string, c: string, t: number) => repo.upsertSession({ id, name: 'x', cwd: c, branch: 'm', source: 'cli', startedAt: t, lastEventAt: t });
    const fresh = path.join(dir, 'fresh'), mine = path.join(dir, 'mine'); fs.mkdirSync(fresh); fs.mkdirSync(mine);
    fs.mkdirSync(path.join(dir, 'state'), { recursive: true }); fs.writeFileSync(path.join(dir, 'state', 'trusted-folders.json'), JSON.stringify([fs.realpathSync(mine)]));
    s('a', cwd, NOW - 1000); s('b', fresh, NOW - 2000); s('c', mine, NOW - 3000);
    const r = (await app.inject({ method: 'GET', url: '/api/sessions/folders' })).json() as { folders: { cwd: string; trust?: string }[] };
    expect(Object.fromEntries(r.folders.map(f => [f.cwd, f.trust]))).toEqual({ [cwd]: 'claude', [fresh]: 'none', [mine]: 'here' });
  });
});

describe('folder browser API', () => {
  it('lists the folders of a folder through the bridge, with how many sessions each had', async () => {
    fs.mkdirSync(path.join(cwd, 'sub'));
    const real = fs.realpathSync(cwd);
    repo.upsertSession({ id: 'z', name: 'x', cwd: path.join(real, 'sub'), branch: 'm', source: 'cli', startedAt: NOW, lastEventAt: NOW });
    const r = await app.inject({ method: 'GET', url: `/api/folders?path=${encodeURIComponent(cwd)}` });
    expect(r.statusCode).toBe(200);
    const j = r.json() as { path: string; parent: string; dirs: { name: string; sessions: number; git: boolean }[] };
    expect(j.path).toBe(real);
    expect(j.dirs).toEqual([{ name: 'sub', path: path.join(real, 'sub'), git: false, sessions: 1 }]);
  });
  it("the bridge's refusal comes back as it is; bridge down → 503", async () => {
    const r = await app.inject({ method: 'GET', url: '/api/folders?path=%2Fetc' });
    expect(r.statusCode).toBe(400);
    expect(r.json()).toEqual({ error: 'folder outside your home' });
    bridge.close(); await new Promise(res => setTimeout(res, 50));
    expect((await app.inject({ method: 'GET', url: '/api/folders' })).statusCode).toBe(503);
  });
});

describe('git changes API (side panel → Changes)', () => {
  const git = (...a: string[]) => require('node:child_process').execFileSync('git', a, { cwd, stdio: 'pipe', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
  it('asks the bridge for git in the session’s own folder; secrets in the diff are masked', async () => {
    git('init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(cwd, 'k.env'), 'x=1\n'); git('add', '.'); git('commit', '-qm', 'i');
    fs.writeFileSync(path.join(cwd, 'k.env'), 'x=1\nTOKEN=ghp_' + 'a'.repeat(36) + '\n');
    const r = await app.inject({ method: 'POST', url: `/api/sessions/${SID}/git`, headers: { origin: 'http://localhost:7420' } });
    expect(r.statusCode).toBe(200);
    const j = r.json() as { branch: string; files: { path: string; status: string; added: number }[]; diff: string };
    expect(j.branch).toBe('main');
    expect(j.files).toEqual([expect.objectContaining({ path: 'k.env', status: 'M', added: 1 })]);
    expect(j.diff).toContain('+TOKEN=');
    expect(j.diff).not.toContain('ghp_aaaa');
  });
  it('a plain GET (a link) never runs git', async () => {
    expect((await app.inject({ method: 'GET', url: `/api/sessions/${SID}/git` })).statusCode).toBe(404);
  });
  it('unknown session 404, bad id 400, not a repo comes back from the bridge, bridge down 503', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/sessions/nope/git', headers: { origin: 'http://localhost:7420' } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: '/api/sessions/a%20b/git', headers: { origin: 'http://localhost:7420' } })).statusCode).toBe(400);
    const r = await app.inject({ method: 'POST', url: `/api/sessions/${SID}/git`, headers: { origin: 'http://localhost:7420' } });
    expect(r.json()).toEqual({ error: 'not a git repository' });
    bridge.close(); await new Promise(res => setTimeout(res, 50));
    expect((await app.inject({ method: 'POST', url: `/api/sessions/${SID}/git`, headers: { origin: 'http://localhost:7420' } })).statusCode).toBe(503);
  });
});

describe('Allow / Deny a terminal prompt from the dashboard', () => {
  it('the switch: off by default; on → the status says so; off again → back to normal', async () => {
    const set = (on: unknown) => app.inject({ method: 'POST', url: '/api/chat/approvals', payload: { on }, headers: { origin: 'http://localhost:7420' } });
    expect((await app.inject({ method: 'GET', url: '/api/chat/status' })).json()).toEqual({ available: true });
    expect((await set(true)).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/chat/status' })).json()).toEqual({ available: true, approvals: true });
    expect((await set(false)).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/chat/status' })).json()).toEqual({ available: true });
    expect((await set('x')).statusCode).toBe(400);
  });
  const ID = 'd'.repeat(32);
  const perm = (sid: string, b: object, origin = 'http://localhost:7420') => app.inject({ method: 'POST', url: `/api/sessions/${sid}/permission`, payload: b, headers: { origin } });
  it('passes the one answer to the bridge for the prompt the hook holds', async () => {
    fs.mkdirSync(path.join(dir, 'state', 'hooks'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'state', 'hooks', `${SID}.json`), JSON.stringify({ ask: { tool: 'Bash', ts: NOW, id: ID, until: Date.now() + 60_000 } }));
    const r = await perm(SID, { id: ID, allow: false });
    expect(r.statusCode).toBe(200);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'state', 'decisions', `${SID}.json`), 'utf8'))).toEqual({ id: ID, behavior: 'deny' });
    // the picks for a question go with it
    expect((await perm(SID, { id: ID, allow: true, answers: ['Blue'] })).statusCode).toBe(200);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'state', 'decisions', `${SID}.json`), 'utf8'))).toEqual({ id: ID, behavior: 'allow', answers: ['Blue'] });
    expect((await perm(SID, { id: ID, allow: true, answers: 'Blue' })).statusCode).toBe(400);
  });
  it('a chat copy of the card is answered by its own id (the card carries it in permissionAsk.sessionId)', async () => {
    const COPY = '77777777-2222-3333-4444-555555555555';
    live.setForkOf(COPY, SID); live.applySession({ id: COPY, name: 'n', cwd, branch: 'm', source: 'cli', startedAt: NOW - 1e4, lastEventAt: NOW - 100 });
    fs.mkdirSync(path.join(dir, 'state', 'hooks'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'state', 'hooks', `${COPY}.json`), JSON.stringify({ ask: { tool: 'Bash', ts: NOW, id: ID, until: Date.now() + 60_000 } }));
    expect((await perm(COPY, { id: ID, allow: true })).statusCode).toBe(200);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'state', 'decisions', `${COPY}.json`), 'utf8'))).toEqual({ id: ID, behavior: 'allow' });
  });
  it('a prompt no longer waiting → 409 from the bridge; bad input 400; unknown session 404; another site 403', async () => {
    expect((await perm(SID, { id: ID, allow: true })).statusCode).toBe(409);
    expect((await perm(SID, { id: 'x', allow: true })).statusCode).toBe(400);
    expect((await perm(SID, { id: ID })).statusCode).toBe(400);
    expect((await perm('99999999-2222-3333-4444-555555555555', { id: ID, allow: true })).statusCode).toBe(404);
    expect((await perm(SID, { id: ID, allow: true }, 'http://evil.example')).statusCode).toBe(403);
  });
});

describe('Stop session (a terminal / background session, Ctrl+C through the chat helper)', () => {
  const stop = (sid: string, origin = 'http://localhost:7420') => app.inject({ method: 'POST', url: `/api/sessions/${sid}/stop`, headers: { origin } });
  it('stops the process the registry lists for that session', async () => {
    const { spawn, spawnSync } = await import('node:child_process');
    // a program named claude (node under that name), with the start time Claude Code writes (procStart, UTC)
    const bin = path.join(dir, 'bin'); fs.mkdirSync(bin, { recursive: true }); fs.symlinkSync(process.execPath, path.join(bin, 'claude'));
    const p = spawn(path.join(bin, 'claude'), ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    const gone = new Promise<string | null>(r => p.on('exit', (_c, sig) => r(sig)));
    await new Promise(r => setTimeout(r, 300));
    const procStart = spawnSync('ps', ['-p', String(p.pid), '-o', 'lstart='], { encoding: 'utf8', env: { ...process.env, TZ: 'UTC', LC_ALL: 'C' } }).stdout.trim();
    fs.mkdirSync(path.join(dir, 'claude', 'sessions'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'claude', 'sessions', `${p.pid}.json`), JSON.stringify({ pid: p.pid, sessionId: SID, kind: 'interactive', procStart }));
    const r = await stop(SID);
    expect(r.statusCode).toBe(200);
    expect(await gone).toBe('SIGINT');
  });
  it('not open in a terminal → 404 with the reason; unknown session 404; bad id 400; another site 403', async () => {
    const r = await stop(SID);
    expect(r.statusCode).toBe(404);
    expect(r.json().error).toMatch(/not open in a terminal/);
    expect((await stop('99999999-2222-3333-4444-555555555555')).statusCode).toBe(404);
    expect((await stop('x')).statusCode).toBe(400);
    expect((await stop(SID, 'http://evil.example')).statusCode).toBe(403);
  });
});

describe('a tip\'s Add rule (one allow rule into ~/.claude/settings.json via the chat helper)', () => {
  const add = (rule: unknown, origin = 'http://localhost:7420') => app.inject({ method: 'POST', url: '/api/settings/allow-rule', payload: { rule }, headers: { origin } });
  it('passes the rule on; the helper writes it; refusals keep their reason', async () => {
    const r = await add('Bash(npm test *)');
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ ok: true, added: true });
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'claude', 'settings.json'), 'utf8')).permissions.allow).toEqual(['Bash(npm test *)']);
    const bad = await add('Bash(rm -rf / *)');
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toMatch(/permissions/);
    expect((await add(5)).statusCode).toBe(400);
    expect((await add('Bash(npm test *)', 'http://evil.example')).statusCode).toBe(403);
  });
});

describe('Claude Code → Settings (settings.json through the chat helper)', () => {
  const read = (q = 'scope=user') => app.inject({ method: 'GET', url: `/api/claude/settings?${q}` });
  const write = (body: object, origin = 'http://localhost:7420') => app.inject({ method: 'POST', url: '/api/claude/settings', payload: body, headers: { origin } });
  it('reads, writes on Apply, refuses a stale file, other sites and bad scopes', async () => {
    const r = await read();
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ exists: false, hash: 'none' });
    const w = await write({ scope: 'user', hash: 'none', set: { 'permissions.defaultMode': 'plan' } });
    expect(w.statusCode).toBe(200);
    expect(w.json().values).toEqual({ permissions: { defaultMode: 'plan' } });
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'claude', 'settings.json'), 'utf8'))).toEqual({ permissions: { defaultMode: 'plan' } });
    expect((await write({ scope: 'user', hash: 'none', set: { model: 'opus' } })).statusCode).toBe(409);
    expect((await write({ scope: 'user', hash: w.json().hash, set: { 'permissions.defaultMode': 'bypassPermissions' } })).statusCode).toBe(400);
    expect((await write({ scope: 'user', hash: w.json().hash, set: { model: 'opus' } }, 'http://evil.example')).statusCode).toBe(403);
    expect((await read('scope=managed')).statusCode).toBe(400);
    expect((await read('scope=project')).statusCode).toBe(400);
  });
  it('a rule that holds a secret is masked; sent back unchanged it is kept as it was, a masked rule of its own is refused', async () => {
    const secret = 'Bash(curl -H "x-api-key: sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789" *)';
    fs.writeFileSync(path.join(dir, 'claude', 'settings.json'), JSON.stringify({ permissions: { allow: [secret, 'Bash(ls *)'] } }));
    const r = await read();
    expect(r.body).not.toContain('sk-ant-api03-abcdef');
    const shown = r.json().values.permissions.allow as string[];
    expect(shown[0]).toContain('[REDACTED]');
    const w = await write({ scope: 'user', hash: r.json().hash, set: { 'permissions.allow': [...shown, 'Bash(git status *)'] } });
    expect(w.statusCode).toBe(200);
    expect(w.body).not.toContain('sk-ant-api03-abcdef');
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'claude', 'settings.json'), 'utf8')).permissions.allow).toEqual([secret, 'Bash(ls *)', 'Bash(git status *)']);
    const bad = await write({ scope: 'user', hash: w.json().hash, set: { 'permissions.deny': ['Bash(echo [REDACTED])'] } });
    expect(bad.statusCode).toBe(400);
  });
});

describe('Claude Code → MCP (servers through the chat helper)', () => {
  it('lists them without env or header values (a secret in a URL is masked); add and remove run claude mcp', async () => {
    fs.writeFileSync(path.join(dir, '.claude.json'), JSON.stringify({ mcpServers: { ci: { type: 'http', url: 'https://ci.example/mcp?token=sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789', headers: { Authorization: 'Bearer SECRETVALUE' } }, fs: { command: 'node', args: ['srv.js'], env: { KEY: 'SECRETENV' } } } }));
    const r = await app.inject({ method: 'GET', url: '/api/claude/mcp' });
    expect(r.statusCode).toBe(200);
    expect(r.body).not.toMatch(/SECRETVALUE|SECRETENV|sk-ant-api03-abcdef/);
    expect(r.json().servers.map((s: { name: string; headerKeys: string[]; envKeys: string[] }) => [s.name, s.headerKeys, s.envKeys])).toEqual([['ci', ['Authorization'], []], ['fs', [], ['KEY']]]);
    const add = await app.inject({ method: 'POST', url: '/api/claude/mcp', payload: { scope: 'user', name: 'sentry', transport: 'http', url: 'https://mcp.sentry.dev/mcp' }, headers: { origin: 'http://localhost:7420' } });
    expect(add.statusCode).toBe(200);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'claude', '.mcpargs'), 'utf8'))).toEqual(['mcp', 'add', '-s', 'user', '-t', 'http', 'sentry', 'https://mcp.sentry.dev/mcp']);
    const rm = await app.inject({ method: 'POST', url: '/api/claude/mcp/remove', payload: { scope: 'local', name: 'fs', cwd }, headers: { origin: 'http://localhost:7420' } });
    expect(rm.statusCode).toBe(200);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'claude', '.mcpargs'), 'utf8'))).toEqual(['mcp', 'remove', '-s', 'local', 'fs']);
    expect((await app.inject({ method: 'POST', url: '/api/claude/mcp', payload: { scope: 'user', name: 'x', transport: 'http', url: 'https://x.example' }, headers: { origin: 'http://evil.example' } })).statusCode).toBe(403);
  });
  it('a failed claude mcp add never echoes its command line (a secret value is in it)', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/claude/mcp', payload: { scope: 'user', name: 'boom', transport: 'stdio', command: 'npx', args: ['x'], env: [{ key: 'TOKEN', value: 'ghp_abcdefghijklmnopqrstuvwxyz0123456789' }] }, headers: { origin: 'http://localhost:7420' } });
    expect(r.statusCode).toBe(409);
    expect(r.body).not.toMatch(/ghp_|Command failed/);
    expect(r.json().error).toMatch(/exited with 3/);
  });
  it('a secret passed as an argument is masked too: the value after --api-key / --token …, a --key=value, a header', async () => {
    fs.writeFileSync(path.join(dir, '.claude.json'), JSON.stringify({ mcpServers: { db: { command: 'npx', args: ['-y', 'db-mcp', '--api-key', 'hunter2hunter2', '--password=opensesame1', '--header', 'Authorization: Bearer xyzxyzxyz', '--port', '5432'] } } }));
    const r = await app.inject({ method: 'GET', url: '/api/claude/mcp' });
    expect(r.body).not.toMatch(/hunter2hunter2|opensesame1|xyzxyzxyz/);
    expect(r.json().servers[0].args).toEqual(['-y', 'db-mcp', '--api-key', '[REDACTED]', '--password=[REDACTED]', '--header', 'Authorization: [REDACTED]', '--port', '5432']);
  });
});

describe('Claude Code → Plugins (claude plugin through the chat helper)', () => {
  it('lists plugins and marketplaces; installs with a scope; other sites refused', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/claude/plugins' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ installed: [{ id: 'a@m', enabled: true }], marketplaces: [{ name: 'm', source: 'o/r' }, { name: 'priv' }] });
    expect(r.body).not.toMatch(/SECRETTOKEN|QWERTY123456/); // a marketplace added with a token in its URL
    expect(r.json().marketplaces[1]).toEqual({ name: 'priv', source: 'https://git.example/r.git' });
    const i = await app.inject({ method: 'POST', url: '/api/claude/plugins', payload: { action: 'install', id: 'b@m', scope: 'user' }, headers: { origin: 'http://localhost:7420' } });
    expect(i.statusCode).toBe(200);
    expect(fs.readFileSync(path.join(dir, 'claude', '.pluginargs'), 'utf8').trim().split('\n').map(l => JSON.parse(l)).at(-1)).toEqual(['plugin', 'install', 'b@m', '-s', 'user', '--json']);
    expect((await app.inject({ method: 'POST', url: '/api/claude/plugins', payload: { action: 'install', id: 'b@m', scope: 'user' }, headers: { origin: 'http://evil.example' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/claude/marketplaces', payload: { action: 'add', source: 'file:///etc' }, headers: { origin: 'http://localhost:7420' } })).statusCode).toBe(400);
  });
});

describe('Claude Code → Memory (CLAUDE.md files through the chat helper)', () => {
  it('a file up to the 512 K character limit is saved, also in a script of 3 bytes a character', async () => {
    const f = path.join(dir, 'claude', 'CLAUDE.md');
    const text = '\u4e2d'.repeat(400_000);
    const w = await app.inject({ method: 'POST', url: '/api/claude/memory/file', payload: { path: f, hash: 'none', text }, headers: { origin: 'http://localhost:7420' } });
    expect([w.statusCode, w.statusCode === 200 ? '' : w.body]).toEqual([200, '']);
    const saved = fs.readFileSync(f, 'utf8'); expect([saved.length, saved.replace(/\u4e2d/g, '')]).toEqual([400_000, '']);
  });
  it('lists, reads and writes your CLAUDE.md; anything else is refused; other sites too', async () => {
    const list = await app.inject({ method: 'GET', url: '/api/claude/memory' });
    expect(list.statusCode).toBe(200);
    const f = path.join(dir, 'claude', 'CLAUDE.md');
    expect(list.json().files).toEqual([expect.objectContaining({ path: f, kind: 'user', exists: false })]);
    const w = await app.inject({ method: 'POST', url: '/api/claude/memory/file', payload: { path: f, hash: 'none', text: '# Me\n' }, headers: { origin: 'http://localhost:7420' } });
    expect(w.statusCode).toBe(200);
    expect(fs.readFileSync(f, 'utf8')).toBe('# Me\n');
    const r = await app.inject({ method: 'GET', url: `/api/claude/memory/file?path=${encodeURIComponent(f)}` });
    expect(r.json()).toMatchObject({ text: '# Me\n', exists: true });
    expect((await app.inject({ method: 'GET', url: `/api/claude/memory/file?path=${encodeURIComponent(path.join(dir, 'claude', 'settings.json'))}` })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/claude/memory/file', payload: { path: f, hash: r.json().hash, text: 'x' }, headers: { origin: 'http://evil.example' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/claude/memory?cwd=relative' })).statusCode).toBe(400);
  });
});

describe('Claude Code → Hooks (through the chat helper)', () => {
  const o = { origin: 'http://localhost:7420' };
  it('a command holding a secret is masked and marked; it is never written back masked; a new hook lands in the file', async () => {
    const f = path.join(dir, 'claude', 'settings.json');
    fs.writeFileSync(f, JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'curl -H "Authorization: Bearer sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789" https://x' }] }] } }));
    const r = await app.inject({ method: 'GET', url: '/api/claude/hooks?scope=user' });
    expect(r.statusCode).toBe(200);
    const h = r.json().hooks.Stop[0].hooks[0];
    expect(h.masked).toBe(true);
    expect(r.body).not.toContain('sk-ant-api03');
    const back = await app.inject({ method: 'POST', url: '/api/claude/hooks', headers: o, payload: { scope: 'user', hash: r.json().hash, change: { op: 'edit', event: 'Stop', group: 0, hook: 0, command: h.command } } });
    expect(back.statusCode).toBe(400);
    const add = await app.inject({ method: 'POST', url: '/api/claude/hooks', headers: o, payload: { scope: 'user', hash: r.json().hash, change: { op: 'add', event: 'PostToolUse', matcher: 'Edit|Write', command: 'npx prettier --write .' } } });
    expect(add.statusCode).toBe(200);
    expect(JSON.parse(fs.readFileSync(f, 'utf8')).hooks.PostToolUse).toEqual([{ matcher: 'Edit|Write', hooks: [{ type: 'command', command: 'npx prettier --write .' }] }]);
    expect(add.body).not.toContain('sk-ant-api03');
    expect((await app.inject({ method: 'POST', url: '/api/claude/hooks', headers: { origin: 'http://evil.example' }, payload: { scope: 'user', hash: 'x', change: {} } })).statusCode).toBe(403);
  });
});

describe('Claude Code → Agents & skills (through the chat helper)', () => {
  it('your own commands and skills are in the chat\'s / list at once (read from ~/.claude, no chat needed first)', async () => {
    fs.mkdirSync(path.join(dir, '.claude', 'commands'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.claude', 'commands', 'standup.md'), 'x');
    fs.writeFileSync(path.join(dir, '.claude', 'commands', 'notes.txt'), 'x');
    fs.mkdirSync(path.join(dir, '.claude', 'skills', 'deploy'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.claude', 'skills', 'deploy', 'SKILL.md'), 'x');
    const names = (await app.inject({ method: 'GET', url: '/api/chat/commands' })).json().names as string[];
    expect(names).toEqual(expect.arrayContaining(['standup', 'deploy']));
    expect(names).not.toContain('notes');
  });
  it('creates, lists, reads and deletes your agent; anything else is refused; other sites too', async () => {
    const p = path.join(dir, 'claude', 'agents', 'tester.md');
    const o = { origin: 'http://localhost:7420' };
    const w = await app.inject({ method: 'POST', url: '/api/claude/defs/file', payload: { path: p, hash: 'none', text: '---\nname: tester\ndescription: Writes tests\n---\n' }, headers: o });
    expect(w.statusCode).toBe(200);
    const list = await app.inject({ method: 'GET', url: '/api/claude/defs' });
    expect(list.json().items).toEqual([{ type: 'agent', scope: 'user', name: 'tester', path: p, description: 'Writes tests' }]);
    const r = await app.inject({ method: 'GET', url: `/api/claude/defs/file?path=${encodeURIComponent(p)}` });
    expect(r.json()).toMatchObject({ exists: true, type: 'agent' });
    expect((await app.inject({ method: 'POST', url: '/api/claude/defs/delete', payload: { path: p, hash: r.json().hash }, headers: { origin: 'http://evil.example' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/claude/defs/delete', payload: { path: p, hash: r.json().hash }, headers: o })).statusCode).toBe(200);
    expect(fs.existsSync(p)).toBe(false);
    expect((await app.inject({ method: 'GET', url: `/api/claude/defs/file?path=${encodeURIComponent(path.join(dir, 'claude', 'settings.json'))}` })).statusCode).toBe(400);
  });
});

describe('Rename (a custom-title line through the chat helper)', () => {
  const ren = (sid: string, name: unknown, origin = 'http://localhost:7420') => app.inject({ method: 'POST', url: `/api/sessions/${sid}/rename`, payload: { name }, headers: { origin } });
  it('renames a session that is not open anywhere; the reason when it cannot', async () => {
    expect((await ren(SID, 'Better name')).statusCode).toBe(200);
    const t = fs.readFileSync(path.join(dir, 'claude', 'projects', encodeCwd(cwd), `${SID}.jsonl`), 'utf8');
    expect(t).toContain('"customTitle":"Better name"');
    expect((await ren(SID, '')).statusCode).toBe(400);
    expect((await ren('99999999-2222-3333-4444-555555555555', 'x')).statusCode).toBe(404);
    expect((await ren(SID, 'x', 'http://evil.example')).statusCode).toBe(403);
  });
});

describe('background sessions: what the dashboard starts or continues is a real Claude Code session (claude --bg)', () => {
  const bgArgs = () => JSON.parse(fs.readFileSync(path.join(cwd, '.bgargs'), 'utf8')) as string[];
  // a background session asks only through the hook: the dashboard can answer it only with answering on and a current hook
  const answerable = () => {
    fs.mkdirSync(path.join(dir, 'state'), { recursive: true }); fs.writeFileSync(path.join(dir, 'state', 'approvals.on'), '');
    fs.mkdirSync(path.join(dir, 'av', 'modes'), { recursive: true }); fs.writeFileSync(path.join(dir, 'av', 'modes', 'x.json'), JSON.stringify({ mode: 'default', ts: 1, hv: 3 }));
  };
  beforeEach(answerable);
  it('the dashboard cannot answer its prompts (answering off, or an old hook): the chat way, where Allow / Deny shows in the chat', async () => {
    fs.rmSync(path.join(dir, 'state', 'approvals.on'));
    live.applyRegistry([]);
    let r = await chat({ sessionId: SID, message: 'next', mode: 'ask', background: true });
    expect(r.body).not.toContain('bridge_bg');
    // it says why it is not a background session, so the page can tell you (it used to switch without a word)
    let n = (await start({ cwd, message: 'fix it', mode: 'ask', background: true })).json();
    expect(n).not.toHaveProperty('background'); expect(n.dashboardOnly).toBe('answers-off');
    answerable(); fs.writeFileSync(path.join(dir, 'av', 'modes', 'x.json'), JSON.stringify({ mode: 'default', ts: 1, hv: 2 }));
    n = (await start({ cwd, message: 'fix it', mode: 'ask', background: true })).json();
    expect(n.dashboardOnly).toBe('old-hook');
    // not asked for a background session (pictures, Start here only): nothing to explain
    expect((await start({ cwd, message: 'fix it', mode: 'ask' })).json()).not.toHaveProperty('dashboardOnly');
    r = await chat({ sessionId: SID, message: 'next', mode: 'ask', background: true });
    expect(r.body).not.toContain('bridge_bg');
  });
  it('the status says when a run would be a background session (answering on and a current hook), not only that answering is on', async () => {
    const st = async () => (await app.inject({ method: 'GET', url: '/api/chat/status' })).json();
    expect(await st()).toEqual({ available: true, approvals: true, background: true });
    fs.writeFileSync(path.join(dir, 'av', 'modes', 'x.json'), JSON.stringify({ mode: 'default', ts: 1, hv: 2 }));
    expect(await st()).toEqual({ available: true, approvals: true });
  });
  it('Stop a scheduled task: needs a hook that knows stops; the bridge keeps it for the hook, the job says "stopping"', async () => {
    const MIN = 60_000;
    live.applyEvents([
      { id: 'c1', ts: NOW - 30 * MIN, sessionId: SID, agentId: 'main', kind: 'schedule', sched: { via: 'cron', cron: '*/10 * * * *', recurring: true }, callId: 'tc1', snippet: 'Check the deploy [REDACTED] and report' },
      { id: 'c2', ts: NOW - 30 * MIN + 500, sessionId: SID, agentId: 'main', kind: 'schedule', sched: { via: 'cron', id: 'ffbf9ede', human: 'Every 10 minutes', recurring: true, nextAt: NOW + MIN }, callId: 'tc1' },
    ]);
    const stop = (id: string, sid = SID) => app.inject({ method: 'POST', url: `/api/sessions/${sid}/schedules/${id}/stop`, headers: { origin: 'http://localhost:7420' } });
    // hv 3: the installed hook would not read it
    let r = await stop('ffbf9ede');
    expect(r.statusCode).toBe(409); expect(r.json().error).toMatch(/install command/);
    expect((await app.inject({ method: 'GET', url: '/api/chat/status' })).json()).not.toHaveProperty('stops');
    fs.writeFileSync(path.join(dir, 'av', 'modes', 'x.json'), JSON.stringify({ mode: 'default', ts: 1, hv: 4 }));
    expect((await app.inject({ method: 'GET', url: '/api/chat/status' })).json()).toMatchObject({ stops: true });
    expect((await stop('nope')).statusCode).toBe(404);
    r = await stop('ffbf9ede');
    expect(r.statusCode).toBe(200);
    const f = JSON.parse(fs.readFileSync(path.join(dir, 'state', 'stops', `${SID}.json`), 'utf8'));
    // only the start the dashboard knows for sure: cut before a redacted secret
    expect(f.tasks).toEqual([expect.objectContaining({ id: 'ffbf9ede', via: 'cron', prompt: 'Check the deploy' })]);
    expect(live.snapshot(NOW).sessions.find(x => x.id === SID)!.schedules![0].stopAsked).toBeGreaterThan(0);
    expect((await app.inject({ method: 'POST', url: `/api/sessions/${SID}/schedules/ffbf9ede/stop`, headers: { origin: 'http://evil.example' } })).statusCode).toBe(403);
  });
  it('New session with background: claude --bg in the folder; the answer is the id Claude Code gave it', async () => {
    const r = await start({ cwd, message: 'fix it', model: 'claude-haiku-5-5', mode: 'edits', name: 'Fix login', background: true });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ sessionId: '66666666-2222-3333-4444-555555555555', background: true });
    expect(bgArgs()).toEqual(['--bg', '--name', 'Fix login', '--model', 'claude-haiku-5-5', '--permission-mode', 'acceptEdits', '--', 'fix it']);
  });
  it('a folder Claude Code itself never trusted: refused with that reason (a background session cannot ask)', async () => {
    const fresh = path.join(dir, 'cloned'); fs.mkdirSync(fresh);
    const r = await start({ cwd: fresh, message: 'hi', mode: 'ask', background: true });
    expect(r.statusCode).toBe(400);
    expect(r.json()).toEqual({ error: 'folder not trusted by Claude Code' });
  });
  it('pictures still go the chat way (claude --bg takes no pictures)', async () => {
    const r = await start({ cwd, message: 'look', mode: 'ask', background: true, images: [{ mediaType: 'image/png', data: 'AAAA' }] });
    expect(r.json()).not.toHaveProperty('background');
  });
  it('a message with background continues the session as Claude Code (claude --resume <id> --bg) and answers one line', async () => {
    live.applyRegistry([]); // closed
    const r = await chat({ sessionId: SID, message: 'next step', mode: 'auto', background: true });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toMatch(/ndjson/);
    expect(JSON.parse(r.body.trim())).toEqual({ type: 'bridge_bg', sessionId: SID, copy: false });
    expect(bgArgs()).toEqual(['--resume', SID, '--bg', '--permission-mode', 'auto', '--', 'next step']);
  });
  const FORK = '77777777-2222-3333-4444-555555555555';
  const fork = (b: object, sid = SID, origin = 'http://localhost:7420') => app.inject({ method: 'POST', url: `/api/sessions/${sid}/fork`, payload: b, headers: { origin } });
  it('Fork: a new Claude Code background session from the conversation so far; its own card and History row, the original untouched', async () => {
    const r = await fork({ message: 'try it another way', mode: 'edits', name: 'n (fork)', model: 'claude-haiku-5-5' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ sessionId: FORK });
    expect(bgArgs()).toEqual(['--resume', SID, '--fork-session', '--bg', '--name', 'n (fork)', '--model', 'claude-haiku-5-5', '--permission-mode', 'acceptEdits', '--', 'try it another way']);
    expect(repo.forks()).toEqual([{ id: FORK, forkOf: SID, own: true }]);
    const ss = live.snapshot(NOW).sessions;
    expect(ss.find(x => x.id === FORK)?.forkOf).toBe(SID);
    expect(ss.find(x => x.id === SID)).toBeDefined();
    expect(live.chatTarget(FORK)?.root).toBe(FORK);
  });
  it('Fork starts from the newest part of the conversation (a dashboard chat copy), and is a fork of the card', async () => {
    const COPY = '44444444-2222-3333-4444-555555555555';
    live.setForkOf(COPY, SID);
    live.applyEvents([{ id: 'cp1', ts: NOW - 1000, sessionId: COPY, agentId: 'main', kind: 'prompt', snippet: 'later, in the copy' }]);
    fs.writeFileSync(path.join(claudeDirOf(), 'projects', encodeCwd(cwd), `${COPY}.jsonl`), '');
    expect((await fork({ message: 'go', mode: 'ask' })).statusCode).toBe(200);
    expect(bgArgs().slice(0, 2)).toEqual(['--resume', COPY]);
    expect(repo.forks()).toContainEqual({ id: FORK, forkOf: SID, own: true });
  });
  it('Fork and chat find the folder of a session that is not on a card (hidden as continued in the background)', async () => {
    const NEXT = '55555555-2222-3333-4444-555555555555';
    live.applySession({ id: NEXT, name: 'n', cwd, branch: 'm', source: 'cli', startedAt: NOW - 1e4, lastEventAt: NOW - 100, continuesFrom: SID });
    live.applyRegistry([{ pid: 2, sessionId: NEXT, cwd, status: 'idle', startedAt: NOW - 1e4, updatedAt: NOW - 100, kind: 'bg' }]);
    expect(live.snapshot(NOW).sessions.find(x => x.id === SID)).toBeUndefined();
    const r = await fork({ message: 'go', mode: 'ask' });
    expect(r.statusCode).toBe(200);
    expect(bgArgs().slice(0, 2)).toEqual(['--resume', SID]);
  });
  const remote = (b: object = {}, sid = SID, origin = 'http://localhost:7420') => app.inject({ method: 'POST', url: `/api/sessions/${sid}/remote`, payload: b, headers: { origin } });
  it('New session with Remote Control: claude --bg --remote-control', async () => {
    const r = await start({ cwd, message: 'fix it', mode: 'ask', background: true, remote: true });
    expect(r.statusCode).toBe(200);
    expect(bgArgs()).toEqual(['--bg', '--permission-mode', 'manual', '--remote-control', '--', 'fix it']);
    expect((await start({ cwd, message: 'fix it', mode: 'ask', background: true, remote: 'yes' })).statusCode).toBe(400);
  });
  it('Remote Control on a session: continued as a background session with --remote-control and no message', async () => {
    live.applyRegistry([]); // closed
    const r = await remote();
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ sessionId: SID });
    expect(bgArgs()).toEqual(['--resume', SID, '--bg', '--remote-control']);
  });
  it('Remote Control: open in a terminal → 409 terminal (type /remote-control there); takeOver is passed on; bad input and a foreign page refused', async () => {
    live.applyRegistry([{ pid: process.pid, sessionId: SID, cwd, status: 'idle', kind: 'interactive', startedAt: NOW - 1e5, updatedAt: NOW - 1e4 } as never]);
    fs.mkdirSync(path.join(claudeDirOf(), 'sessions'), { recursive: true });
    fs.writeFileSync(path.join(claudeDirOf(), 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: SID, cwd, kind: 'interactive', status: 'idle' }));
    const r = await remote();
    expect(r.statusCode).toBe(409);
    expect(r.json()).toMatchObject({ terminal: true, resume: SID, cwd });
    expect((await remote({ takeOver: 'yes' })).statusCode).toBe(400);
    expect((await remote({}, '99999999-2222-3333-4444-555555555555')).statusCode).toBe(404);
    expect((await remote({}, SID, 'http://evil.example')).statusCode).toBe(403);
  });
  it('Remote Control needs a background session the dashboard can answer', async () => {
    fs.rmSync(path.join(dir, 'state', 'approvals.on'));
    const r = await remote();
    expect(r.statusCode).toBe(409);
    expect(r.json()).toMatchObject({ terminal: true });
  });
  it('Fork needs a background session the dashboard can answer: otherwise 409 with what to run in a terminal', async () => {
    fs.rmSync(path.join(dir, 'state', 'approvals.on'));
    const r = await fork({ message: 'go', mode: 'ask' });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toMatchObject({ terminal: true, resume: SID, cwd });
    expect(repo.forks()).toEqual([]);
  });
  it('Fork: bad input, an unknown session and a foreign page are refused', async () => {
    for (const bad of [{ message: ' ', mode: 'ask' }, { message: 'x', mode: 'bypassPermissions' }, { message: 'x', mode: 'ask', name: 'a\nb' }, { message: 'x', mode: 'ask', effort: 'huge' }, { message: 'x', mode: 'ask', model: 'x y' }])
      expect((await fork(bad)).statusCode).toBe(400);
    expect((await fork({ message: 'x', mode: 'ask' }, '99999999-2222-3333-4444-555555555555')).statusCode).toBe(404);
    expect((await fork({ message: 'x', mode: 'ask' }, SID, 'http://evil.example')).statusCode).toBe(403);
  });
  it('continued in a copy (it was open in a terminal): the copy is a branch of the card', async () => {
    fs.writeFileSync(path.join(cwd, '.copy'), '');
    const COPY = '44444444-2222-3333-4444-555555555555';
    const r = await chat({ sessionId: SID, message: 'next', mode: 'auto', background: true });
    expect(JSON.parse(r.body.trim())).toEqual({ type: 'bridge_bg', sessionId: COPY, copy: true });
    expect(repo.forks()).toEqual([{ id: COPY, forkOf: SID, own: false }]);
  });
  it('a background session that only asked in its reply ("Needs you", its process idle): the next message answers it; a real wait is refused', async () => {
    live.applyJobs([{ sessionId: SID, name: 'n', cwd, state: 'blocked', needs: 'How can I help?', createdAt: NOW - 1e5, updatedAt: NOW - 1000 } as never]);
    expect(live.snapshot(NOW).sessions.find(x => x.id === SID)?.status).toBe('waiting');
    const ok = await chat({ sessionId: SID, message: 'fix the test', mode: 'auto', background: true });
    expect(ok.statusCode).toBe(200);
    expect(JSON.parse(ok.body.trim()).type).toBe('bridge_bg');
    // the chat way cannot answer it (it would land in a copy): still refused
    expect((await chat({ sessionId: SID, message: 'x', mode: 'auto' })).statusCode).toBe(409);
    live.applyRegistry([{ pid: 1, sessionId: SID, cwd, status: 'waiting', startedAt: NOW - 1e5, updatedAt: NOW - 1e4 }]); // a permission prompt
    expect((await chat({ sessionId: SID, message: 'x', mode: 'auto', background: true })).statusCode).toBe(409);
  });
  it('Write into this session (takeOver): the message goes to the session open in the terminal itself, never to its copy', async () => {
    const COPY = '44444444-2222-3333-4444-555555555555';
    live.applyRegistry([{ pid: 1, sessionId: SID, cwd, status: 'idle', kind: 'interactive', startedAt: NOW - 1e5, updatedAt: NOW - 1e4 } as never]);
    live.setForkOf(COPY, SID);
    live.applyEvents([{ id: 'cp1', ts: NOW - 1000, sessionId: COPY, agentId: 'main', kind: 'prompt', snippet: 'earlier, in the copy' }]);
    expect(live.chatTarget(SID)?.resume).toBe(COPY);
    const r = await chat({ sessionId: SID, message: 'go on', mode: 'auto', background: true, takeOver: true });
    expect(r.statusCode).toBe(200);
    expect(bgArgs().slice(0, 2)).toEqual(['--resume', SID]);
    expect((await chat({ sessionId: SID, message: 'x', mode: 'auto', background: true, takeOver: 'yes' })).statusCode).toBe(400);
  });
  it('busy is still refused', async () => {
    live.setChat(SID, true, NOW);
    expect((await chat({ sessionId: SID, message: 'x', mode: 'auto', background: true })).statusCode).toBe(409);
  });
});
