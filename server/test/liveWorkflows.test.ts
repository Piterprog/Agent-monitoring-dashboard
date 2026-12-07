import { describe, it, expect } from 'vitest';
import { LiveState } from '../src/live/liveState.js';
import type { SessionRegistryEntry } from '../src/ingest/registry.js';

const NOW = Date.parse('2026-11-30T12:00:00Z');
const reg = (status: SessionRegistryEntry['status']): SessionRegistryEntry => ({ pid: 1, sessionId: 'A', cwd: '/w', status, startedAt: NOW - 1e6, updatedAt: NOW - 1000 });
const RUN = 'wf_aa11bb22-c33';

function mk(status: SessionRegistryEntry['status'] = 'busy', runStatus: 'running' | 'completed' = 'running') {
  const l = new LiveState(600_000);
  l.applySession({ id: 'A', name: 'A', cwd: '/w', branch: 'main', source: 'cli', startedAt: NOW - 1e6, lastEventAt: NOW - 30 * 60_000 });
  l.applyRegistry([reg(status)]);
  l.applyWorkflow('A', { id: RUN, name: 'audit', status: runStatus, startedAt: NOW - 20 * 60_000, phases: ['Find', 'Verify'], agents: {} });
  const ag = (id: string, phase: string, finished: boolean) => l.applyAgent('A', { id, parentId: 'main', type: 'workflow', description: id, task: '', startedAt: NOW - 20 * 60_000, finished, ...(finished ? { endedAt: NOW - 5 * 60_000 } : {}), workflowRun: RUN, workflowPhase: phase });
  ag('f1', 'Find', true); ag('f2', 'Find', true); ag('v1', 'Verify', false);
  return l;
}

describe('LiveState: Workflow runs', () => {
  it('the session carries its run with phases counted from its agents; the agents say which run and phase they are in', () => {
    const s = mk().snapshot(NOW).sessions[0];
    expect(s.workflows).toEqual([expect.objectContaining({ id: RUN, name: 'audit', status: 'running', agents: 3, agentsDone: 2,
      phases: [{ title: 'Find', total: 2, done: 2, running: 0 }, { title: 'Verify', total: 1, done: 0, running: expect.any(Number) }] })]);
    expect(s.agents.find(a => a.id === 'v1')).toMatchObject({ workflowRun: RUN, workflowPhase: 'Verify' });
  });
  it('a running run keeps a quiet session Working, never "No response"', () => {
    expect(mk('stale').snapshot(NOW).sessions[0].status).toBe('running');
    expect(mk('stale', 'completed').snapshot(NOW).sessions[0].status).toBe('stale');
  });
  it('a run read before its session waits for it (never a card of its own)', () => {
    const l = new LiveState(600_000);
    l.applyWorkflow('B', { id: RUN, name: 'early', status: 'running', phases: [], agents: {} });
    expect(l.snapshot(NOW).sessions).toEqual([]);
    l.applySession({ id: 'B', name: 'B', cwd: '/w', branch: 'main', source: 'cli', startedAt: NOW - 1000, lastEventAt: NOW - 1000 });
    l.applyRegistry([{ ...reg('busy'), sessionId: 'B' }]);
    expect(l.snapshot(NOW).sessions[0].workflows?.[0].name).toBe('early');
  });
  it('a run starts with its first agent when that is earlier than its files say (a journal written later, a resumed run)', () => {
    const l = new LiveState(600_000);
    l.applySession({ id: 'A', name: 'A', cwd: '/w', branch: 'main', source: 'cli', startedAt: NOW - 1e6, lastEventAt: NOW - 1000 });
    l.applyRegistry([reg('busy')]);
    l.applyWorkflow('A', { id: RUN, name: 'audit', status: 'running', startedAt: NOW - 60_000, phases: ['Find'], agents: {} });
    l.applyAgent('A', { id: 'f1', parentId: 'main', type: 'workflow', description: 'f1', task: '', startedAt: NOW - 20 * 60_000, finished: false, workflowRun: RUN, workflowPhase: 'Find' });
    expect(l.snapshot(NOW).sessions[0].workflows![0].startedAt).toBe(NOW - 20 * 60_000);
  });
  it('a killed run: an agent that never handed back is "ended", not done; its phase is not counted done', () => {
    const l = new LiveState(600_000);
    l.applySession({ id: 'A', name: 'A', cwd: '/w', branch: 'main', source: 'cli', startedAt: NOW - 1e6, lastEventAt: NOW - 1000 });
    l.applyRegistry([reg('busy')]);
    l.applyWorkflow('A', { id: RUN, name: 'fix', status: 'killed', startedAt: NOW - 60_000, endedAt: NOW - 50_000, phases: ['Backend', 'Areas'], agents: { b1: { label: 'fix:backend', phase: 'Backend', done: false } } });
    l.applyAgent('A', { id: 'b1', parentId: 'main', type: 'workflow', description: 'fix:backend', task: '', startedAt: NOW - 58_000, endedAt: NOW - 50_000, finished: true, workflowRun: RUN, workflowPhase: 'Backend' });
    const s = l.snapshot(NOW).sessions[0];
    expect(s.agents.find(a => a.id === 'b1')!.status).toBe('ended');
    expect(s.workflows![0]).toMatchObject({ agentsDone: 0, phases: [{ title: 'Backend', total: 1, done: 0, running: 0 }, { title: 'Areas', total: 0, done: 0, running: 0 }] });
  });
  it('a run that ended with its session ends at its agents\' last activity (its time stops)', () => {
    const l = mk();
    l.applyRegistry([]);
    const r = l.snapshot(NOW + 3_600_000).sessions[0].workflows![0];
    expect(r.status).toBe('stopped');
    expect(r.endedAt).toBeDefined();
    expect(r.endedAt!).toBeLessThanOrEqual(NOW);
    expect(r.agentsDone).toBe(2); // f1 and f2 handed back; v1 did not
  });
  it('a run whose session is gone without finishing reads "stopped"', () => {
    const l = mk();
    l.applyRegistry([]);
    expect(l.snapshot(NOW).sessions[0].workflows![0].status).toBe('stopped');
  });
});
