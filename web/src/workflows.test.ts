import { describe, it, expect } from 'vitest';
import type { WorkflowRun } from '@av/shared';
import { cardRuns, currentPhase, runChip, runTip } from './workflows';

const run = (o: Partial<WorkflowRun> = {}): WorkflowRun => ({ id: 'wf_1', name: 'audit', status: 'running', startedAt: 0, agents: 7, agentsDone: 5, tokens: 1_200_000, toolCalls: 40,
  phases: [{ title: 'Find', total: 5, done: 5, running: 0 }, { title: 'Verify', total: 2, done: 0, running: 2 }, { title: 'Merge', total: 0, done: 0, running: 0 }], ...o });

describe('workflow runs on a card', () => {
  it('the current phase is the first one not done', () => {
    expect(currentPhase(run())).toEqual({ index: 1, title: 'Verify' });
    expect(currentPhase(run({ phases: [] }))).toBeNull();
  });
  it('a declared phase that was skipped (no agents) is never the current one while a later phase runs', () => {
    const r = run({ phases: [{ title: 'Audit', total: 3, done: 3, running: 0 }, { title: 'Fix', total: 0, done: 0, running: 0 }, { title: 'Verify', total: 2, done: 0, running: 2 }] });
    expect(currentPhase(r)).toEqual({ index: 2, title: 'Verify' });
    // between phases (nothing started after a finished one): the next declared one
    expect(currentPhase(run({ phases: [{ title: 'Audit', total: 3, done: 3, running: 0 }, { title: 'Fix', total: 0, done: 0, running: 0 }] }))).toEqual({ index: 1, title: 'Fix' });
  });
  it('a running run: name, phase n/m and agents done; a finished one: a mark', () => {
    expect(runChip(run()).chip).toBe('◇ audit · 2/3 Verify · 5/7');
    expect(runChip(run({ status: 'completed' })).chip).toBe('◇ audit ✓');
    expect(runChip(run({ status: 'killed' })).label).toContain('stopped');
  });
  it('a card keeps a finished run for a short while only', () => {
    const now = 10 * 3_600_000;
    expect(cardRuns([run(), run({ id: 'b', status: 'completed', endedAt: now - 60_000 }), run({ id: 'c', status: 'completed', endedAt: now - 3_600_000 })], now).map(r => r.id)).toEqual(['wf_1', 'b']);
  });
  it('the tooltip lists every phase', () => {
    expect(runTip(run())).toContain('2. Verify  0/2 · 2 running');
    expect(runTip(run())).toContain('1.2M tokens');
  });
});
