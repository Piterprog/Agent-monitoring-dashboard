// Updating Claude Code from the dashboard: the chat helper runs `claude update` / `claude --version` / `claude respawn`
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import Fastify, { type FastifyInstance } from 'fastify';
import { registerClaudeUpdate } from '../src/api/claudeUpdate.js';

const SID = 'abcdef12-2222-3333-4444-555555555555';
let dir: string, app: FastifyInstance, bridge: http.Server, calls: { url: string; body: any }[], answers: Record<string, { code: number; body: any }>, seen: string[], changed: number;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'av-ccu-'));
  calls = []; seen = []; changed = 0;
  answers = { '/claude/version': { code: 200, body: { version: '2.1.341' } }, '/claude/update': { code: 200, body: { ok: true, output: 'Successfully updated from 2.1.340 to version 2.1.341', version: '2.1.341' } }, '/session/respawn': { code: 200, body: { ok: true } } };
  bridge = http.createServer((req, res) => {
    let s = ''; req.on('data', d => s += d).on('end', () => {
      calls.push({ url: req.url!, body: s ? JSON.parse(s) : null });
      const a = answers[req.url!] ?? { code: 404, body: { error: 'not found' } };
      res.writeHead(a.code, { 'content-type': 'application/json' }); res.end(JSON.stringify(a.body));
    });
  });
  await new Promise<void>(r => bridge.listen(0, '127.0.0.1', r));
  fs.writeFileSync(path.join(dir, 'bridge.token'), 'TT\n');
  app = Fastify();
  registerClaudeUpdate(app, { bridgeUrl: `http://127.0.0.1:${(bridge.address() as AddressInfo).port}`, tokenFile: path.join(dir, 'bridge.token'), onVersion: v => seen.push(v), onChange: () => { changed++; } });
  await app.ready();
});
afterEach(async () => { await app.close(); bridge.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const post = (url: string, payload?: unknown) => app.inject({ method: 'POST', url, ...(payload === undefined ? {} : { payload: payload as any }) });

describe('/api/claude/version and /api/claude/update', () => {
  it('version: what the helper reports, and the dashboard remembers it as the installed one', async () => {
    expect((await post('/api/claude/version')).json()).toEqual({ version: '2.1.341' });
    expect(seen).toEqual(['2.1.341']);
  });
  it('update: Claude Code\'s own output and the new version', async () => {
    const r = await post('/api/claude/update');
    expect(r.json()).toEqual({ ok: true, output: 'Successfully updated from 2.1.340 to version 2.1.341', version: '2.1.341' });
    expect(calls.map(c => c.url)).toEqual(['/claude/update']);
    expect(seen).toEqual(['2.1.341']);
  });
  it('a failed update says what Claude Code said; a version that is not N.N.N is not taken', async () => {
    answers['/claude/update'] = { code: 200, body: { ok: false, output: 'Error: permission denied', version: 'x; y' } };
    expect((await post('/api/claude/update')).json()).toEqual({ ok: false, output: 'Error: permission denied' });
    expect(seen).toEqual([]);
  });
  it('one already running → 409; no helper → 503; an old helper → 409 asking for a restart', async () => {
    answers['/claude/update'] = { code: 409, body: { error: 'an update of Claude Code is already running' } };
    expect((await post('/api/claude/update')).statusCode).toBe(409);
    delete answers['/claude/version'];
    const old = await post('/api/claude/version');
    expect(old.statusCode).toBe(409); expect(old.json().error).toMatch(/Restart the chat helper/);
    fs.rmSync(path.join(dir, 'bridge.token'));
    expect((await post('/api/claude/update')).statusCode).toBe(503);
  });
  it('only POST (it runs a command): a plain link cannot start an update', async () => {
    expect((await app.inject('/api/claude/update')).statusCode).toBe(404);
  });
});

describe('/api/sessions/:id/respawn', () => {
  it('asks the helper to restart that session, then the cards refresh', async () => {
    expect((await post(`/api/sessions/${SID}/respawn`)).json()).toEqual({ ok: true });
    expect(calls).toEqual([{ url: '/session/respawn', body: { sessionId: SID } }]);
    expect(changed).toBe(1);
  });
  it('a bad id never reaches the helper; its refusals come back (busy, terminal)', async () => {
    expect((await post('/api/sessions/..%2Fx/respawn')).statusCode).toBe(400);
    expect(calls).toEqual([]);
    answers['/session/respawn'] = { code: 409, body: { error: 'it is open in a terminal - type /exit there, then claude --resume', terminal: true } };
    const r = await post(`/api/sessions/${SID}/respawn`);
    expect(r.statusCode).toBe(409); expect(r.json()).toMatchObject({ terminal: true });
  });
});
