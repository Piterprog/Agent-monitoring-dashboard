import { describe, it, expect } from 'vitest';
import { LiveState } from '../src/live/liveState.js';
import { openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import type { SessionRegistryEntry } from '../src/ingest/registry.js';

// Fork (Claude Code's /fork, from the dashboard): a new session with a copy of the conversation, made on purpose.
// Unlike a chat copy (a branch folded into its original), it is a conversation of its own: its own card and History row,
// marked "⑂ fork of …"; the original stays as it is — never hidden, never folded.
const NOW = Date.parse('2026-12-08T12:00:00Z');
const reg = (sessionId: string, status: SessionRegistryEntry['status'], pid = 1, kind?: 'bg'): SessionRegistryEntry => ({ pid, sessionId, cwd: '/w', status, startedAt: NOW - 1e6, updatedAt: NOW - 60_000, ...(kind ? { kind } : {}) });
const sess = (id: string, last = NOW - 1000, extra: object = {}) => ({ id, name: id, cwd: '/w', branch: 'main', source: 'cli' as const, startedAt: NOW - 1e6, lastEventAt: last, ...extra });

describe('LiveState: a fork made on purpose is its own card', () => {
  it('two cards: the original as it was, the fork with forkOf; the fork never hides the original', () => {
    const l = new LiveState(600_000);
    l.applySession(sess('ORIG', NOW - 30 * 60_000));
    l.setForkOf('FORK', 'ORIG', true, true);
    l.applySession(sess('FORK', NOW - 5000, { continuesFrom: 'ORIG' }));
    l.applyRegistry([reg('FORK', 'busy', 2, 'bg')]);
    const ss = l.snapshot(NOW).sessions;
    expect(ss.map(s => s.id).sort()).toEqual(['FORK', 'ORIG']);
    expect(ss.find(s => s.id === 'FORK')).toMatchObject({ forkOf: 'ORIG', forkOwn: true });
    expect(ss.find(s => s.id === 'ORIG')!.branches ?? []).toEqual([]);
  });
  it('a message to the original goes to the original, a message to the fork to the fork', () => {
    const l = new LiveState(600_000);
    l.applySession(sess('ORIG', NOW - 30 * 60_000));
    l.setForkOf('FORK', 'ORIG', true, true);
    l.applySession(sess('FORK', NOW - 5000));
    expect(l.chatTarget('ORIG')).toEqual({ root: 'ORIG', resume: 'ORIG', fork: false });
    expect(l.chatTarget('FORK')).toEqual({ root: 'FORK', resume: 'FORK', fork: false });
  });
  it('a chat copy is still folded (the old behaviour)', () => {
    const l = new LiveState(600_000);
    l.applySession(sess('ORIG', NOW - 30 * 60_000));
    l.setForkOf('COPY', 'ORIG');
    l.applySession(sess('COPY', NOW - 5000));
    expect(l.snapshot(NOW).sessions.map(s => s.id)).toEqual(['ORIG']);
  });
});

describe('Repo: a fork made on purpose', () => {
  const mk = () => {
    const repo = new Repo(openDb(':memory:'));
    repo.upsertSession(sess('ORIG', NOW - 60_000));
    repo.upsertSession(sess('FORK', NOW - 1000));
    repo.setForkOf('FORK', 'ORIG', true);
    return repo;
  };
  it('is its own History row, marked as a fork of the original; the original has no branch', () => {
    const rows = mk().listSessions({ limit: 50 });
    expect(rows.map(r => r.id).sort()).toEqual(['FORK', 'ORIG']);
    expect(rows.find(r => r.id === 'FORK')).toMatchObject({ forkOf: 'ORIG', forkOwn: true });
    expect(rows.find(r => r.id === 'ORIG')!.branches ?? []).toEqual([]);
  });
  it('is rebuilt as its own conversation after a restart, and archiving the original leaves it alone', () => {
    const repo = mk();
    expect(repo.forks()).toEqual([{ id: 'FORK', forkOf: 'ORIG', own: true }]);
    expect(repo.chatTarget('FORK')).toMatchObject({ root: 'FORK', resume: 'FORK' });
    repo.hideSession('ORIG', NOW);
    expect(repo.listSessions({ limit: 50 }).map(r => r.id)).toEqual(['FORK']);
  });
  // Claude Code copies the conversation into the fork with the same line ids, so those lines are stored once, under the
  // original: the fork's chat reads them from there, up to the moment of the fork (verified with 2.1.339, 2026-12-08)
  it("the fork's chat starts with the conversation it was forked from, up to the fork", () => {
    const repo = mk();
    const ev = (id: string, sessionId: string, ts: number, target: string) => ({ id, ts, sessionId, agentId: 'main', kind: 'prompt' as const, target });
    repo.insertEvents([ev('o1', 'ORIG', NOW - 50_000, 'remember PINEAPPLE'), ev('f1', 'FORK', NOW - 10_000, 'which word?'), ev('o2', 'ORIG', NOW - 5_000, 'later, in the original')]);
    const fork = repo.listEvents({ sessionId: 'FORK', limit: 50 }, { withBranches: true }).map(e => e.id);
    expect(fork).toEqual(['f1', 'o1']);
    expect(repo.listEvents({ sessionId: 'FORK', limit: 50, before: NOW - 10_000 }, { withBranches: true }).map(e => e.id)).toEqual(['o1']);
    expect(repo.listEvents({ sessionId: 'FORK', limit: 50 }).map(e => e.id)).toEqual(['f1']);
    expect(repo.listEvents({ sessionId: 'ORIG', limit: 50 }, { withBranches: true }).map(e => e.id)).toEqual(['o2', 'o1']);
  });
});
