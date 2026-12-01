import { describe, it, expect } from 'vitest';
import { LiveState } from '../src/live/liveState.js';
import type { SessionRegistryEntry } from '../src/ingest/registry.js';

const NOW = Date.parse('2026-11-30T12:00:00Z');
const reg = (sessionId: string, status: SessionRegistryEntry['status']): SessionRegistryEntry => ({ pid: 1, sessionId, cwd: '/w', status, startedAt: NOW - 1e6, updatedAt: NOW - 1000 });
const sess = (id: string, last = NOW - 1000) => ({ id, name: id, cwd: '/w', branch: 'main', source: 'cli' as const, startedAt: NOW - 1e6, lastEventAt: last });

describe('LiveState sub-agents while the session waits for you', () => {
  const mk = (status: SessionRegistryEntry['status']) => {
    const l = new LiveState(600_000);
    l.applySession(sess('A'));
    l.applyRegistry([reg('A', status)]);
    l.applyAgent('A', { id: 'X', parentId: 'main', type: 'Explore', description: 'd', task: 't', startedAt: NOW - 30 * 60_000, finished: false });
    l.applyAgent('A', { id: 'Y', parentId: 'main', type: 'Explore', description: 'd', task: 't', startedAt: NOW - 30 * 60_000, finished: true, endedAt: NOW - 25 * 60_000 });
    return l;
  };
  const st = (l: LiveState, id: string) => l.snapshot(NOW).sessions[0].agents.find(a => a.id === id)!.status;
  it('a quiet unfinished sub-agent is held by the prompt ("waiting"), not "no response"', () => {
    const l = mk('waiting');
    expect(st(l, 'X')).toBe('waiting');
    expect(st(l, 'Y')).toBe('done');
  });
  it('without a prompt the same quiet sub-agent is "no response"', () => {
    expect(st(mk('idle'), 'X')).toBe('stale');
  });
});
