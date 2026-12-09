import { createRequire } from 'node:module';
import type { DatabaseSync as DatabaseSyncT } from 'node:sqlite';
// loaded via require: vite/vitest does not yet resolve the `node:sqlite` builtin
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
import fs from 'node:fs';
import path from 'node:path';
import { createSearchSchema } from '../search/searchIndex.js';

export type Db = DatabaseSyncT;

/**
 * One schema step. `up` runs inside a transaction together with the `user_version` bump,
 * so a failing step leaves the database exactly at the previous version.
 * Append new steps at the end with the next version number; never edit a released one.
 */
export interface Migration { version: number; name: string; up: (db: Db) => void }

const hasColumn = (db: Db, table: string, column: string) =>
  (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some(c => c.name === column);
const addColumn = (db: Db, table: string, column: string, type: string) => {
  if (!hasColumn(db, table, column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
};

const BASELINE = `
CREATE TABLE IF NOT EXISTS profile (id INTEGER PRIMARY KEY CHECK (id = 1), name TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, name TEXT, cwd TEXT, branch TEXT, source TEXT,
  started_at INTEGER, last_event_at INTEGER, ended_at INTEGER);
CREATE TABLE IF NOT EXISTS agents (
  session_id TEXT NOT NULL, agent_id TEXT NOT NULL, parent_id TEXT, type TEXT, description TEXT, task TEXT,
  started_at INTEGER, ended_at INTEGER, PRIMARY KEY (session_id, agent_id));
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY, ts INTEGER NOT NULL, session_id TEXT NOT NULL, agent_id TEXT NOT NULL, kind TEXT NOT NULL,
  tool TEXT, target TEXT, extra TEXT);
CREATE INDEX IF NOT EXISTS events_session_ts ON events (session_id, ts);
CREATE INDEX IF NOT EXISTS events_ts ON events (ts);
CREATE TABLE IF NOT EXISTS usage (
  key TEXT PRIMARY KEY, ts INTEGER NOT NULL, session_id TEXT NOT NULL, agent_id TEXT NOT NULL, model TEXT,
  input INTEGER, output INTEGER, cache_write INTEGER, cache_write_1h INTEGER, cache_read INTEGER,
  speed TEXT, service_tier TEXT, cost_usd REAL);
CREATE INDEX IF NOT EXISTS usage_ts ON usage (ts);
CREATE INDEX IF NOT EXISTS usage_session ON usage (session_id);
CREATE TABLE IF NOT EXISTS session_forks (id TEXT PRIMARY KEY, fork_of TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS hidden_sessions (id TEXT PRIMARY KEY, hidden_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS file_offsets (path TEXT PRIMARY KEY, offset INTEGER NOT NULL, size INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS limit_warnings (key TEXT PRIMARY KEY, window TEXT NOT NULL, kind TEXT NOT NULL, resets_at INTEGER NOT NULL, used_pct REAL NOT NULL, runs_out_at INTEGER, created_at INTEGER NOT NULL, shown_at INTEGER);
CREATE TABLE IF NOT EXISTS limit_samples (ts INTEGER NOT NULL, window TEXT NOT NULL, used_pct REAL NOT NULL, resets_at INTEGER NOT NULL, PRIMARY KEY (ts, window));
`;

export const MIGRATIONS: readonly Migration[] = [
  {
    // v1 = the schema as it was before versions existed. Idempotent on purpose: it also brings any
    // unversioned (user_version 0) database of an older build up to this shape without touching its rows.
    version: 1,
    name: 'baseline',
    up: db => {
      db.exec(BASELINE);
      addColumn(db, 'sessions', 'permission_mode', 'TEXT');
      addColumn(db, 'sessions', 'continues_from', 'TEXT');
      addColumn(db, 'sessions', 'started_provisional', 'INTEGER');
    },
  },
  {
    // what Edit / MultiEdit / Write / NotebookEdit calls changed: one row per call, its diff redacted and capped
    version: 2,
    name: 'file changes',
    up: db => db.exec(`
      CREATE TABLE IF NOT EXISTS file_changes (
        session_id TEXT NOT NULL, call_id TEXT NOT NULL, agent_id TEXT NOT NULL, ts INTEGER NOT NULL, path TEXT NOT NULL,
        tool TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, reason TEXT, added INTEGER NOT NULL DEFAULT 0,
        removed INTEGER NOT NULL DEFAULT 0, diff TEXT NOT NULL DEFAULT '', truncated INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (session_id, call_id));
      CREATE INDEX IF NOT EXISTS file_changes_path ON file_changes (session_id, path, ts);
      CREATE INDEX IF NOT EXISTS file_changes_ts ON file_changes (ts);`),
  },
  {
    // full-text search over conversations (FTS5): tables + sync triggers; rows already stored are indexed after startup in chunks
    version: 3,
    name: 'search index',
    up: db => createSearchSchema(db),
  },
  {
    // each request's reasoning effort (sub-agents may run at another effort than their session); filled by a re-read
    version: 4,
    name: 'request effort',
    up: db => addColumn(db, 'usage', 'effort', 'TEXT'),
  },
  {
    // smart tips: the user's choices (dismiss, snooze, acted, shown) and rule rests — not transcript data, so the
    // retention purge leaves them alone (pruneTipState drops finished rows after 90 days)
    version: 5,
    name: 'tips',
    up: db => db.exec(`CREATE TABLE IF NOT EXISTS tip_state (key TEXT PRIMARY KEY, rule TEXT NOT NULL, state TEXT NOT NULL, until INTEGER,
        first_at INTEGER NOT NULL, shown_at INTEGER, acted_at INTEGER);
      CREATE TABLE IF NOT EXISTS tip_rest (rule TEXT NOT NULL, subject TEXT NOT NULL, until INTEGER, reason TEXT NOT NULL, PRIMARY KEY (rule, subject));`),
  },
  {
    version: 6,
    name: 'skill history',
    // one Claude Code level sample a day (Tips → your level over time); numbers only
    up: db => db.exec('CREATE TABLE IF NOT EXISTS skill_samples (day TEXT PRIMARY KEY, score INTEGER NOT NULL, doing INTEGER NOT NULL, total INTEGER NOT NULL);'),
  },
  {
    version: 7,
    name: 'chat folders',
    // the Chats screen's own folders (name, color) and which session is in which; the user's choices, kept past retention
    up: db => db.exec(`CREATE TABLE IF NOT EXISTS chat_folders (id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS chat_folder_items (session_id TEXT PRIMARY KEY, folder_id TEXT NOT NULL REFERENCES chat_folders(id) ON DELETE CASCADE);`),
  },
  {
    version: 8,
    name: 'project colors',
    // a color you picked for a project (a folder on disk) in the Chats list; the user's choice, kept past retention
    up: db => db.exec('CREATE TABLE IF NOT EXISTS project_colors (cwd TEXT PRIMARY KEY, color TEXT NOT NULL);'),
  },
  {
    version: 9,
    name: 'update check stays off for earlier installs',
    // the update check is on by default for new installs; one made before (it has a profile) and never switched keeps
    // it off, as it was promised then: opt-in only
    up: db => db.exec(`INSERT OR IGNORE INTO settings (key, value) SELECT 'checkUpdates', 'false' WHERE EXISTS (SELECT 1 FROM profile WHERE id = 1)`),
  },  {
    version: 10,
    name: 'forks of their own',
    // a fork you made (Fork / /fork): a conversation of its own, marked as a fork of its original — not a chat copy, which is
    // folded into its original (own = 0, every row stored so far)
    up: db => db.exec('ALTER TABLE session_forks ADD COLUMN own INTEGER NOT NULL DEFAULT 0'),
  },
  {
    version: 11,
    name: 'cloud sessions',
    // cloud sessions you started from the dashboard (claude --cloud): Claude Code keeps nothing of them on this computer, so
    // this is the only list; task and title stored redacted; the user's own list, kept past retention
    up: db => db.exec(`CREATE TABLE IF NOT EXISTS cloud_sessions (id TEXT PRIMARY KEY, title TEXT NOT NULL, cwd TEXT NOT NULL, task TEXT NOT NULL,
      created_at INTEGER NOT NULL, last_message_at INTEGER)`),
  },
];

/** the schema version this build writes */
export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1]!.version;

/** the schema version stored in the database (PRAGMA user_version) */
export function schemaVersion(db: Db): number {
  return (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
}

export class SchemaTooNewError extends Error {
  constructor(readonly file: string, readonly found: number, readonly known: number) {
    super(`Agent Monitor: the database ${file} has schema version ${found}, newer than this build understands (${known}). ` +
      `It was written by a newer Agent Monitor. Refusing to open it so nothing is changed: update Agent Monitor, ` +
      `or move the file away to start with an empty database.`);
    this.name = 'SchemaTooNewError';
  }
}

export class MigrationError extends Error {
  constructor(readonly file: string, readonly migration: Migration, readonly at: number, readonly cause: unknown) {
    super(`Agent Monitor: database migration v${migration.version} "${migration.name}" failed on ${file}: ` +
      `${cause instanceof Error ? cause.message : String(cause)}. The database was left at schema version ${at}.`);
    this.name = 'MigrationError';
  }
}

export interface OpenDbOptions {
  /** override the migration list (tests) */
  migrations?: readonly Migration[];
  /** clock for backup names (tests) */
  now?: () => number;
  /** where progress and errors go (default console.error) */
  log?: (msg: string) => void;
}

/** backups kept next to the database */
export const BACKUPS_KEPT = 3;

function checkOrder(migrations: readonly Migration[]) {
  migrations.forEach((m, i) => {
    if (m.version !== i + 1) throw new Error(`Agent Monitor: migrations out of order: expected v${i + 1}, got v${m.version} "${m.name}"`);
  });
}

function readVersionReadOnly(file: string): number {
  // `readOnly` exists since Node 22.12 (the image runs 24); the bundled @types/node predates it
  const ro = new DatabaseSync(file, { readOnly: true } as ConstructorParameters<typeof DatabaseSync>[1]);
  try { return schemaVersion(ro); } finally { ro.close(); }
}

/** `<db>.bak-v<from>-<ms>`: SQLite's own consistent copy (VACUUM INTO), then only the newest BACKUPS_KEPT stay */
function backup(db: Db, file: string, from: number, now: number, log: (m: string) => void) {
  let ts = now, target = `${file}.bak-v${from}-${ts}`;
  while (fs.existsSync(target)) target = `${file}.bak-v${from}-${++ts}`;
  db.prepare('VACUUM INTO ?').run(target);
  log(`Agent Monitor: backed up the database (schema v${from}) to ${target}`);
  const base = path.basename(file), dir = path.dirname(file);
  const re = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.bak-v\\d+-(\\d+)$`);
  const found = fs.readdirSync(dir).flatMap(f => { const m = re.exec(f); return m ? [{ f, ts: Number(m[1]) }] : []; });
  found.sort((a, b) => a.ts - b.ts || a.f.localeCompare(b.f));
  for (const old of found.slice(0, Math.max(0, found.length - BACKUPS_KEPT))) {
    try { fs.rmSync(path.join(dir, old.f)); } catch { /* best effort */ }
  }
}

/**
 * Opens (or creates) the dashboard database and brings its schema to the latest version.
 * - fresh database: every migration runs, no backup;
 * - existing database behind this build: a backup is written first, then each pending migration
 *   runs in its own transaction (a failure rolls that step back and throws MigrationError);
 * - database from a newer build: refused with SchemaTooNewError before anything is written.
 */
export function openDb(file: string, opts: OpenDbOptions = {}): Db {
  const migrations = opts.migrations ?? MIGRATIONS;
  const log = opts.log ?? ((m: string) => console.error(m));
  const now = opts.now ?? Date.now;
  checkOrder(migrations);
  const latest = migrations.length ? migrations[migrations.length - 1]!.version : 0;
  const onDisk = file !== ':memory:';

  // a newer build's database is checked read-only, before any pragma or write can change it
  if (onDisk && fs.existsSync(file)) {
    const v = readVersionReadOnly(file);
    if (v > latest) throw new SchemaTooNewError(file, v, latest);
  }

  if (onDisk) fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  try {
    if (onDisk) db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA synchronous = NORMAL;');

    const from = schemaVersion(db);
    if (from > latest) throw new SchemaTooNewError(file, from, latest); // created between the check and the open
    const pending = migrations.filter(m => m.version > from);
    if (!pending.length) return db;

    const hasData = (db.prepare(`SELECT COUNT(*) AS n FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'`).get() as { n: number }).n > 0;
    if (onDisk && hasData) {
      try { backup(db, file, from, now(), log); } catch (e) {
        throw new Error(`Agent Monitor: could not back up ${file} before upgrading its schema from v${from}: ${e instanceof Error ? e.message : String(e)}. Nothing was changed.`);
      }
    }

    let at = from;
    for (const m of pending) {
      db.exec('BEGIN IMMEDIATE');
      try {
        m.up(db);
        db.exec(`PRAGMA user_version = ${m.version}`);
        db.exec('COMMIT');
      } catch (e) {
        try { db.exec('ROLLBACK'); } catch { /* already rolled back */ }
        const err = new MigrationError(file, m, at, e);
        log(err.message);
        throw err;
      }
      at = m.version;
    }
    if (hasData) log(`Agent Monitor: database schema upgraded from v${from} to v${at}`);
    return db;
  } catch (e) {
    try { db.close(); } catch { /* ignore */ }
    throw e;
  }
}
