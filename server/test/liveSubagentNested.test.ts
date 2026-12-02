import { describe, it, expect } from 'vitest';
import { LiveState } from '../src/live/liveState.js';
import type { SessionRegistryEntry } from '../src/ingest/registry.js';

const NOW = Date.parse('2026-12-02T09:49:40Z');
const reg = (sessionId: string): SessionRegistryEntry => ({ pid: 1, sessionId, cwd: '/w', status: 'busy' as SessionRegistryEntry['status'], startedAt: NOW - 1e6, updatedAt: NOW - 1000 });
const sess = (id: string) => ({ id, name: id, cwd: '/w', branch: 'main', source: 'cli' as const, startedAt: NOW - 1e6, lastEventAt: NOW - 1000 });

/** Claude Code marks a sub-agent finished when its turn ends — also when it only launched its own sub-agent in the
 *  background and will be woken by it. Seen 2026-12-02: the parent showed "✓ done in 7s" while its child ran 40 s more. */
describe('LiveState: a sub-agent whose own sub-agent still runs', () => {
  const mk = (childFinished: boolean) => {
    const l = new LiveState(600_000);
    l.applySession(sess('A'));
    l.applyRegistry([reg('A')]);
    l.applyAgent('A', { id: 'P', parentId: 'main', type: 'general-purpose', description: 'outer', task: 't', startedAt: NOW - 14_000, endedAt: NOW - 7_000, finished: true });
    l.applyAgent('A', { id: 'C', parentId: 'P', type: 'Explore', description: 'inner', task: 't', startedAt: NOW - 10_000, ...(childFinished ? { endedAt: NOW - 1000 } : {}), finished: childFinished });
    return l;
  };
  const st = (l: LiveState, id: string) => l.snapshot(NOW).sessions[0].agents.find(a => a.id === id)!.status;
  it('is still at work (running) while its child runs, not "done"', () => {
    const l = mk(false);
    expect(st(l, 'C')).toBe('running');
    expect(st(l, 'P')).toBe('running');
  });
  it('is done once its child is done too', () => {
    expect(st(mk(true), 'P')).toBe('done');
  });
  it('a broken parent loop in the data does not hang the status', () => {
    const l = new LiveState(600_000);
    l.applySession(sess('A'));
    l.applyRegistry([reg('A')]);
    l.applyAgent('A', { id: 'P', parentId: 'C', type: 'x', description: 'p', task: 't', startedAt: NOW - 14_000, endedAt: NOW - 7_000, finished: true });
    l.applyAgent('A', { id: 'C', parentId: 'P', type: 'x', description: 'c', task: 't', startedAt: NOW - 10_000, endedAt: NOW - 5_000, finished: true });
    expect(st(l, 'P')).toBe('done');
  });
});
