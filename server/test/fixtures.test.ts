import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ingester } from '../src/ingest/ingester.js';
import { openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import { loadConfig } from '../src/config.js';
import { FALLBACK_PRICES } from '../src/ingest/pricing.js';

/**
 * Golden tests: synthetic transcripts (server/test/fixtures/claude, made by make-fixtures.py) that follow the line shapes
 * Claude Code writes, run through the real parser and ingester. The golden file is what the DB holds afterwards.
 */
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'claude');
const NOW = Date.parse('2026-11-30T12:00:00Z');
const S1 = 'aaaaaaaa-0000-4000-8000-000000000001';
const S2 = 'aaaaaaaa-0000-4000-8000-000000000002';

let root: string, repo: Repo, ing: Ingester;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'av-fix-'));
  fs.cpSync(FIX, root, { recursive: true });
  fs.mkdirSync(path.join(root, 'sessions'), { recursive: true });
  const cfg = { ...loadConfig({ HOME: root }), claudeDir: root, claudeJson: path.join(root, 'none.json') };
  repo = new Repo(openDb(':memory:'));
  ing = new Ingester(cfg, repo, { prices: FALLBACK_PRICES, now: () => NOW });
});

function dump() {
  const q = (sql: string) => repo.raw.prepare(sql).all() as Record<string, unknown>[];
  return {
    sessions: q('SELECT * FROM sessions ORDER BY id'),
    agents: q('SELECT * FROM agents ORDER BY session_id, agent_id'),
    events: q('SELECT id, ts, session_id, agent_id, kind, tool, target, extra FROM events ORDER BY session_id, agent_id, ts, id'),
    usage: q('SELECT key, ts, session_id, agent_id, model, input, output, cache_write, cache_write_1h, cache_read, service_tier, cost_usd FROM usage ORDER BY key'),
  };
}

describe('golden: synthetic Claude Code transcripts', () => {
  it('ingest into the expected sessions, agents, events and usage', async () => {
    await ing.scanOnce();
    await expect(JSON.stringify(dump(), null, 1) + '\n').toMatchFileSnapshot('fixtures/golden/ingest.json');
  });

  it('a second scan of unchanged files adds nothing and the result is the same', async () => {
    await ing.scanOnce();
    const a = dump();
    await ing.scanOnce();
    expect(dump()).toEqual(a);
  });

  it('counts what it could not use: invalid JSON, non-object lines, unknown types, known types with an unexpected shape', async () => {
    await ing.scanOnce();
    const s = ing.status().ingest;
    expect(s.files).toBe(4);
    expect(s.skipped).toBe(2); // the torn JSON line and the bare number (the truncated last line is held back, not skipped)
    expect(s.unknownTypes).toEqual({ 'hologram-sync': 1, '(no type)': 1, 'assistant (shape)': 1 });
    expect(s.unknown).toBe(3);
    expect(s.formatWarning).toBe(false);
  });

  it('keeps the key facts: rename wins, last permission mode, compaction, continuation, secrets redacted, no account ids', async () => {
    await ing.scanOnce();
    const s1 = repo.listSessions({ limit: 10 }).find(s => s.id === S1)!;
    expect(s1).toMatchObject({ name: 'demo: dark mode', permissionMode: 'plan', branch: 'feature/demo', cwd: '/work/demo-app', source: 'cli' });
    const s2 = repo.listSessions({ limit: 10 }).find(s => s.id === S2)!;
    expect(s2).toMatchObject({ continuesFrom: S1, source: 'sdk' });
    const all = JSON.stringify(dump());
    expect(all).not.toContain('FAKE0000');
    expect(all).not.toContain('00000000-dead');
    expect(all).not.toContain('synthetic blob');
    expect(all).not.toContain('This session is being continued');
    const kinds = dump().events.filter(e => e.session_id === S1 && e.agent_id === 'main').map(e => e.kind);
    expect(kinds).toEqual(expect.arrayContaining(['prompt', 'narration', 'tool_call', 'tool_result', 'agent_spawn', 'permission_denied', 'compact']));
  });

  it('the truncated last line is read once it is completed', async () => {
    await ing.scanOnce();
    const f = path.join(root, 'projects', '-work-demo-app', `${S1}.jsonl`);
    const n = dump().events.length;
    fs.appendFileSync(f, '_x","model":"claude-opus-5-5","content":[{"type":"text","text":"Finished."}],"usage":{"input_tokens":1,"output_tokens":2}},"timestamp":"2026-11-29T10:05:00.000Z"}\n');
    await ing.scanOnce();
    expect(dump().events.length).toBe(n + 1);
    expect(ing.status().ingest.skipped).toBe(2);
  });
});
