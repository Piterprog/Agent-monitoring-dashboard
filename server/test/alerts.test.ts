import { describe, it, expect } from 'vitest';
import type { LiveAgent, LiveSession } from '@av/shared';
import { computeAlerts, type AlertSubject } from '../src/live/alerts.js';
import { LiveState } from '../src/live/liveState.js';
import type { SessionRegistryEntry } from '../src/ingest/registry.js';

const NOW = Date.parse('2026-11-30T12:00:00Z');
const MIN = 60_000;
const CFG = { stuckMin: 10, waitMin: 5 };
const agent = (id: string, status: LiveAgent['status'], p: Partial<LiveAgent> = {}): LiveAgent => ({ id, parentId: id === 'main' ? null : 'main', type: id === 'main' ? 'main' : 'Explore', description: id === 'main' ? 'Main conversation' : 'scan repo', task: '', status, startedAt: NOW - 60 * MIN, tokens: 0, toolCalls: 0, children: 0, ...p });
const sess = (id: string, status: LiveSession['status'], p: Partial<LiveSession> = {}): LiveSession => ({ id, name: 'Fix login', cwd: '/w', branch: 'main', source: 'cli', status, startedAt: NOW - 60 * MIN, lastEventAt: NOW - MIN, tokens: 0, costUsd: 0, agents: [agent('main', status)], ...p });
const subj = (s: LiveSession, activityAt: number, agents: Record<string, number> = {}, jobTempo?: string): AlertSubject => ({ session: s, activityAt, agentActivity: new Map(Object.entries(agents)), ...(jobTempo ? { jobTempo } : {}) });

describe('computeAlerts', () => {
  it('stuck: a working session with no transcript activity for N minutes — not before', () => {
    expect(computeAlerts([subj(sess('A', 'running'), NOW - 9 * MIN)], NOW, CFG)).toEqual([]);
    const [a] = computeAlerts([subj(sess('A', 'running'), NOW - 12 * MIN)], NOW, CFG);
    expect(a).toMatchObject({ kind: 'stuck', sessionId: 'A', since: NOW - 12 * MIN, key: `stuck:A:${NOW - 12 * MIN}` });
    expect(a.agentId).toBeUndefined();
    expect(a.text).toBe('Fix login — no response for 12 min while working');
  });

  it('stuck covers the "No response" (stale) status too; never idle, closed or waiting sessions', () => {
    expect(computeAlerts([subj(sess('A', 'stale'), NOW - 30 * MIN)], NOW, CFG)).toHaveLength(1);
    for (const st of ['idle', 'ended'] as const) expect(computeAlerts([subj(sess('A', st), NOW - 300 * MIN)], NOW, CFG)).toEqual([]);
    expect(computeAlerts([subj(sess('A', 'waiting', { statusSince: NOW - MIN }), NOW - 300 * MIN)], NOW, CFG)).toEqual([]);
  });

  it('the key is stable while nothing happens, and changes with new activity (fires again only after a new stall)', () => {
    const k1 = computeAlerts([subj(sess('A', 'running'), NOW - 12 * MIN)], NOW, CFG)[0].key;
    const k2 = computeAlerts([subj(sess('A', 'running'), NOW - 12 * MIN)], NOW + 5 * MIN, CFG)[0].key;
    expect(k2).toBe(k1);
    const k3 = computeAlerts([subj(sess('A', 'running'), NOW + MIN)], NOW + 12 * MIN, CFG)[0].key;
    expect(k3).not.toBe(k1);
  });

  it('0 minutes = off', () => {
    expect(computeAlerts([subj(sess('A', 'running'), NOW - 99 * MIN)], NOW, { stuckMin: 0, waitMin: 5 })).toEqual([]);
    expect(computeAlerts([subj(sess('A', 'waiting', { statusSince: NOW - 99 * MIN }), NOW)], NOW, { stuckMin: 10, waitMin: 0 })).toEqual([]);
  });

  it('a quiet sub-agent inside a busy session is stuck on its own', () => {
    const s = sess('A', 'running', { agents: [agent('main', 'running'), agent('X', 'stale'), agent('Y', 'running'), agent('Z', 'done')] });
    const al = computeAlerts([subj(s, NOW - MIN, { X: NOW - 15 * MIN, Y: NOW - MIN, Z: NOW - 50 * MIN })], NOW, CFG);
    expect(al).toHaveLength(1);
    expect(al[0]).toMatchObject({ kind: 'stuck', sessionId: 'A', agentId: 'X', since: NOW - 15 * MIN, key: `stuck:A:X:${NOW - 15 * MIN}` });
    expect(al[0].text).toBe('Fix login — sub-agent Explore (scan repo): no response for 15 min');
  });

  it('when the whole session is stuck, its sub-agents add no second alert', () => {
    const s = sess('A', 'running', { agents: [agent('main', 'running'), agent('X', 'stale')] });
    expect(computeAlerts([subj(s, NOW - 20 * MIN, { X: NOW - 20 * MIN })], NOW, CFG).map(a => a.agentId)).toEqual([undefined]);
  });

  it('sub-agents of idle, closed or waiting sessions never alert (a waiting session holds its quiet sub-agents)', () => {
    for (const st of ['idle', 'ended', 'waiting'] as const) {
      const s = sess('A', st, { statusSince: NOW - MIN, agents: [agent('main', st), agent('X', 'stale')] });
      expect(computeAlerts([subj(s, NOW - MIN, { X: NOW - 60 * MIN })], NOW, CFG).filter(a => a.kind === 'stuck')).toEqual([]);
    }
  });

  it('background jobs: only an active tempo counts as working', () => {
    const s = sess('J', 'running', { kind: 'bg', job: { state: 'working' } });
    expect(computeAlerts([subj(s, NOW - 30 * MIN, {}, 'idle')], NOW, CFG)).toEqual([]);
    expect(computeAlerts([subj(s, NOW - 30 * MIN, {}, 'active')], NOW, CFG)).toHaveLength(1);
  });

  it('waiting too long: approval / input for M minutes, key from when the wait began', () => {
    expect(computeAlerts([subj(sess('B', 'waiting', { statusSince: NOW - 4 * MIN }), NOW)], NOW, CFG)).toEqual([]);
    const [w] = computeAlerts([subj(sess('B', 'waiting', { statusSince: NOW - 7 * MIN, waitingFor: 'approve Bash' }), NOW)], NOW, CFG);
    expect(w).toMatchObject({ kind: 'waiting', sessionId: 'B', since: NOW - 7 * MIN, key: `waiting:B:${NOW - 7 * MIN}` });
    expect(w.text).toBe('Fix login — waiting for your approval for 7 min (approve Bash)');
    const [j] = computeAlerts([subj(sess('B', 'waiting', { statusSince: NOW - 7 * MIN, job: { state: 'blocked', needs: 'which DB?' }, waitingFor: 'which DB?' }), NOW)], NOW, CFG);
    expect(j.text).toBe('Fix login — needs your input for 7 min (which DB?)');
  });
});

describe('LiveState alerts in the snapshot', () => {
  const reg = (sessionId: string, status: SessionRegistryEntry['status'], updatedAt = NOW - 1000): SessionRegistryEntry => ({ pid: 1, sessionId, cwd: '/w', status, startedAt: NOW - 1e7, updatedAt });
  const meta = (id: string, last: number) => ({ id, name: 'n-' + id, cwd: '/w', branch: 'main', source: 'cli' as const, startedAt: NOW - 1e7, lastEventAt: last });

  it('uses transcript activity (not the registry heartbeat) and the configured thresholds', () => {
    const l = new LiveState(600_000);
    l.applySession(meta('A', NOW - 12 * MIN)); l.applySession(meta('B', NOW - MIN)); l.applySession(meta('C', NOW - 90 * MIN));
    l.applyRegistry([reg('A', 'running'), reg('B', 'waiting', NOW - 6 * MIN), reg('C', 'idle')]);
    const snap = l.snapshot(NOW);
    expect(snap.alerts!.map(a => [a.kind, a.sessionId]).sort()).toEqual([['stuck', 'A'], ['waiting', 'B']]);
    l.setAlertConfig({ stuckMin: 15, waitMin: 0 });
    expect(l.snapshot(NOW).alerts).toEqual([]);
  });

  it('a stuck sub-agent is found from its own last event', () => {
    const l = new LiveState(600_000);
    l.applySession(meta('A', NOW - MIN));
    l.applyRegistry([reg('A', 'running')]);
    l.applyAgent('A', { id: 'X', parentId: 'main', type: 'Explore', description: 'scan', task: 't', startedAt: NOW - 30 * MIN, finished: false });
    l.applyEvents([{ id: 'e1', ts: NOW - 20 * MIN, sessionId: 'A', agentId: 'X', kind: 'tool_call', tool: 'Read' }, { id: 'e2', ts: NOW - MIN, sessionId: 'A', agentId: 'main', kind: 'narration' }]);
    const al = l.snapshot(NOW).alerts!;
    expect(al).toHaveLength(1);
    expect(al[0]).toMatchObject({ kind: 'stuck', sessionId: 'A', agentId: 'X', since: NOW - 20 * MIN });
  });

  it('presence: the latest visible / notifying report is in the snapshot', () => {
    const l = new LiveState(600_000);
    expect(l.snapshot(NOW).presence).toEqual({});
    l.notePresence({ visible: true, notify: false }, NOW - 5000);
    l.notePresence({ visible: false, notify: true }, NOW - 1000);
    expect(l.snapshot(NOW).presence).toEqual({ visibleAt: NOW - 5000, notifyAt: NOW - 1000 });
  });
});
