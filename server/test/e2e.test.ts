import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { start } from '../src/index.js';
import { loadConfig } from '../src/config.js';

let stop: (() => Promise<void>) | undefined;
afterEach(async () => { await stop?.(); stop = undefined; });

const line = (o: object) => JSON.stringify(o) + '\n';

describe('end to end', () => {
  it('serves a live snapshot and pushes a sub-agent spawn over WebSocket', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'av-e2e-'));
    const proj = path.join(root, 'projects', '-w-demo');
    fs.mkdirSync(path.join(root, 'sessions'), { recursive: true });
    fs.mkdirSync(proj, { recursive: true });
    const now = Date.now();
    fs.writeFileSync(path.join(root, 'sessions', '42.json'), JSON.stringify({ pid: 42, sessionId: 'E1', cwd: '/w/demo', name: 'Demo', status: 'busy', startedAt: now - 60_000, updatedAt: now }));
    const f = path.join(proj, 'E1.jsonl');
    fs.writeFileSync(f, line({ type: 'user', uuid: 'u1', timestamp: new Date(now - 5000).toISOString(), cwd: '/w/demo', message: { role: 'user', content: 'hello' } }));

    const cfg = { ...loadConfig({ HOME: root }), claudeDir: root, claudeJson: path.join(root, 'none.json'), dataDir: path.join(root, 'data'), port: 0, pollMs: 200 };
    const srv = await start(cfg);
    stop = srv.stop;
    const live = await (await fetch(`${srv.address}/api/live`)).json();
    expect(live.sessions.map((s: { name: string }) => s.name)).toContain('Demo');

    const ws = new WebSocket(`${srv.address.replace('http', 'ws')}/ws`);
    const got = new Promise<string[]>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('no spawn event within 3s')), 3000);
      ws.on('message', d => {
        const m = JSON.parse(String(d));
        if (m.type === 'events' && m.data.some((e: { kind: string }) => e.kind === 'agent_spawn')) { clearTimeout(t); resolve(m.data.map((e: { kind: string }) => e.kind)); }
      });
    });
    await new Promise(r => ws.on('open', r));
    fs.appendFileSync(f, line({ type: 'assistant', uuid: 'a1', timestamp: new Date().toISOString(), requestId: 'r1', cwd: '/w/demo', message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'toolu_X', name: 'Agent', input: { description: 'Explore code' } }], usage: { input_tokens: 1, output_tokens: 2 } } }));
    expect(await got).toContain('agent_spawn');
    ws.close();
  });
});
