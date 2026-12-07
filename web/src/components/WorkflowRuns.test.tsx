import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import type { LiveAgent, LiveSession } from '@av/shared';
import { WorkflowRuns } from './WorkflowRuns';

const NOW = 1_800_000_000_000;
const ag = (id: string, phase: string, status: LiveAgent['status'], p: Partial<LiveAgent> = {}): LiveAgent => ({ id, parentId: 'main', type: 'workflow', description: `${phase.toLowerCase()}:${id}`, task: '', status, startedAt: NOW - 120_000, tokens: 150_000, toolCalls: 4, children: 0, workflowRun: 'wf_1', workflowPhase: phase, model: 'claude-opus-5-5', ...p });
const session = (o: Partial<LiveSession> = {}): LiveSession => ({ id: 'S', name: 'S', cwd: '/w', branch: 'main', source: 'cli', status: 'running', startedAt: 0, lastEventAt: 0, tokens: 0, costUsd: 0,
  agents: [{ id: 'main', parentId: null, type: 'main', description: '', task: '', status: 'running', startedAt: 0, tokens: 0, toolCalls: 0, children: 0 }, ag('a', 'Find', 'done', { endedAt: NOW - 60_000 }), ag('b', 'Verify', 'running')],
  workflows: [{ id: 'wf_1', name: 'audit', status: 'running', startedAt: NOW - 300_000, agents: 2, agentsDone: 1, tokens: 300_000, toolCalls: 8,
    phases: [{ title: 'Find', total: 1, done: 1, running: 0 }, { title: 'Verify', total: 1, done: 0, running: 1 }, { title: 'Merge', total: 0, done: 0, running: 0 }] }], ...o });

describe('WorkflowRuns', () => {
  it('shows each run with its status, every phase with done / total, and its agents with model, tokens and time', () => {
    render(<WorkflowRuns session={session()} now={NOW} />);
    const run = screen.getByRole('region', { name: 'Workflow audit' });
    expect(within(run).getByText('Running')).toBeTruthy();
    expect(within(run).getByText(/1\/2 agents · 300.0k tokens · 8 tool calls · 5m 0s/)).toBeTruthy();
    expect(within(run).getByRole('progressbar', { name: 'Find: agents done' }).getAttribute('aria-valuetext')).toBe('1 of 1 done');
    const verify = within(run).getByRole('list', { name: 'Verify agents' });
    expect(verify.textContent).toContain('verify:b');
    expect(verify.textContent).toContain('opus 5.5');
    expect(verify.textContent).toContain('150.0k tok');
    expect(within(run).getByText('Merge')).toBeTruthy(); // a phase not started yet is listed too
  });
  it('an agent row opens that agent', () => {
    const onOpen = vi.fn();
    render(<WorkflowRuns session={session()} now={NOW} onOpenAgent={onOpen} />);
    fireEvent.click(screen.getByRole('button', { name: /verify:b/ }));
    expect(onOpen).toHaveBeenCalledWith('b');
  });
  it('a stopped run shows why; no runs → nothing', () => {
    const { container, rerender } = render(<WorkflowRuns session={session({ workflows: [{ ...session().workflows![0], status: 'killed', error: 'Stopped by the user' }] })} now={NOW} />);
    expect(screen.getByText('Stopped')).toBeTruthy();
    expect(screen.getByRole('note').textContent).toBe('Stopped by the user');
    // its unfinished phase is marked stopped, never ✓; its time does not keep running
    const verify = screen.getByText('Verify').closest('li')!;
    expect(verify.className).toContain('stopped');
    rerender(<WorkflowRuns session={session({ workflows: [{ ...session().workflows![0], status: 'stopped' }] })} now={NOW + 86_400_000} />);
    expect(screen.queryByText(/24h/)).toBeNull();
    rerender(<WorkflowRuns session={session({ workflows: undefined })} now={NOW} />);
    expect(container.innerHTML).toBe('');
  });
});
