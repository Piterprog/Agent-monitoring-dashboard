import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { AvEvent } from '@av/shared';
import type { FastifyInstance } from 'fastify';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, MIGRATIONS } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import { parseSearchQuery, MAX_QUERY_LEN } from '../src/search/query.js';
import { snippetHtml, MARK_OPEN as O, MARK_CLOSE as C } from '../src/search/snippet.js';
import { backfillSearchStep, searchBackfillPending, searchConversations, startSearchBackfill } from '../src/search/searchIndex.js';
import { buildHttp } from '../src/api/http.js';
import { LiveState } from '../src/live/liveState.js';
import { Hub } from '../src/api/ws.js';
import { loadConfig } from '../src/config.js';

const NOW = Date.now();
const ev = (id: string, ts: number, p: Partial<AvEvent> = {}): AvEvent => ({ id, ts, sessionId: 'S1', agentId: 'main', kind: 'narration', ...p });
const q = (s: string) => { const p = parseSearchQuery(s); if ('error' in p) throw new Error(p.error); return p; };
const ids = (repo: Repo, s: string, o: Partial<Parameters<typeof searchConversations>[1]> = {}) =>
  searchConversations(repo.raw, { query: q(s), limit: 50, ...o }).hits.map(h => h.eventId ?? `task:${h.agentId}`);
const docCount = (repo: Repo) => (repo.raw.prepare('SELECT (SELECT COUNT(*) FROM search_docs) AS d, (SELECT COUNT(*) FROM search_fts) AS f').get() as { d: number; f: number });

describe('parseSearchQuery', () => {
  it('quotes every word so FTS5 operators are plain text, ANDs the terms', () => {
    expect(q('nginx reload')).toEqual({ match: '"nginx" "reload"', terms: ['nginx', 'reload'] });
    expect(q('foo OR bar NOT baz').match).toBe('"foo" "OR" "bar" "NOT" "baz"');
    expect(q('a:b -c (d)').match).toBe('"a:b" "-c" "(d)"');
  });
  it('keeps quoted phrases and prefix*', () => {
    expect(q('"exact phrase" deplo*')).toEqual({ match: '"exact phrase" "deplo"*', terms: ['exact phrase', 'deplo'] });
    expect(q('"phrase pre"*').match).toBe('"phrase pre"*');
    expect(q('say "unterminated').match).toBe('"say" "unterminated"');
  });
  it('doubles quotes inside a word', () => {
    expect(q('it"s').match).toBe('"it""s"');
  });
  it('refuses empty, punctuation-only, overly long or too many terms', () => {
    expect(parseSearchQuery('   ')).toHaveProperty('error');
    expect(parseSearchQuery('*** "" -')).toHaveProperty('error');
    expect(parseSearchQuery('x'.repeat(MAX_QUERY_LEN + 1))).toHaveProperty('error');
    expect(parseSearchQuery(Array.from({ length: 13 }, (_, i) => `w${i}`).join(' '))).toHaveProperty('error');
    expect(q('grüße welt').terms).toEqual(['grüße', 'welt']);
  });
});

describe('snippetHtml', () => {
  it('escapes first, then marks the matches', () => {
    expect(snippetHtml(`<b>x</b> & ${O}nginx${C} "y"`)).toBe('&lt;b&gt;x&lt;/b&gt; &amp; <mark>nginx</mark> &quot;y&quot;');
  });
  it('a match that is itself markup stays escaped inside <mark>', () => {
    expect(snippetHtml(`${O}<script>${C}`)).toBe('<mark>&lt;script&gt;</mark>');
  });
  it('drops stray markers so a tag is never left open, and collapses whitespace', () => {
    expect(snippetHtml(`a ${O}b\n\n c ${O}d${C} e${C}`)).toBe('a b c <mark>d</mark> e');
  });
});

describe('search index', () => {
  let repo: Repo;
  beforeEach(() => {
    repo = new Repo(openDb(':memory:'));
    repo.upsertSession({ id: 'S1', name: 'Fix the nginx config', cwd: '/w', branch: 'main', source: 'cli', startedAt: NOW - 10_000, lastEventAt: NOW });
  });

  it('indexes prompts, answers, tool targets and errors as they are inserted', () => {
    repo.insertEvents([
      ev('p1', NOW - 5000, { kind: 'prompt', target: 'please reload nginx on staging' }),
      ev('n1', NOW - 4000, { snippet: 'I reloaded **nginx** and it is healthy.' }),
      ev('t1', NOW - 3000, { kind: 'tool_call', tool: 'Bash', target: 'sudo systemctl reload nginx' }),
      ev('r1', NOW - 2000, { kind: 'tool_result', ok: false, snippet: 'nginx: [emerg] unknown directive' }),
      ev('r2', NOW - 1000, { kind: 'tool_result', ok: true }),
      ev('d1', NOW - 900, { kind: 'agent_done', tool: 'Done', target: 'nginx review' }),
    ]);
    expect(new Set(ids(repo, 'nginx'))).toEqual(new Set(['p1', 'n1', 't1', 'r1']));
    expect(docCount(repo)).toEqual({ d: 4, f: 4 });
  });

  it('leaves out prompts Claude Code wrote itself', () => {
    repo.insertEvents([
      ev('s1', NOW - 5000, { kind: 'prompt', target: 'This session is being continued from a previous conversation that ran out of context. nginx' }),
      ev('s2', NOW - 4000, { kind: 'prompt', target: '[Request interrupted by user for tool use]' }),
    ]);
    expect(ids(repo, 'nginx')).toEqual([]);
    expect(docCount(repo).d).toBe(0);
  });

  it('follows an update (re-parsed event) and a delete', () => {
    repo.insertEvents([ev('n1', NOW - 4000, { snippet: 'first draft about kafka' })]);
    expect(ids(repo, 'kafka')).toEqual(['n1']);
    repo.insertEvents([ev('n1', NOW - 4000, { snippet: 'rewritten about rabbitmq' })]); // same id = update
    expect(ids(repo, 'kafka')).toEqual([]);
    expect(ids(repo, 'rabbitmq')).toEqual(['n1']);
    expect(docCount(repo)).toEqual({ d: 1, f: 1 });
    repo.raw.prepare('DELETE FROM events WHERE id = ?').run('n1');
    expect(ids(repo, 'rabbitmq')).toEqual([]);
    expect(docCount(repo)).toEqual({ d: 0, f: 0 });
  });

  it('indexes sub-agent tasks and points at the sub-agent\'s first event', () => {
    repo.upsertAgent('S1', { id: 'ag1', parentId: 'main', type: 'Explore', description: 'Audit configs', task: 'Find every terraform module that pins the provider', startedAt: NOW - 3000 });
    repo.insertEvents([ev('x1', NOW - 2900, { agentId: 'ag1', kind: 'tool_call', tool: 'Grep', target: 'required_providers' }), ev('x2', NOW - 2800, { agentId: 'ag1', kind: 'tool_call', tool: 'Read', target: 'main.tf' })]);
    const hits = searchConversations(repo.raw, { query: q('terraform'), limit: 10 }).hits;
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ kind: 'agent_task', agentId: 'ag1', agentName: 'Audit configs', eventId: 'x1', sessionId: 'S1', sessionName: 'Fix the nginx config' });
    repo.upsertAgent('S1', { id: 'ag1', parentId: 'main', type: 'Explore', description: 'Audit configs', task: 'Look at helm charts instead', startedAt: NOW - 3000 });
    expect(ids(repo, 'terraform')).toEqual([]);
    expect(ids(repo, 'helm')).toEqual(['x1']);
  });

  it('hiding a session removes its hits; the retention purge too', () => {
    repo.upsertSession({ id: 'S2', name: 'other', cwd: '/w', branch: 'main', source: 'cli', startedAt: NOW - 100 * 86_400_000, lastEventAt: NOW - 90 * 86_400_000 });
    repo.insertEvents([ev('a', NOW - 1000, { snippet: 'deploy the gateway' }), ev('old', NOW - 90 * 86_400_000, { sessionId: 'S2', snippet: 'deploy the gateway long ago' })]);
    expect(new Set(ids(repo, 'gateway'))).toEqual(new Set(['a', 'old']));
    expect(ids(repo, 'gateway', { since: NOW - 30 * 86_400_000 })).toEqual(['a']);
    repo.purgeBefore(NOW - 30 * 86_400_000);
    expect(ids(repo, 'gateway')).toEqual(['a']);
    repo.hideSession('S1', NOW);
    expect(ids(repo, 'gateway')).toEqual([]);
    expect(docCount(repo)).toEqual({ d: 0, f: 0 });
  });

  it('a hidden session\'s rows that somehow remain still do not show', () => {
    repo.insertEvents([ev('a', NOW - 1000, { snippet: 'secretless words' })]);
    repo.raw.prepare('INSERT INTO hidden_sessions (id, hidden_at) VALUES (?, ?)').run('S1', NOW);
    expect(ids(repo, 'secretless')).toEqual([]);
  });

  it('ranks by bm25, supports phrases and prefixes, highlights the snippet', () => {
    repo.insertEvents([
      ev('weak', NOW - 3000, { snippet: 'a long answer that mentions postgres once among many many other words about the deployment pipeline and caching layers' }),
      ev('strong', NOW - 1000, { snippet: 'postgres postgres replication' }),
      ev('phrase', NOW - 2000, { snippet: 'set up streaming replication for <db> & co' }),
    ]);
    expect(ids(repo, 'postgres')).toEqual(['strong', 'weak']);
    expect(ids(repo, '"streaming replication"')).toEqual(['phrase']);
    expect(ids(repo, '"replication streaming"')).toEqual([]);
    expect(new Set(ids(repo, 'replic*'))).toEqual(new Set(['strong', 'phrase']));
    const h = searchConversations(repo.raw, { query: q('streaming'), limit: 5 }).hits[0]!;
    expect(h.snippet).toBe('set up <mark>streaming</mark> replication for &lt;db&gt; &amp; co');
  });

  it('finds words regardless of case and diacritics, in any script', () => {
    repo.insertEvents([ev('ru', NOW - 1000, { snippet: 'Überprüfe Café und NGINX' })]);
    expect(ids(repo, 'überprüfe')).toEqual(['ru']);
    expect(ids(repo, 'cafe')).toEqual(['ru']);
    expect(ids(repo, 'nginx')).toEqual(['ru']);
  });

  it('recent order pages with a (ts, id) cursor without gaps or repeats', () => {
    repo.insertEvents(Array.from({ length: 7 }, (_, i) => ev(`e${i}`, NOW - 1000 - Math.floor(i / 2), { snippet: `kubectl rollout ${i}` })));
    const seen: string[] = [];
    let page = searchConversations(repo.raw, { query: q('kubectl'), limit: 3, order: 'recent' });
    seen.push(...page.hits.map(h => h.eventId!));
    while (page.more) {
      page = searchConversations(repo.raw, { query: q('kubectl'), limit: 3, order: 'recent', before: page.next!.before, beforeId: page.next!.beforeId });
      seen.push(...page.hits.map(h => h.eventId!));
    }
    expect(seen).toHaveLength(7);
    expect(new Set(seen).size).toBe(7);
    const ts = seen.map(id => Number(repo.raw.prepare('SELECT ts FROM events WHERE id = ?').get(id)!.ts));
    expect([...ts].sort((a, b) => b - a)).toEqual(ts);
  });

  it('folds a dashboard chat copy into its original conversation', () => {
    repo.upsertSession({ id: 'COPY', name: 'copy', cwd: '/w', branch: 'main', source: 'cli', startedAt: NOW - 500, lastEventAt: NOW });
    repo.setForkOf('COPY', 'S1');
    repo.insertEvents([ev('c1', NOW - 400, { sessionId: 'COPY', snippet: 'answer in the branch about grafana' })]);
    const h = searchConversations(repo.raw, { query: q('grafana'), limit: 5, roots: repo.branchRoots() }).hits[0]!;
    expect(h).toMatchObject({ sessionId: 'S1', eventSessionId: 'COPY', sessionName: 'Fix the nginx config', eventId: 'c1' });
  });
});

describe('search migration and backfill', () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'av-search-')); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  it('an existing database is indexed in chunks after the upgrade; new rows meanwhile are indexed at once', async () => {
    const file = path.join(dir, 'av.db');
    const before = MIGRATIONS.slice(0, MIGRATIONS.findIndex(m => m.name.startsWith('search'))); // versions must stay contiguous
    const old = new Repo(openDb(file, { migrations: before, log: () => {} }));
    old.upsertSession({ id: 'S1', name: 'n', cwd: '/w', branch: 'main', source: 'cli', startedAt: NOW - 10_000, lastEventAt: NOW });
    old.insertEvents(Array.from({ length: 25 }, (_, i) => ev(`old${i}`, NOW - 5000 + i, { snippet: `elasticsearch shard ${i}` })));
    old.upsertAgent('S1', { id: 'ag', parentId: 'main', type: 't', description: 'd', task: 'elasticsearch audit brief', startedAt: NOW - 4000 });
    old.raw.close();

    const repo = new Repo(openDb(file, { log: () => {} }));
    expect(searchBackfillPending(repo.raw)).toBe(true);
    expect(ids(repo, 'elasticsearch')).toEqual([]); // not yet indexed
    repo.insertEvents([ev('new1', NOW, { snippet: 'elasticsearch fresh' })]);
    repo.insertEvents([ev('old3', NOW - 5000 + 3, { snippet: 'elasticsearch shard 3 edited' })]); // an old row updated before the backfill reached it
    expect(ids(repo, 'elasticsearch').sort()).toEqual(['new1', 'old3']);

    let steps = 0;
    while (backfillSearchStep(repo.raw, 10)) steps++;
    expect(steps).toBeGreaterThanOrEqual(3); // 25 events in chunks of 10, then the agents
    expect(searchBackfillPending(repo.raw)).toBe(false);
    expect(ids(repo, 'elasticsearch')).toHaveLength(27); // 25 old + new1 + the task, each once
    expect(docCount(repo)).toEqual({ d: 27, f: 27 });
    expect(backfillSearchStep(repo.raw)).toBe(false);
    repo.raw.close();
  });

  it('startSearchBackfill runs in the background and reports when done', async () => {
    const file = path.join(dir, 'av.db');
    const before = MIGRATIONS.slice(0, MIGRATIONS.findIndex(m => m.name.startsWith('search'))); // versions must stay contiguous
    const old = new Repo(openDb(file, { migrations: before, log: () => {} }));
    old.insertEvents(Array.from({ length: 30 }, (_, i) => ev(`e${i}`, NOW - i, { snippet: `zookeeper ${i}` })));
    old.raw.close();
    const repo = new Repo(openDb(file, { log: () => {} }));
    const done = await new Promise<number>(res => startSearchBackfill(repo.raw, { chunk: 7, onDone: (_ms, chunks) => res(chunks) }));
    expect(done).toBeGreaterThanOrEqual(5);
    expect(ids(repo, 'zookeeper')).toHaveLength(30);
    repo.raw.close();
  });

  it('a fresh database needs no backfill', () => {
    const repo = new Repo(openDb(':memory:'));
    expect(searchBackfillPending(repo.raw)).toBe(false);
  });
});

describe('GET /api/search', () => {
  let app: FastifyInstance, repo: Repo;
  beforeEach(async () => {
    repo = new Repo(openDb(':memory:'));
    repo.upsertSession({ id: 'S1', name: 'Fix <the> nginx', cwd: '/w', branch: 'main', source: 'cli', startedAt: NOW - 10_000, lastEventAt: NOW });
    repo.insertEvents([ev('n1', NOW - 1000, { snippet: 'reload <nginx> now' }), ev('t1', NOW - 500, { kind: 'tool_call', tool: 'Bash', target: 'nginx -t' })]);
    app = await buildHttp(loadConfig({ HOME: '/nowhere' }), { repo, live: new LiveState(600_000), hub: new Hub(), now: () => NOW });
  });
  afterEach(async () => { await app.close(); });

  it('returns hits with session, agent, kind, ts and a safe highlighted snippet', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/search?q=nginx&limit=5' });
    expect(r.statusCode).toBe(200);
    const b = r.json();
    expect(b.hits).toHaveLength(2);
    const n = b.hits.find((h: any) => h.eventId === 'n1');
    expect(n).toMatchObject({ sessionId: 'S1', sessionName: 'Fix <the> nginx', agentId: 'main', kind: 'narration', ts: NOW - 1000, snippet: 'reload &lt;<mark>nginx</mark>&gt; now' });
    expect(b.hits.find((h: any) => h.eventId === 't1')).toMatchObject({ kind: 'tool_call', tool: 'Bash' });
    expect(b).toMatchObject({ more: false, indexing: false, terms: ['nginx'] });
    expect(typeof b.tookMs).toBe('number');
  });

  it('pages newest first with before / beforeId', async () => {
    const a = (await app.inject({ method: 'GET', url: '/api/search?q=nginx&limit=1&order=recent' })).json();
    expect(a.hits.map((h: any) => h.eventId)).toEqual(['t1']);
    expect(a.more).toBe(true);
    const b = (await app.inject({ method: 'GET', url: `/api/search?q=nginx&limit=1&order=recent&before=${a.next.before}&beforeId=${encodeURIComponent(a.next.beforeId)}` })).json();
    expect(b.hits.map((h: any) => h.eventId)).toEqual(['n1']);
    expect(b.more).toBe(false);
  });

  it('refuses bad input', async () => {
    for (const url of ['/api/search', '/api/search?q=', `/api/search?q=${'a'.repeat(201)}`, '/api/search?q=x&limit=-1', '/api/search?q=x&order=best', '/api/search?q=x&before=soon'])
      expect((await app.inject({ method: 'GET', url })).statusCode, url).toBe(400);
  });

  it('operators in the query are plain words, never FTS syntax errors', async () => {
    for (const s of ['NEAR(a b)', 'a OR', '"', '^x', 'col:val', '*', 'AND'])
      expect((await app.inject({ method: 'GET', url: `/api/search?q=${encodeURIComponent(s)}` })).statusCode, s).not.toBe(500);
  });

  it('the Host / Origin guard applies', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/search?q=nginx', headers: { host: 'evil.example.com' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/search?q=nginx', headers: { origin: 'https://evil.example.com' } })).statusCode).toBe(403);
  });
});
