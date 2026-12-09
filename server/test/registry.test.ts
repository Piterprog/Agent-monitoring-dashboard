import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readRegistry } from '../src/ingest/registry.js';
import { readSubagentMeta } from '../src/ingest/subagentMeta.js';

const NOW = 1_800_000_000_000;
const STALE = 600_000;
let dir: string;
const put = (pid: number, status: string, agoMs: number, extra: object = {}) =>
  fs.writeFileSync(path.join(dir, `${pid}.json`), JSON.stringify({ pid, sessionId: `S${pid}`, cwd: '/w', name: `n${pid}`, kind: 'interactive', status, startedAt: NOW - 3_600_000, updatedAt: NOW - agoMs, ...extra }));

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'av-reg-')); });

describe('readRegistry', () => {
  it('maps status and staleness', async () => {
    put(1, 'busy', 60_000);
    put(2, 'busy', 11 * 60_000);
    put(3, 'waiting', 11 * 60_000);
    put(4, 'idle', 2 * 3_600_000);
    put(5, 'weird', 1000);
    put(6, 'waiting', 5_000);
    fs.writeFileSync(path.join(dir, '7.json'), '{broken');
    fs.writeFileSync(path.join(dir, '8.key'), 'x');
    const r = await readRegistry(dir, NOW, STALE);
    const st = Object.fromEntries(r.map(e => [e.pid, e.status]));
    expect(st).toEqual({ 1: 'running', 2: 'stale', 3: 'waiting', 4: 'idle', 5: 'idle', 6: 'waiting' });
    expect(r.find(e => e.pid === 1)).toMatchObject({ sessionId: 'S1', cwd: '/w', name: 'n1', kind: 'interactive', updatedAt: NOW - 60_000 });
  });

  it('keeps the Claude Code version of each process, only in its N.N.N form', async () => {
    put(1, 'idle', 1000, { version: '2.1.337' });
    put(2, 'idle', 1000, { version: '2.1.337; rm -rf /' });
    put(3, 'idle', 1000, { version: 2 });
    const r = await readRegistry(dir, NOW, STALE);
    expect(r.find(e => e.pid === 1)?.version).toBe('2.1.337');
    for (const pid of [2, 3]) expect(r.find(e => e.pid === pid)).not.toHaveProperty('version');
  });

  it('Remote Control: keeps bridgeSessionId only in the session_<id> form Claude Code writes', async () => {
    put(1, 'idle', 1000, { bridgeSessionId: 'session_01TestRemoteSession0000' });
    put(2, 'idle', 1000, { bridgeSessionId: 'cse_01TestRemoteSession0000' });
    put(3, 'idle', 1000, { bridgeSessionId: 'session_../../x' });
    put(4, 'idle', 1000, { bridgeSessionId: 42 });
    put(5, 'idle', 1000, { bridgeSessionId: 'https://evil.example/session_01TestRemoteSess' });
    const r = await readRegistry(dir, NOW, STALE);
    expect(r.find(e => e.pid === 1)?.bridgeSessionId).toBe('session_01TestRemoteSession0000');
    for (const pid of [2, 3, 4, 5]) expect(r.find(e => e.pid === pid)).not.toHaveProperty('bridgeSessionId');
  });

  it('missing dir → empty', async () => {
    expect(await readRegistry(path.join(dir, 'nope'), NOW, STALE)).toEqual([]);
  });
});

describe('readSubagentMeta', () => {
  it('parses real meta shape', async () => {
    const f = path.join(dir, 'agent-a3b385dca4f361af2.meta.json');
    fs.writeFileSync(f, JSON.stringify({ agentType: 'general-purpose', description: 'Research', toolUseId: 'toolu_01W', spawnDepth: 1, finished: true, model: 'claude-opus-5-5' }));
    expect(await readSubagentMeta(f)).toEqual({ agentId: 'a3b385dca4f361af2', type: 'general-purpose', description: 'Research', toolUseId: 'toolu_01W', spawnDepth: 1, finished: true, model: 'claude-opus-5-5' });
  });
  it('missing finished → false; broken → null', async () => {
    const f = path.join(dir, 'agent-x.meta.json');
    fs.writeFileSync(f, JSON.stringify({ agentType: 'Explore' }));
    expect(await readSubagentMeta(f)).toMatchObject({ agentId: 'x', type: 'Explore', description: '', finished: false });
    fs.writeFileSync(f, '{');
    expect(await readSubagentMeta(f)).toBeNull();
  });

  it('keeps waitingFor; waiting never turns stale just because time passed', async () => {
    put(9, 'waiting', 5 * 86_400_000, { waitingFor: 'dialog open', kind: 'bg' });
    const e = (await readRegistry(dir, NOW, STALE)).find(x => x.pid === 9)!;
    expect(e).toMatchObject({ status: 'waiting', waitingFor: 'dialog open', kind: 'bg' });
  });
});
