import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, schemaVersion, SCHEMA_VERSION, MIGRATIONS, SchemaTooNewError, MigrationError, type Migration } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

let dir: string;
let file: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'av-db-')); file = path.join(dir, 'agents-view.db'); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const cols = (db: { prepare: (s: string) => { all: () => unknown[] } }, t: string) =>
  (db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map(c => c.name);
const backups = () => fs.readdirSync(dir).filter(f => f.startsWith('agents-view.db.bak-')).sort((a, b) => (Number(/-(\d+)$/.exec(a)?.[1]) || 0) - (Number(/-(\d+)$/.exec(b)?.[1]) || 0) || a.localeCompare(b)); // by the backup's time (v10 sorts after v9)
const quiet = { log: () => {} };

/** a database written by the build before schema versions: user_version 0, optionally without the later columns */
function legacyDb(opts: { withLaterColumns: boolean }) {
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE profile (id INTEGER PRIMARY KEY CHECK (id = 1), name TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE sessions (id TEXT PRIMARY KEY, name TEXT, cwd TEXT, branch TEXT, source TEXT, started_at INTEGER, last_event_at INTEGER, ended_at INTEGER);
    CREATE TABLE events (id TEXT PRIMARY KEY, ts INTEGER NOT NULL, session_id TEXT NOT NULL, agent_id TEXT NOT NULL, kind TEXT NOT NULL, tool TEXT, target TEXT, extra TEXT);
    INSERT INTO profile VALUES (1, 'Alex', 1);
    INSERT INTO settings VALUES ('retentionDays', '7');
    INSERT INTO sessions (id, name, started_at) VALUES ('S1', 'old one', 5);
    INSERT INTO events VALUES ('e1', 10, 'S1', 'main', 'tool_call', 'Bash', 'ls', NULL);
  `);
  if (opts.withLaterColumns) {
    db.exec(`ALTER TABLE sessions ADD COLUMN permission_mode TEXT; ALTER TABLE sessions ADD COLUMN continues_from TEXT; ALTER TABLE sessions ADD COLUMN started_provisional INTEGER;
      UPDATE sessions SET permission_mode = 'plan' WHERE id = 'S1';`);
  }
  db.close();
}

describe('schema versions', () => {
  it('a fresh database goes straight to the latest version, with no backup', () => {
    const db = openDb(file, quiet);
    expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBe(MIGRATIONS[MIGRATIONS.length - 1]!.version);
    expect(cols(db, 'sessions')).toEqual(expect.arrayContaining(['permission_mode', 'continues_from', 'started_provisional']));
    expect(backups()).toEqual([]);
    db.close();
  });

  it('the update check stays off for an install made before it was on by default (a profile, never switched); a new install or a choice keeps its value', () => {
    const old = new Repo(openDb(file, { migrations: MIGRATIONS.filter(m => m.version < 9), ...quiet }));
    old.setProfile('me');
    (old as unknown as { raw: { close: () => void } }).raw.close();
    expect(new Repo(openDb(file, quiet)).getSettings().checkUpdates).toBe(false);
    const f2 = path.join(dir, 'b.db');
    const chose = new Repo(openDb(f2, { migrations: MIGRATIONS.filter(m => m.version < 9), ...quiet }));
    chose.setProfile('me'); chose.updateSettings({ checkUpdates: true });
    (chose as unknown as { raw: { close: () => void } }).raw.close();
    expect(new Repo(openDb(f2, quiet)).getSettings().checkUpdates).toBe(true);
    expect(new Repo(openDb(path.join(dir, 'c.db'), quiet)).getSettings().checkUpdates).toBe(true); // a new install
  });
  it('in-memory databases work as before', () => {
    const db = openDb(':memory:');
    expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
    const repo = new Repo(db);
    expect(repo.getProfile()).toBeNull();
  });

  it('reopening a current database runs nothing and backs up nothing', () => {
    openDb(file, quiet).close();
    const log = vi.fn();
    const db = openDb(file, { log });
    expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
    expect(backups()).toEqual([]);
    expect(log).not.toHaveBeenCalled();
    db.close();
  });

  for (const withLaterColumns of [true, false]) {
    it(`an existing v0 database (${withLaterColumns ? 'all columns' : 'missing permission_mode etc.'}) is stamped without data loss`, () => {
      legacyDb({ withLaterColumns });
      const db = openDb(file, quiet);
      expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
      expect(cols(db, 'sessions')).toEqual(expect.arrayContaining(['permission_mode', 'continues_from', 'started_provisional']));
      // tables the old build did not have yet are created
      expect(cols(db, 'limit_samples')).toContain('used_pct');
      const repo = new Repo(db);
      expect(repo.getProfile()?.name).toBe('Alex');
      expect(repo.getSettings().retentionDays).toBe(7);
      const s = db.prepare('SELECT name, permission_mode AS pm FROM sessions WHERE id = ?').get('S1') as { name: string; pm: string | null };
      expect(s.name).toBe('old one');
      expect(s.pm).toBe(withLaterColumns ? 'plan' : null);
      expect((db.prepare('SELECT COUNT(*) AS n FROM events').get() as { n: number }).n).toBe(1);
      // a backup of the pre-migration file was written and holds the old data at version 0
      expect(backups()).toHaveLength(1);
      expect(backups()[0]).toMatch(/^agents-view\.db\.bak-v0-\d+$/);
      const bak = new DatabaseSync(path.join(dir, backups()[0]!));
      expect((bak.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(0);
      expect((bak.prepare('SELECT name FROM sessions').get() as { name: string }).name).toBe('old one');
      bak.close();
      db.close();
    });
  }

  it('a failing migration rolls back to the previous version and throws a clear error', () => {
    openDb(file, quiet).close();
    const extra: Migration[] = [
      { version: SCHEMA_VERSION + 1, name: 'add a table', up: d => d.exec('CREATE TABLE ok_table (x INTEGER)') },
      { version: SCHEMA_VERSION + 2, name: 'broken', up: d => { d.exec('CREATE TABLE half_done (x INTEGER)'); d.exec('THIS IS NOT SQL'); } },
    ];
    const log = vi.fn();
    let err: unknown;
    try { openDb(file, { migrations: [...MIGRATIONS, ...extra], log }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(MigrationError);
    expect(String((err as Error).message)).toContain(`v${SCHEMA_VERSION + 2}`);
    expect(String((err as Error).message)).toContain('broken');
    expect(log).toHaveBeenCalledWith(expect.stringContaining('broken'));
    const db = new DatabaseSync(file);
    // the good step stays applied, the broken one leaves nothing behind
    expect((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(SCHEMA_VERSION + 1);
    const tables = (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as { name: string }[]).map(t => t.name);
    expect(tables).toContain('ok_table');
    expect(tables).not.toContain('half_done');
    db.close();
  });

  it('backs up before each upgrade and keeps only the last 3 backups', () => {
    let now = 1_000;
    openDb(file, { ...quiet, now: () => now }).close();
    const migrations = [...MIGRATIONS];
    for (let i = 1; i <= 5; i++) {
      migrations.push({ version: SCHEMA_VERSION + i, name: `step ${i}`, up: d => d.exec(`CREATE TABLE t${i} (x INTEGER)`) });
      now += 1000;
      openDb(file, { ...quiet, migrations, now: () => now }).close();
    }
    expect(backups()).toEqual([
      `agents-view.db.bak-v${SCHEMA_VERSION + 2}-4000`,
      `agents-view.db.bak-v${SCHEMA_VERSION + 3}-5000`,
      `agents-view.db.bak-v${SCHEMA_VERSION + 4}-6000`,
    ]);
    // an unrelated file next to the DB is never touched
    fs.writeFileSync(path.join(dir, 'agents-view.db.bak-notes.txt'), 'x');
    migrations.push({ version: SCHEMA_VERSION + 6, name: 'step 6', up: d => d.exec('CREATE TABLE t6 (x INTEGER)') });
    now += 1000;
    openDb(file, { ...quiet, migrations, now: () => now }).close();
    expect(fs.existsSync(path.join(dir, 'agents-view.db.bak-notes.txt'))).toBe(true);
    expect(backups().filter(f => /^agents-view\.db\.bak-v\d+-\d+$/.test(f))).toHaveLength(3);
  });

  it('a database from a newer version is refused and left untouched', () => {
    openDb(file, quiet).close();
    const raw = new DatabaseSync(file);
    raw.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 5}; INSERT INTO settings VALUES ('k', 'v');`);
    raw.close();
    const before = fs.readFileSync(file);
    let err: unknown;
    try { openDb(file, quiet); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(SchemaTooNewError);
    expect(String((err as Error).message)).toMatch(/newer/i);
    expect(String((err as Error).message)).toContain(String(SCHEMA_VERSION + 5));
    expect(fs.readFileSync(file).equals(before)).toBe(true);
    expect(backups()).toEqual([]);
    const db = new DatabaseSync(file);
    expect((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(SCHEMA_VERSION + 5);
    db.close();
  });

  it('migrations must be ordered by version without gaps', () => {
    const bad: Migration[] = [{ version: 1, name: 'a', up: () => {} }, { version: 3, name: 'b', up: () => {} }];
    expect(() => openDb(':memory:', { migrations: bad })).toThrow(/order/i);
  });
});
