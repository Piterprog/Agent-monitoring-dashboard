import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { openDb, schemaVersion, SCHEMA_VERSION, MIGRATIONS } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import { Ingester, PARSER_VERSION } from '../src/ingest/ingester.js';
import { loadConfig } from '../src/config.js';
import { FALLBACK_PRICES } from '../src/ingest/pricing.js';
import { buildHttp } from '../src/api/http.js';
import { LiveState } from '../src/live/liveState.js';
import { Hub } from '../src/api/ws.js';
import type { FileCall } from '../src/ingest/fileChanges.js';

const NOW = Date.parse('2026-11-30T12:00:00Z');
const iso = (msAgo: number) => new Date(NOW - msAgo).toISOString();
const call = (o: Partial<FileCall> & { callId: string }): FileCall => ({ sessionId: 'S1', agentId: 'main', ts: NOW - 1000, path: '/w/a.ts', tool: 'Edit', kind: 'edit', diff: '-a\n+b', added: 1, removed: 1, ...o });

describe('file_changes table', () => {
  it('a migration adds it; a fresh database is at the latest version', () => {
    const db = openDb(':memory:');
    expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
    expect(MIGRATIONS.some(m => m.name === 'file changes')).toBe(true);
    const cols = (db.prepare('PRAGMA table_info(file_changes)').all() as { name: string }[]).map(c => c.name);
    expect(cols).toEqual(expect.arrayContaining(['session_id', 'call_id', 'agent_id', 'ts', 'path', 'tool', 'kind', 'status', 'reason', 'added', 'removed', 'diff', 'truncated']));
  });

  it('a database at the previous version is upgraded without losing rows', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'av-fc-'));
    const file = path.join(dir, 'db.sqlite');
    const prev = MIGRATIONS.slice(0, MIGRATIONS.findIndex(m => m.name === 'file changes')); // versions must stay contiguous
    const old = openDb(file, { migrations: prev, log: () => {} });
    old.prepare("INSERT INTO events (id, ts, session_id, agent_id, kind) VALUES ('e', 1, 'S', 'main', 'tool_call')").run();
    old.close();
    const db = openDb(file, { log: () => {} });
    expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
    expect((db.prepare('SELECT COUNT(*) AS n FROM events').get() as { n: number }).n).toBe(1);
    expect((db.prepare('SELECT COUNT(*) AS n FROM file_changes').get() as { n: number }).n).toBe(0);
    db.close(); fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('Repo file changes', () => {
  let repo: Repo;
  beforeEach(() => { repo = new Repo(openDb(':memory:')); });

  it('a call is pending until its result; the real patch replaces the input diff', () => {
    repo.applyFileChanges([call({ callId: 'c1' })], []);
    expect(repo.fileChanges(['S1'], '/w/a.ts')[0]).toMatchObject({ callId: 'c1', status: 'pending', diff: '-a\n+b' });
    repo.applyFileChanges([], [{ sessionId: 'S1', callId: 'c1', status: 'ok', patch: { diff: '@@ -3,1 +3,1 @@\n-a\n+b', added: 1, removed: 1 } }, { sessionId: 'S1', callId: 'other', status: 'ok' }]);
    expect(repo.fileChanges(['S1'], '/w/a.ts')[0]).toMatchObject({ status: 'ok', diff: '@@ -3,1 +3,1 @@\n-a\n+b', agentLabel: 'main' });
  });

  it('inserts are idempotent: reading the same call again does not duplicate it', () => {
    repo.applyFileChanges([call({ callId: 'c1' })], [{ sessionId: 'S1', callId: 'c1', status: 'ok' }]);
    repo.applyFileChanges([call({ callId: 'c1' })], [{ sessionId: 'S1', callId: 'c1', status: 'ok' }]);
    expect(repo.fileChanges(['S1'], '/w/a.ts')).toHaveLength(1);
  });

  it('a result kind only refines a Write', () => {
    repo.applyFileChanges([call({ callId: 'w', tool: 'Write', kind: 'write', path: '/w/n.md' }), call({ callId: 'e' })], [
      { sessionId: 'S1', callId: 'w', status: 'ok', kind: 'create' }, { sessionId: 'S1', callId: 'e', status: 'ok', kind: 'create' }]);
    expect(repo.fileChanges(['S1'], '/w/n.md')[0].kind).toBe('create');
    expect(repo.fileChanges(['S1'], '/w/a.ts')[0].kind).toBe('edit');
  });

  it('the file list sums succeeded changes per file, with agents and failures', () => {
    repo.upsertAgent('S1', { id: 'A1', parentId: 'main', type: 'general-purpose', description: 'Fix tests', task: '', startedAt: 1 });
    repo.applyFileChanges([
      call({ callId: '1', ts: 10, added: 2, removed: 1 }),
      call({ callId: '2', ts: 20, agentId: 'A1', added: 5, removed: 0 }),
      call({ callId: '3', ts: 30, added: 9, removed: 9 }),
      call({ callId: '4', ts: 5, path: '/w/b.ts', sessionId: 'BR' }),
    ], [{ sessionId: 'S1', callId: '1', status: 'ok' }, { sessionId: 'S1', callId: '2', status: 'ok' }, { sessionId: 'S1', callId: '3', status: 'denied', reason: 'no' }, { sessionId: 'BR', callId: '4', status: 'ok' }]);
    const r = repo.fileSummary(['S1', 'BR']);
    expect(r.total).toBe(4);
    expect(r.files[0]).toEqual({ path: '/w/a.ts', edits: 3, failed: 1, added: 7, removed: 1, agents: ['main', 'Fix tests'], lastTs: 30 });
    expect(r.files[1]).toMatchObject({ path: '/w/b.ts', edits: 1 });
    expect(repo.fileSummary(['S1'], 'A1').files).toEqual([expect.objectContaining({ path: '/w/a.ts', edits: 1, added: 5 })]);
    const list = repo.fileChanges(['S1'], '/w/a.ts');
    expect(list.map(c => c.callId)).toEqual(['1', '2', '3']);
    expect(list[1].agentLabel).toBe('Fix tests');
    expect(list[2]).toMatchObject({ status: 'denied', reason: 'no' });
  });

  it('removing a session drops its file changes; retention purges old ones', () => {
    repo.applyFileChanges([call({ callId: '1', ts: 10 }), call({ callId: '2', ts: 500 })], []);
    repo.purgeBefore(100);
    expect(repo.fileChanges(['S1'], '/w/a.ts').map(c => c.callId)).toEqual(['2']);
    repo.hideSession('S1', 1000);
    expect(repo.fileSummary(['S1']).total).toBe(0);
    // re-read after the removal: older changes stay gone, newer ones come back
    repo.applyFileChanges([call({ callId: '2', ts: 500 }), call({ callId: '3', ts: 2000 })], []);
    expect(repo.fileChanges(['S1'], '/w/a.ts').map(c => c.callId)).toEqual(['3']);
  });
});

describe('ingesting file changes', () => {
  let root: string, repo: Repo;
  const asst = (uuid: string, msAgo: number, content: unknown[]) => JSON.stringify({ type: 'assistant', uuid, timestamp: iso(msAgo), cwd: '/w', message: { id: uuid, model: 'claude-opus-5-5', content, usage: { input_tokens: 1, output_tokens: 1 } } });
  const res = (uuid: string, msAgo: number, id: string, extra: object = {}, isError = false, text = 'ok') => JSON.stringify({ type: 'user', uuid, timestamp: iso(msAgo), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: text, ...(isError ? { is_error: true } : {}) }] }, ...extra });
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'av-fci-'));
    const proj = path.join(root, 'projects', '-w');
    fs.mkdirSync(path.join(proj, 'S1', 'subagents'), { recursive: true });
    fs.mkdirSync(path.join(root, 'sessions'), { recursive: true });
    fs.writeFileSync(path.join(proj, 'S1.jsonl'), [
      JSON.stringify({ type: 'user', uuid: 'p', timestamp: iso(60_000), cwd: '/w', message: { role: 'user', content: 'fix it' } }),
      asst('a1', 50_000, [{ type: 'tool_use', id: 'e1', name: 'Edit', input: { file_path: '/w/a.ts', old_string: 'x', new_string: 'y' } }]),
      res('r1', 49_000, 'e1', { toolUseResult: { structuredPatch: [{ oldStart: 4, oldLines: 1, newStart: 4, newLines: 1, lines: ['-x', '+y'] }] } }),
      asst('a2', 40_000, [{ type: 'tool_use', id: 'e2', name: 'Write', input: { file_path: '/w/b.ts', content: 'secret=hunter2\n' } }]),
      res('r2', 39_000, 'e2', {}, true, "The user doesn't want to proceed with this tool use."),
    ].join('\n') + '\n');
    fs.writeFileSync(path.join(proj, 'S1', 'subagents', 'agent-A1.jsonl'), [
      asst('s1', 30_000, [{ type: 'tool_use', id: 'm1', name: 'MultiEdit', input: { file_path: '/w/a.ts', edits: [{ old_string: 'q', new_string: 'r' }] } }]),
      res('s2', 29_000, 'm1'),
    ].join('\n') + '\n');
    repo = new Repo(openDb(':memory:'));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('main and sub-agent edits are stored with their outcome, redacted', async () => {
    const ing = new Ingester({ ...loadConfig({ HOME: root }), claudeDir: root, claudeJson: path.join(root, 'none.json') }, repo, { prices: FALLBACK_PRICES, now: () => NOW });
    await ing.scanOnce();
    const s = repo.fileSummary(['S1']);
    expect(s.total).toBe(3);
    expect(s.files.find(f => f.path === '/w/a.ts')).toMatchObject({ edits: 2, added: 2, removed: 2 });
    const a = repo.fileChanges(['S1'], '/w/a.ts');
    expect(a[0]).toMatchObject({ agentId: 'main', status: 'ok', diff: '@@ -4,1 +4,1 @@\n-x\n+y' });
    expect(a[1]).toMatchObject({ agentId: 'A1', kind: 'multiedit', status: 'ok' });
    const b = repo.fileChanges(['S1'], '/w/b.ts')[0];
    expect(b).toMatchObject({ status: 'denied' });
    expect(b.diff).not.toContain('hunter2');
    // a re-index (parser version bump) reads everything again without duplicates
    repo.raw.prepare("UPDATE settings SET value = '0' WHERE key = 'parserVersion'").run();
    const ing2 = new Ingester({ ...loadConfig({ HOME: root }), claudeDir: root, claudeJson: path.join(root, 'none.json') }, repo, { prices: FALLBACK_PRICES, now: () => NOW });
    await ing2.scanOnce();
    expect(repo.fileSummary(['S1']).total).toBe(3);
    expect(repo.fileChanges(['S1'], '/w/a.ts')[0].status).toBe('ok');
  });

  it('PARSER_VERSION was bumped for file changes', () => { expect(PARSER_VERSION).toBeGreaterThanOrEqual(8); });
});

describe('GET /api/sessions/:id/files', () => {
  let app: FastifyInstance, repo: Repo;
  beforeEach(async () => {
    repo = new Repo(openDb(':memory:'));
    repo.upsertSession({ id: 'S1', name: 'n', cwd: '/w', branch: '', source: 'cli', startedAt: 1, lastEventAt: 2 });
    repo.upsertSession({ id: 'BR', name: 'n', cwd: '/w', branch: '', source: 'cli', startedAt: 3, lastEventAt: 4 });
    repo.setForkOf('BR', 'S1');
    repo.applyFileChanges([call({ callId: '1' }), call({ callId: '2', sessionId: 'BR', path: '/w/c.ts' })], [{ sessionId: 'S1', callId: '1', status: 'ok' }]);
    app = await buildHttp(loadConfig({ HOME: '/nowhere' }), { repo, live: new LiveState(600_000), hub: new Hub(), now: () => NOW });
  });
  afterEach(async () => { await app.close(); });

  it('lists the files of the whole conversation (chat branches included)', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/sessions/S1/files' });
    expect(r.statusCode).toBe(200);
    expect(r.json().files.map((f: { path: string }) => f.path).sort()).toEqual(['/w/a.ts', '/w/c.ts']);
    expect(r.json().total).toBe(2);
  });

  it('?path= gives that file\'s changes with diffs', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/sessions/S1/files?path=%2Fw%2Fa.ts' });
    expect(r.json().changes).toEqual([expect.objectContaining({ callId: '1', diff: '-a\n+b', status: 'ok' })]);
  });

  it('?call= gives the one change a tool call made (the chat shows it under the answer), in the whole conversation', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/sessions/S1/files?call=2' });
    expect(r.json()).toEqual({ change: expect.objectContaining({ callId: '2', path: '/w/c.ts' }) });
    expect((await app.inject({ method: 'GET', url: '/api/sessions/S1/files?call=zzz' })).json()).toEqual({ change: null });
  });

  it('400 on a bad id, 404 on an unknown session', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/sessions/..%2Fx/files' })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/sessions/NOPE/files' })).statusCode).toBe(404);
  });
});

describe('GET /api/sessions/:id/side', () => {
  let app: FastifyInstance, repo: Repo;
  beforeEach(async () => {
    repo = new Repo(openDb(':memory:'));
    repo.upsertSession({ id: 'S1', name: 'n', cwd: '/w', branch: '', source: 'cli', startedAt: 1, lastEventAt: 2 });
    repo.upsertSession({ id: 'BR', name: 'n', cwd: '/w', branch: '', source: 'cli', startedAt: 3, lastEventAt: 4 });
    repo.setForkOf('BR', 'S1');
    repo.insertEvents([
      { id: 'p', ts: 5, sessionId: 'S1', agentId: 'main', kind: 'tool_call', tool: 'ExitPlanMode', target: 'Plan', snippet: '# Plan' },
      { id: 'l', ts: 6, sessionId: 'BR', agentId: 'main', kind: 'narration', snippet: 'see https://example.com' },
    ]);
    app = await buildHttp(loadConfig({ HOME: '/nowhere' }), { repo, live: new LiveState(600_000), hub: new Hub(), now: () => NOW });
  });
  afterEach(async () => { await app.close(); });

  it('plans and links of the whole conversation (chat branches included); 400 / 404 on a bad or unknown id', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/sessions/S1/side' });
    expect(r.statusCode).toBe(200);
    expect(r.json().map((e: { id: string }) => e.id).sort()).toEqual(['l', 'p']);
    expect((await app.inject({ method: 'GET', url: '/api/sessions/..%2Fx/side' })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/sessions/NOPE/side' })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/sessions/S1/side?agent=..%2Fx' })).statusCode).toBe(400);
  });
  it('a fork of yours also gets the plan and links of the conversation it was forked from, even once that is archived', async () => {
    repo.upsertSession({ id: 'FK', name: 'n', cwd: '/w', branch: '', source: 'cli', startedAt: 7, lastEventAt: 9 });
    repo.setForkOf('FK', 'S1', true);
    repo.insertEvents([{ id: 'f', ts: 8, sessionId: 'FK', agentId: 'main', kind: 'prompt', target: 'go' }]);
    const ids = async () => (await app.inject({ method: 'GET', url: '/api/sessions/FK/side' })).json().map((e: { id: string }) => e.id).sort();
    expect(await ids()).toEqual(['l', 'p']);
    expect((await app.inject({ method: 'DELETE', url: '/api/sessions/S1' })).statusCode).toBe(200);
    expect(await ids()).toEqual(['l', 'p']);
  });
});
