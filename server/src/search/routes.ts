import type { FastifyInstance } from 'fastify';
import type { Repo } from '../db/repo.js';
import { parseSearchQuery } from './query.js';
import { searchBackfillPending, searchConversations, startSearchBackfill } from './searchIndex.js';

const DAY = 86_400_000;

/**
 * GET /api/search?q=&limit=&order=rank|recent&before=&beforeId=
 * Ranked (bm25) or newest-first hits across every kept conversation, with a highlighted snippet (escaped HTML + <mark>).
 * Also starts the background backfill of rows stored before the index existed (stopped when the server closes).
 * The Host / Origin guard of http.ts applies like for every other route.
 */
export function registerSearch(app: FastifyInstance, deps: { repo: Repo; now: () => number; backfill?: boolean }): void {
  const db = deps.repo.raw;
  if (deps.backfill !== false) {
    const stop = startSearchBackfill(db, {
      onDone: (ms, chunks) => { if (chunks > 1) console.error(`Agent Monitor: search index built for older conversations in ${ms} ms (${chunks} chunks)`); },
      onError: e => console.error('[search backfill]', e),
    });
    app.addHook('onClose', async () => stop());
  }

  app.get('/api/search', async (req, reply) => {
    const q = req.query as Record<string, string | undefined>;
    const parsed = parseSearchQuery(String(q.q ?? ''));
    if ('error' in parsed) return reply.code(400).send({ error: parsed.error });
    const limit = q.limit === undefined || q.limit === '' ? 20 : Number(q.limit);
    if (!Number.isFinite(limit) || limit < 1) return reply.code(400).send({ error: 'limit must be a positive number' });
    const order = q.order === 'recent' ? 'recent' : q.order === undefined || q.order === '' || q.order === 'rank' ? 'rank' : null;
    if (!order) return reply.code(400).send({ error: 'order must be rank or recent' });
    const before = q.before === undefined || q.before === '' ? undefined : Number(q.before);
    if (before !== undefined && !Number.isFinite(before)) return reply.code(400).send({ error: 'before must be a timestamp (ms)' });
    const beforeId = q.beforeId ? String(q.beforeId).slice(0, 300) : undefined;
    const t0 = performance.now();
    let page;
    try {
      page = searchConversations(db, {
        query: parsed, limit: Math.min(limit, 100), order,
        ...(before !== undefined ? { before } : {}), ...(beforeId ? { beforeId } : {}),
        since: deps.now() - deps.repo.getSettings().retentionDays * DAY,
        roots: deps.repo.branchRoots(),
      });
    } catch (e) {
      // every term is quoted, so FTS5 should never see syntax; refuse rather than 500 if it ever does
      if (/fts5/i.test(String((e as Error)?.message))) return reply.code(400).send({ error: 'could not search for that' });
      throw e;
    }
    return { ...page, terms: parsed.terms, indexing: searchBackfillPending(db), tookMs: Math.round((performance.now() - t0) * 10) / 10 };
  });
}
