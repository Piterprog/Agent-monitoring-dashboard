import type { Db } from '../db/db.js';
import { MARK_CLOSE, MARK_OPEN, snippetHtml } from './snippet.js';
import type { ParsedQuery } from './query.js';

/**
 * Full-text search over the stored conversations (SQLite FTS5, built into node:sqlite).
 *
 * - `search_docs` holds one row per searchable thing: an event (ref = event id) or a sub-agent's task
 *   (ref = `a:<session>:<agent>`), with the columns a result needs. Its INTEGER PRIMARY KEY is the FTS rowid, so the
 *   link survives VACUUM (the events table's implicit rowid would not).
 * - `search_fts` holds the text. Triggers on `events` and `agents` keep both in step on insert, update and delete,
 *   so hiding a session and the retention purge (both delete rows) also clear the index.
 * - Text is stored already redacted: it is copied from rows the ingester redacted.
 * - Rows that existed before the index are added by `backfillSearchStep` in small chunks after startup.
 */

/** events worth finding: prompts, answers, tool targets/commands, sub-agent briefs as spawned, error results */
const EVENT_KINDS = `('prompt','narration','agent_result','tool_call','agent_spawn','tool_result','permission_wait')`;
/** the searchable text of an events row (`x` = new / old / a table alias) */
const evText = (x: string) => `trim(COALESCE(${x}.target,'') || ' ' || COALESCE(json_extract(${x}.extra,'$.snippet'),''))`;
/** a row the index takes: a kind worth finding, with text, and not a prompt Claude Code wrote itself (compaction summary, interrupt marker) */
const evWanted = (x: string) => `${x}.kind IN ${EVENT_KINDS} AND ${evText(x)} <> ''
  AND NOT (${x}.kind = 'prompt' AND (COALESCE(${x}.target,'') LIKE 'This session is being continued from a previous conversation%'
    OR trim(COALESCE(${x}.target,'')) GLOB '[[]Request interrupted by user*]'))`;
const agText = (x: string) => `trim(COALESCE(${x}.task,''))`;
const agRef = (x: string) => `'a:' || ${x}.session_id || ':' || ${x}.agent_id`;

const dropDoc = (ref: string) => `
  DELETE FROM search_fts WHERE rowid = (SELECT rid FROM search_docs WHERE ref = ${ref});
  DELETE FROM search_docs WHERE ref = ${ref};`;
const addEvent = `
  INSERT INTO search_docs (ref, session_id, agent_id, kind, ts) SELECT new.id, new.session_id, new.agent_id, new.kind, new.ts WHERE ${evWanted('new')};
  INSERT INTO search_fts (rowid, body) SELECT rid, ${evText('new')} FROM search_docs WHERE ref = new.id;`;
const addAgent = `
  INSERT INTO search_docs (ref, session_id, agent_id, kind, ts) SELECT ${agRef('new')}, new.session_id, new.agent_id, 'agent_task', COALESCE(new.started_at, 0) WHERE ${agText('new')} <> '';
  INSERT INTO search_fts (rowid, body) SELECT rid, ${agText('new')} FROM search_docs WHERE ref = ${agRef('new')};`;

/** The schema step (a migration): tables and triggers only — existing rows are indexed later by the backfill. */
export function createSearchSchema(db: Db): void {
  db.exec(`
CREATE TABLE IF NOT EXISTS search_docs (rid INTEGER PRIMARY KEY, ref TEXT NOT NULL UNIQUE, session_id TEXT NOT NULL, agent_id TEXT NOT NULL, kind TEXT NOT NULL, ts INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS search_docs_ts ON search_docs (ts);
CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(body, tokenize = 'unicode61 remove_diacritics 2');
CREATE TABLE IF NOT EXISTS search_backfill (id INTEGER PRIMARY KEY CHECK (id = 1), ev_at INTEGER NOT NULL, ev_end INTEGER NOT NULL, ag_at INTEGER NOT NULL, ag_end INTEGER NOT NULL);
INSERT OR IGNORE INTO search_backfill (id, ev_at, ev_end, ag_at, ag_end)
  VALUES (1, 0, (SELECT COALESCE(MAX(rowid), 0) FROM events), 0, (SELECT COALESCE(MAX(rowid), 0) FROM agents));

CREATE TRIGGER IF NOT EXISTS search_ev_ai AFTER INSERT ON events BEGIN ${dropDoc('new.id')} ${addEvent} END;
CREATE TRIGGER IF NOT EXISTS search_ev_au AFTER UPDATE OF target, extra, kind ON events
  WHEN ${evText('old')} IS NOT ${evText('new')} OR old.kind IS NOT new.kind BEGIN ${dropDoc('old.id')} ${addEvent} END;
CREATE TRIGGER IF NOT EXISTS search_ev_ad AFTER DELETE ON events BEGIN ${dropDoc('old.id')} END;

CREATE TRIGGER IF NOT EXISTS search_ag_ai AFTER INSERT ON agents BEGIN ${dropDoc(agRef('new'))} ${addAgent} END;
CREATE TRIGGER IF NOT EXISTS search_ag_au AFTER UPDATE OF task, started_at ON agents
  WHEN ${agText('old')} IS NOT ${agText('new')} OR old.started_at IS NOT new.started_at BEGIN ${dropDoc(agRef('old'))} ${addAgent} END;
CREATE TRIGGER IF NOT EXISTS search_ag_ad AFTER DELETE ON agents BEGIN ${dropDoc(agRef('old'))} END;
`);
}

/** rows per backfill chunk: small enough that one chunk is a few milliseconds */
export const BACKFILL_CHUNK = 2000;

/**
 * Indexes the next chunk of rows that were stored before the index existed (events, then agents).
 * Returns true while there is more to do. Rows the triggers already indexed (an update of an old row) are kept as they are.
 */
export function backfillSearchStep(db: Db, chunk = BACKFILL_CHUNK): boolean {
  const st = db.prepare('SELECT ev_at, ev_end, ag_at, ag_end FROM search_backfill WHERE id = 1').get() as { ev_at: number; ev_end: number; ag_at: number; ag_end: number } | undefined;
  if (!st) return false;
  const evDone = st.ev_at >= st.ev_end, agDone = st.ag_at >= st.ag_end;
  if (evDone && agDone) return false;
  const maxRid = () => (db.prepare('SELECT COALESCE(MAX(rid), 0) AS m FROM search_docs').get() as { m: number }).m;
  db.exec('BEGIN IMMEDIATE');
  try {
    const before = maxRid();
    if (!evDone) {
      const to = Math.min(st.ev_at + chunk, st.ev_end);
      db.prepare(`INSERT OR IGNORE INTO search_docs (ref, session_id, agent_id, kind, ts)
        SELECT e.id, e.session_id, e.agent_id, e.kind, e.ts FROM events e WHERE e.rowid > ? AND e.rowid <= ? AND ${evWanted('e')} ORDER BY e.rowid`).run(st.ev_at, to);
      db.prepare(`INSERT INTO search_fts (rowid, body) SELECT d.rid, ${evText('e')} FROM search_docs d JOIN events e ON e.id = d.ref WHERE d.rid > ?`).run(before);
      db.prepare('UPDATE search_backfill SET ev_at = ? WHERE id = 1').run(to);
    } else {
      const to = Math.min(st.ag_at + chunk, st.ag_end);
      db.prepare(`INSERT OR IGNORE INTO search_docs (ref, session_id, agent_id, kind, ts)
        SELECT ${agRef('a')}, a.session_id, a.agent_id, 'agent_task', COALESCE(a.started_at, 0) FROM agents a WHERE a.rowid > ? AND a.rowid <= ? AND ${agText('a')} <> '' ORDER BY a.rowid`).run(st.ag_at, to);
      db.prepare(`INSERT INTO search_fts (rowid, body) SELECT d.rid, ${agText('a')} FROM search_docs d JOIN agents a ON ${agRef('a')} = d.ref WHERE d.rid > ?`).run(before);
      db.prepare('UPDATE search_backfill SET ag_at = ? WHERE id = 1').run(to);
    }
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* already rolled back */ }
    throw e;
  }
  const after = db.prepare('SELECT ev_at >= ev_end AND ag_at >= ag_end AS done FROM search_backfill WHERE id = 1').get() as { done: number };
  return !after.done;
}

/** true while older rows are still being added to the index */
export function searchBackfillPending(db: Db): boolean {
  const r = db.prepare('SELECT ev_at < ev_end OR ag_at < ag_end AS p FROM search_backfill WHERE id = 1').get() as { p: number } | undefined;
  return !!r?.p;
}

/**
 * Runs the backfill in the background, one chunk per macrotask, so startup and requests are never blocked for long.
 * Returns a stop function. `onDone` gets the total time (ms) and chunk count.
 */
export function startSearchBackfill(db: Db, opts: { chunk?: number; onDone?: (ms: number, chunks: number) => void; onError?: (e: unknown) => void } = {}): () => void {
  let stopped = false, chunks = 0;
  const t0 = Date.now();
  const step = () => {
    if (stopped) return;
    try {
      chunks++;
      if (backfillSearchStep(db, opts.chunk)) { timer = setTimeout(step, 0); timer.unref?.(); return; }
      opts.onDone?.(Date.now() - t0, chunks);
    } catch (e) { if (!stopped) opts.onError?.(e); }
  };
  let timer: ReturnType<typeof setTimeout> = setTimeout(step, 0);
  timer.unref?.();
  return () => { stopped = true; clearTimeout(timer); };
}

export type SearchKind = 'prompt' | 'narration' | 'agent_result' | 'tool_call' | 'agent_spawn' | 'tool_result' | 'permission_wait' | 'agent_task';

export interface SearchHit {
  /** the conversation to open (a dashboard chat copy is folded into its original) */
  sessionId: string;
  /** the session the event itself belongs to (differs from sessionId for a chat branch) */
  eventSessionId: string;
  sessionName: string;
  agentId: string;
  /** sub-agent description, for hits inside a sub-agent */
  agentName?: string;
  kind: SearchKind;
  tool?: string;
  ts: number;
  /** the event to open and highlight (for a sub-agent task: the sub-agent's first event, when stored) */
  eventId?: string;
  /** escaped HTML; matches wrapped in <mark> */
  snippet: string;
  /** bm25 score: lower is better */
  score: number;
}

export interface SearchOptions {
  query: ParsedQuery;
  limit: number;
  /** 'rank' (bm25, default) or 'recent' (newest first; pages with before + beforeId) */
  order?: 'rank' | 'recent';
  /** only hits strictly older than this ts (with beforeId: older in (ts DESC, ref DESC) order) */
  before?: number;
  beforeId?: string;
  /** retention: hits older than this are left out (the purge removes them anyway) */
  since?: number;
  /** a chat branch id → its conversation's original */
  roots?: Map<string, string>;
}

export interface SearchPage { hits: SearchHit[]; more: boolean; next?: { before: number; beforeId: string } }

/** Searches the index. Hidden (removed) sessions never show: their rows are deleted, and the hide time is checked as well. */
export function searchConversations(db: Db, o: SearchOptions): SearchPage {
  const where = ['search_fts MATCH ?', 'NOT EXISTS (SELECT 1 FROM hidden_sessions h WHERE h.id = d.session_id AND d.ts <= h.hidden_at)'];
  const args: (string | number)[] = [o.query.match];
  if (o.since) { where.push('d.ts >= ?'); args.push(o.since); }
  if (o.before !== undefined && o.beforeId) { where.push('(d.ts < ? OR (d.ts = ? AND d.ref < ?))'); args.push(o.before, o.before, o.beforeId); }
  else if (o.before !== undefined) { where.push('d.ts < ?'); args.push(o.before); }
  const limit = Math.min(Math.max(1, Math.floor(o.limit)), 100);
  const order = o.order === 'recent' ? 'd.ts DESC, d.ref DESC' : 'f.rank, d.ts DESC';
  const rows = db.prepare(`SELECT d.ref, d.session_id, d.agent_id, d.kind, d.ts, f.rank AS score,
      snippet(search_fts, 0, '${MARK_OPEN}', '${MARK_CLOSE}', '…', 24) AS snip
    FROM search_fts f JOIN search_docs d ON d.rid = f.rowid
    WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ?`).all(...args, limit + 1) as Record<string, any>[];
  const more = rows.length > limit;
  const page = rows.slice(0, limit);
  const sess = db.prepare('SELECT name FROM sessions WHERE id = ?');
  const agent = db.prepare('SELECT description, type FROM agents WHERE session_id = ? AND agent_id = ?');
  const ev = db.prepare('SELECT tool FROM events WHERE id = ?');
  const firstEv = db.prepare('SELECT id FROM events WHERE session_id = ? AND agent_id = ? ORDER BY ts, id LIMIT 1');
  const names = new Map<string, string>();
  const nameOf = (id: string) => { let n = names.get(id); if (n === undefined) { n = String((sess.get(id) as { name?: string } | undefined)?.name ?? ''); names.set(id, n); } return n; };
  const hits = page.map((r): SearchHit => {
    const root = o.roots?.get(r.session_id) ?? r.session_id;
    const isTask = r.kind === 'agent_task';
    const eventId = isTask ? (firstEv.get(r.session_id, r.agent_id) as { id?: string } | undefined)?.id : r.ref;
    const tool = isTask ? undefined : (ev.get(r.ref) as { tool?: string | null } | undefined)?.tool ?? undefined;
    const a = r.agent_id !== 'main' ? agent.get(r.session_id, r.agent_id) as { description?: string; type?: string } | undefined : undefined;
    return {
      sessionId: root, eventSessionId: r.session_id, sessionName: nameOf(root) || nameOf(r.session_id),
      agentId: r.agent_id, ...(a ? { agentName: a.description || a.type || r.agent_id } : {}),
      kind: r.kind, ...(tool ? { tool } : {}), ts: Number(r.ts), ...(eventId ? { eventId } : {}),
      snippet: snippetHtml(String(r.snip ?? '')), score: Number(r.score),
    };
  });
  const last = page[page.length - 1];
  return { hits, more, ...(more && last ? { next: { before: Number(last.ts), beforeId: String(last.ref) } } : {}) };
}
