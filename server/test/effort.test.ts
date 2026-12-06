import { describe, it, expect } from 'vitest';
import { parseLine } from '../src/ingest/transcript.js';
import { openDb, MIGRATIONS, SCHEMA_VERSION, schemaVersion } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import { LiveState } from '../src/live/liveState.js';
import type { UsageRec } from '@av/shared';

const NOW = Date.parse('2026-12-02T09:00:00Z');
const line = (extra: Record<string, unknown>) => JSON.stringify({ type: 'assistant', uuid: 'u1', timestamp: '2026-12-02T08:59:00.000Z', requestId: 'r1', message: { id: 'm1', model: 'claude-haiku-5-5', content: [], usage: { input_tokens: 1, output_tokens: 2 } }, ...extra });
const use = (p: Partial<UsageRec>): UsageRec => ({ key: Math.random().toString(), ts: NOW - 1000, sessionId: 'A', agentId: 'main', model: 'claude-opus-5-5', input: 1, output: 1, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 0, costUsd: 0.1, ...p });

describe('reasoning effort per request', () => {
  it('the transcript line carries it; anything that is not a short word is dropped', () => {
    expect(parseLine(line({ effort: 'low' }), { sessionId: 'S', agentId: 'A1' }).usage).toMatchObject({ model: 'claude-haiku-5-5', effort: 'low' });
    expect(parseLine(line({ effort: '<script>' }), { sessionId: 'S', agentId: 'A1' }).usage!.effort).toBeUndefined();
    expect(parseLine(line({}), { sessionId: 'S', agentId: 'A1' }).usage!.effort).toBeUndefined();
  });

  it('a migration adds usage.effort; a database at the previous version keeps its rows', () => {
    const db = openDb(':memory:');
    expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
    expect(MIGRATIONS.find(m => m.version === 4)!.name).toBe('request effort');
    expect((db.prepare('PRAGMA table_info(usage)').all() as { name: string }[]).map(c => c.name)).toContain('effort');
  });

  it('is stored, and a re-read fills it into an older row without counting the request again', () => {
    const repo = new Repo(openDb(':memory:'));
    const u = use({ key: 'k1', agentId: 'A1' });
    expect(repo.insertUsage([u])).toHaveLength(1);
    // the same request read again by a newer parser, now with its effort: stored, but not "new"
    expect(repo.insertUsage([{ ...u, effort: 'low' }])).toHaveLength(0);
    expect((repo.raw.prepare("SELECT effort FROM usage WHERE key = 'k1'").get() as { effort: string }).effort).toBe('low');
    expect((repo.raw.prepare('SELECT COUNT(*) AS n FROM usage').get() as { n: number }).n).toBe(1);
  });

  it('each agent shows the effort of its latest request; a restart seeds it from the database', () => {
    const l = new LiveState(600_000);
    l.applySession({ id: 'A', name: 'A', cwd: '/w', branch: '', source: 'cli', startedAt: NOW - 60_000, lastEventAt: NOW });
    l.applyUsage([use({ agentId: 'main', effort: 'high' }), use({ agentId: 'main', ts: NOW - 5000, effort: 'medium' })]);
    expect(l.snapshot(NOW).sessions[0].agents.find(a => a.id === 'main')!.effort).toBe('high');
    // seeded from the database after a restart (an older request of the same agent does not replace it)
    const l2 = new LiveState(600_000);
    l2.seedModel('A', 'main', 'claude-opus-5-5', NOW - 2000, false, 'low');
    l2.applySession({ id: 'A', name: 'A', cwd: '/w', branch: '', source: 'cli', startedAt: NOW - 60_000, lastEventAt: NOW });
    expect(l2.snapshot(NOW).sessions[0].agents.find(a => a.id === 'main')!.effort).toBe('low');
  });
});
