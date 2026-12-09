// Cloud sessions the dashboard started (claude --cloud): kept in its own DB, followed up through the chat helper
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import Fastify, { type FastifyInstance } from 'fastify';
import { openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import { registerCloud } from '../src/api/cloud.js';

const ID = 'session_01TestCloudSession000';
let dir: string, app: FastifyInstance, repo: Repo, bridge: http.Server, calls: { url: string; body: any }[], answer: { code: number; body: any };

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'av-cloud-'));
  calls = []; answer = { code: 200, body: { id: ID, url: `https://claude.ai/code/${ID}`, title: 'Fix the login test' } };
  bridge = http.createServer((req, res) => {
    let s = ''; req.on('data', d => s += d).on('end', () => {
      calls.push({ url: req.url!, body: s ? JSON.parse(s) : null, auth: req.headers.authorization } as any);
      res.writeHead(answer.code, { 'content-type': 'application/json' }); res.end(JSON.stringify(answer.body));
    });
  });
  await new Promise<void>(r => bridge.listen(0, '127.0.0.1', r));
  fs.writeFileSync(path.join(dir, 'bridge.token'), 'TT\n');
  repo = new Repo(openDb(path.join(dir, 'db.sqlite'), { log: () => {} }));
  app = Fastify();
  registerCloud(app, { repo, now: () => 1000, bridgeUrl: `http://127.0.0.1:${(bridge.address() as AddressInfo).port}`, tokenFile: path.join(dir, 'bridge.token') });
  await app.ready();
});
afterEach(async () => { await app.close(); bridge.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const post = (url: string, payload: unknown) => app.inject({ method: 'POST', url, payload: payload as any });

describe('/api/cloud', () => {
  it('start: through the helper, then on the list (newest first) with its folder and task', async () => {
    const r = await post('/api/cloud', { cwd: '/home/u/proj', task: 'Fix the login test', model: 'haiku' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ id: ID, url: `https://claude.ai/code/${ID}`, title: 'Fix the login test', cwd: '/home/u/proj', createdAt: 1000 });
    expect(calls[0]).toMatchObject({ url: '/cloud/start', body: { cwd: '/home/u/proj', task: 'Fix the login test', model: 'haiku' }, auth: 'Bearer TT' });
    expect((await app.inject('/api/cloud')).json().sessions.map((s: any) => s.id)).toEqual([ID]);
  });
  it('a task or title holding a secret is stored masked', async () => {
    answer.body.title = 'use sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
    await post('/api/cloud', { cwd: '/p', task: 'token ghp_SECRETTOKENabcdefghijklmnopqrstuvwxyz0123 here' });
    const s = (await app.inject('/api/cloud')).json().sessions[0];
    expect(JSON.stringify(s)).not.toMatch(/ghp_SECRET|sk-ant-api03-AAAA/);
  });
  it('refused before the helper: a bad folder or task; a link that is not Claude Code\'s is never stored', async () => {
    for (const b of [{ cwd: 'rel', task: 'x' }, { cwd: '/p', task: '' }, { cwd: '/p', task: '-x' }, { cwd: '/p', task: 'x', model: 'a b' }])
      expect((await post('/api/cloud', b)).statusCode).toBe(400);
    expect(calls).toEqual([]);
    answer.body.url = 'https://evil.example/code/' + ID;
    expect((await post('/api/cloud', { cwd: '/p', task: 'x' })).statusCode).toBe(502);
    expect((await app.inject('/api/cloud')).json().sessions).toEqual([]);
  });
  it('the helper\'s error comes back as it is; an old helper (404) asks for a restart; no helper → 503', async () => {
    answer = { code: 502, body: { error: 'Error: Branch is not on GitHub' } };
    expect((await post('/api/cloud', { cwd: '/p', task: 'x' })).json()).toEqual({ error: 'Error: Branch is not on GitHub' });
    answer = { code: 404, body: { error: 'not found' } };
    expect((await post('/api/cloud', { cwd: '/p', task: 'x' })).json().error).toMatch(/Restart the chat helper/);
    fs.rmSync(path.join(dir, 'bridge.token'));
    expect((await post('/api/cloud', { cwd: '/p', task: 'x' })).statusCode).toBe(503);
  });
  it('a follow-up: only to one on the list, from its folder; stamps the time', async () => {
    await post('/api/cloud', { cwd: '/home/u/proj', task: 'x' });
    answer = { code: 200, body: { ok: true } };
    expect((await post(`/api/cloud/${ID}/message`, { message: 'also the docs' })).statusCode).toBe(200);
    expect(calls[1]).toMatchObject({ url: '/cloud/message', body: { id: ID, message: 'also the docs', cwd: '/home/u/proj' } });
    expect((await app.inject('/api/cloud')).json().sessions[0].lastMessageAt).toBe(1000);
    expect((await post('/api/cloud/session_01SomeoneElses0000/message', { message: 'x' })).statusCode).toBe(404);
    expect((await post(`/api/cloud/${ID}/message`, { message: ' ' })).statusCode).toBe(400);
  });
  it('remove from the list only (the cloud session stays at claude.ai)', async () => {
    await post('/api/cloud', { cwd: '/p', task: 'x' });
    expect((await app.inject({ method: 'DELETE', url: `/api/cloud/${ID}` })).statusCode).toBe(200);
    expect((await app.inject('/api/cloud')).json().sessions).toEqual([]);
    expect((await app.inject({ method: 'DELETE', url: `/api/cloud/${ID}` })).statusCode).toBe(404);
    expect(calls.length).toBe(1);
  });
});
