import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Ingester } from '../src/ingest/ingester.js';
import { parseLine } from '../src/ingest/transcript.js';
import { openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import { loadConfig } from '../src/config.js';
import { FALLBACK_PRICES } from '../src/ingest/pricing.js';

const NOW = Date.parse('2026-11-30T12:00:00Z');
const ts = (min: number) => new Date(NOW - min * 60_000).toISOString();
const ctx = { sessionId: 'S1', agentId: 'main' };
const user = (uuid: string, min: number, text: string) => JSON.stringify({ type: 'user', uuid, timestamp: ts(min), cwd: '/w/p', message: { role: 'user', content: text } });
const asst = (uuid: string, min: number, content: unknown[], extra: object = {}) => JSON.stringify({ type: 'assistant', uuid, timestamp: ts(min), requestId: 'r' + uuid, cwd: '/w/p',
  message: { id: 'm' + uuid, model: 'claude-opus-5-5', content, usage: { input_tokens: 1, output_tokens: 2 } }, ...extra });

let root: string, proj: string, repo: Repo, ing: Ingester;
const write = (rel: string, lines: string[]) => { const f = path.join(proj, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, lines.map(l => l + '\n').join('')); return f; };

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'av-rob-'));
  proj = path.join(root, 'projects', '-w-p');
  fs.mkdirSync(path.join(root, 'sessions'), { recursive: true });
  fs.mkdirSync(proj, { recursive: true });
  const cfg = { ...loadConfig({ HOME: root }), claudeDir: root, claudeJson: path.join(root, 'none.json') };
  repo = new Repo(openDb(':memory:'));
  ing = new Ingester(cfg, repo, { prices: FALLBACK_PRICES, now: () => NOW });
});

describe('parseLine classification', () => {
  it('invalid JSON and non-objects are marked invalid', () => {
    expect(parseLine('{"type":', ctx).invalid).toBe(true);
    expect(parseLine('42', ctx).invalid).toBe(true);
    expect(parseLine('null', ctx).invalid).toBe(true);
    expect(parseLine('[1]', ctx).invalid).toBe(true);
  });

  it('known housekeeping types are not unknown; new types are', () => {
    for (const t of ['attachment', 'api-request', 'file-history-snapshot', 'last-prompt', 'queue-operation', 'session-owner', 'summary']) {
      expect(parseLine(JSON.stringify({ type: t, sessionId: 'S1' }), ctx).unknownType).toBeUndefined();
    }
    expect(parseLine(JSON.stringify({ type: 'brand-new', sessionId: 'S1' }), ctx).unknownType).toBe('brand-new');
    expect(parseLine(JSON.stringify({ sessionId: 'S1' }), ctx).unknownType).toBe('(no type)');
    expect(parseLine(JSON.stringify({ type: 'x'.repeat(200) }), ctx).unknownType).toBe('(other)');
    expect(parseLine(JSON.stringify({ type: 'assistant', uuid: 'u' }), ctx).unknownType).toBe('assistant (shape)');
    expect(parseLine(JSON.stringify({ type: 'user', uuid: 'u' }), ctx).unknownType).toBe('user (shape)');
  });

  it('values of the wrong type never reach the DB as objects or NaN', () => {
    const r = parseLine(JSON.stringify({ type: 'assistant', uuid: 'u1', timestamp: ts(1), requestId: 'q', message: { id: 'm', model: 'claude-opus-5-5',
      content: [{ type: 'tool_use', id: 't', name: 'Read', input: { file_path: { nested: true } } }, null, 7, { type: 'text', text: 5 }],
      usage: { input_tokens: 'many', output_tokens: { x: 1 }, cache_read_input_tokens: -3 } } }), ctx);
    expect(r.events).toHaveLength(1);
    expect(r.events[0].target).toBeUndefined();
    expect(r.usage).toMatchObject({ input: 0, output: 0, cacheRead: 0 });
  });

  it('lines without a uuid still get distinct, stable event ids', () => {
    const a = JSON.stringify({ type: 'user', timestamp: ts(1), message: { role: 'user', content: 'first' } });
    const b = JSON.stringify({ type: 'user', timestamp: ts(1), message: { role: 'user', content: 'second' } });
    const ia = parseLine(a, ctx).events[0].id, ib = parseLine(b, ctx).events[0].id;
    expect(ia).not.toBe(ib);
    expect(parseLine(a, ctx).events[0].id).toBe(ia);
    expect(ia).not.toContain('undefined');
  });
});

describe('ingester robustness', () => {
  it('a malformed line does not stop the rest of the file', async () => {
    write('S1.jsonl', [user('p1', 30, 'hello'), '{"broken', 'garbage line', JSON.stringify({ type: 'future-thing', a: 1 }), asst('a1', 29, [{ type: 'text', text: 'reply' }])]);
    await ing.scanOnce();
    const kinds = (repo.raw.prepare('SELECT kind FROM events ORDER BY ts').all() as { kind: string }[]).map(r => r.kind);
    expect(kinds).toEqual(['prompt', 'narration']);
    expect(ing.status().ingest).toMatchObject({ files: 1, lines: 5, skipped: 2, unknown: 1, unknownTypes: { 'future-thing': 1 } });
  });

  it('a value SQLite cannot bind does not block the whole scan', async () => {
    write('S1.jsonl', [user('p1', 30, 'hello'), asst('a1', 29, [{ type: 'tool_use', id: 't', name: 'Read', input: { file_path: ['a', 'b'] } }])]);
    write('S2.jsonl', [user('p2', 30, 'other session')]);
    await ing.scanOnce();
    expect(repo.listSessions({ limit: 10 }).map(s => s.id).sort()).toEqual(['S1', 'S2']);
  });

  it('an unreadable file (a directory named *.jsonl) is counted and the other files are still read', async () => {
    fs.mkdirSync(path.join(proj, 'BAD.jsonl'));
    write('S1.jsonl', [user('p1', 30, 'hello')]);
    await ing.scanOnce();
    expect(repo.listSessions({ limit: 10 }).map(s => s.id)).toEqual(['S1']);
    expect(ing.status().ingest.fileErrors).toBe(1);
  });

  it('a very long line (several MB) is read whole', async () => {
    const big = 'x'.repeat(12 * 1024 * 1024);
    write('S1.jsonl', [user('p1', 30, 'hello'), JSON.stringify({ type: 'user', uuid: 'r1', timestamp: ts(29), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: big }] } }), asst('a1', 28, [{ type: 'text', text: 'after the long line' }])]);
    await ing.scanOnce();
    const kinds = (repo.raw.prepare('SELECT kind FROM events ORDER BY ts').all() as { kind: string }[]).map(r => r.kind);
    expect(kinds).toEqual(['prompt', 'tool_result', 'narration']);
    expect(ing.status().ingest.skipped).toBe(0);
  });

  it('formatWarning when more than 20% of recent lines are unrecognised', async () => {
    const lines = [user('p1', 30, 'hello')];
    for (let i = 0; i < 60; i++) lines.push(JSON.stringify({ type: 'new-format-line', n: i }));
    for (let i = 0; i < 40; i++) lines.push(asst('a' + i, 29, [{ type: 'text', text: 't' + i }]));
    write('S1.jsonl', lines);
    await ing.scanOnce();
    const s = ing.status().ingest;
    expect(s.formatWarning).toBe(true);
    expect(s.unknownTypes).toEqual({ 'new-format-line': 60 });
  });

  it('no formatWarning on a handful of odd lines', async () => {
    write('S1.jsonl', [user('p1', 30, 'hello'), JSON.stringify({ type: 'odd' })]);
    await ing.scanOnce();
    expect(ing.status().ingest.formatWarning).toBe(false);
  });

  it('unknownTypes lists the top 10 only', async () => {
    const lines = [user('p1', 30, 'hello')];
    for (let t = 0; t < 14; t++) for (let i = 0; i <= t; i++) lines.push(JSON.stringify({ type: `kind-${t}` }));
    write('S1.jsonl', lines);
    await ing.scanOnce();
    const u = ing.status().ingest.unknownTypes;
    expect(Object.keys(u)).toHaveLength(10);
    expect(u['kind-13']).toBe(14);
    expect(u['kind-0']).toBeUndefined();
  });
});

describe('first-index progress', () => {
  it('reports files and bytes done/total during and after the first scan', async () => {
    for (let i = 0; i < 5; i++) write(`S${i}.jsonl`, [user('p' + i, 30, 'hello ' + i), asst('a' + i, 29, [{ type: 'text', text: 'reply' }])]);
    const seen: { done: number; total: number; running: boolean }[] = [];
    ing.on('progress', () => { const x = ing.status().index; seen.push({ done: x.done, total: x.total, running: x.running }); });
    expect(ing.status().index).toMatchObject({ running: false, done: 0, total: 0 });
    await ing.scanOnce();
    const idx = ing.status().index;
    const bytes = fs.readdirSync(proj).reduce((t, f) => t + fs.statSync(path.join(proj, f)).size, 0);
    expect(idx).toMatchObject({ running: false, done: 5, total: 5, bytesDone: bytes, bytesTotal: bytes });
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.some(s => s.running && s.done < s.total)).toBe(true);
  });

  it('later small scans do not report a running index', async () => {
    write('S1.jsonl', [user('p1', 30, 'hello')]);
    await ing.scanOnce();
    fs.appendFileSync(path.join(proj, 'S1.jsonl'), user('p2', 20, 'more') + '\n');
    let sawRunning = false;
    ing.on('progress', () => { if (ing.status().index.running) sawRunning = true; });
    await ing.scanOnce();
    expect(sawRunning).toBe(false);
  });

  it('commits in batches: data of finished files is in the DB before the scan ends', async () => {
    for (let i = 0; i < 3; i++) write(`S${i}.jsonl`, [user('p' + i, 30, 'x'.repeat(200))]);
    const small = new Ingester({ ...loadConfig({ HOME: root }), claudeDir: root, claudeJson: path.join(root, 'none.json') }, repo, { prices: FALLBACK_PRICES, now: () => NOW, batchBytes: 1 });
    const counts: number[] = [];
    small.on('progress', () => counts.push((repo.raw.prepare('SELECT COUNT(*) AS n FROM events').get() as { n: number }).n));
    await small.scanOnce();
    expect(counts.some(n => n > 0 && n < 3)).toBe(true);
  });
});

describe('/api/health', () => {
  it('reports ingest counts and index progress of the running ingester', async () => {
    const { buildHttp } = await import('../src/api/http.js');
    const { LiveState } = await import('../src/live/liveState.js');
    const { Hub } = await import('../src/api/ws.js');
    const { provideIngestStatus } = await import('../src/ingest/ingestStats.js');
    write('S1.jsonl', [user('p1', 30, 'hello'), '{"broken', JSON.stringify({ type: 'future-thing' })]);
    await ing.scanOnce();
    const app = await buildHttp(loadConfig({ HOME: '/nowhere' }), { repo, live: new LiveState(600_000), hub: new Hub(), now: () => NOW });
    try {
      provideIngestStatus(null);
      expect((await app.inject({ method: 'GET', url: '/api/health' })).json()).toMatchObject({ ingest: { files: 0, formatWarning: false }, index: { running: false, total: 0 } });
      provideIngestStatus(() => ing.status());
      const h = (await app.inject({ method: 'GET', url: '/api/health' })).json();
      expect(h.ingest).toMatchObject({ files: 1, lines: 3, skipped: 1, unknown: 1, unknownTypes: { 'future-thing': 1 }, fileErrors: 0, formatWarning: false });
      expect(h.index).toMatchObject({ running: false, done: 1, total: 1 });
    } finally { provideIngestStatus(null); await app.close(); }
  });
});
