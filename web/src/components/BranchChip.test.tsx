import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { LiveAgent, LiveSession, SessionBranch } from '@av/shared';
import { BranchChip, branchLine, branchesTitle } from './ModelBadge';
import { fmtWhen } from '../format';
import { CostVisibleContext } from '../plan';
import { GraphView } from '../views/GraphView';

const NOW = Date.now();
const br = (id: string, p: Partial<SessionBranch> = {}): SessionBranch => ({ id, startedAt: NOW - 600_000, lastEventAt: NOW - 1000, tokens: 12_300, costUsd: 0.25, ...p });
const main: LiveAgent = { id: 'main', parentId: null, type: 'main', description: '', task: '', status: 'idle' as never, startedAt: NOW - 60_000, tokens: 0, toolCalls: 0, children: 0 };
const ses = (p: Partial<LiveSession> = {}): LiveSession => ({ id: 'ORIG', name: 'My session', cwd: '/w', branch: 'main', source: 'cli', status: 'idle', startedAt: NOW - 600_000, lastEventAt: NOW, tokens: 1000, costUsd: 1, agents: [main], ...p });

describe('BranchChip', () => {
  it('nothing without branches', () => {
    const { container } = render(<BranchChip branches={undefined} />);
    expect(container.textContent).toBe('');
  });
  it('"⑂ N chat", the tooltip lists each branch: id, status, start, tokens, $', () => {
    render(<BranchChip branches={[br('abcdef12-3456', { status: 'running' }), br('99887766-aaaa', { costUsd: 1.5 })]} />);
    const chip = screen.getByText('⑂ 2 chat');
    const t = chip.getAttribute('title')!;
    expect(t).toMatch(/dashboard chat/i);
    expect(t).toContain('abcdef12');
    expect(t).toMatch(/working/i);
    expect(t).toContain('12.3k tokens');
    expect(t).toContain('$0.25');
    expect(t).toContain('$1.50');
    expect(branchesTitle([br('x1234567')])).toContain('x1234567');
  });
  it('$ hidden (a plan without showCost): tokens only, no $ in the tooltip or the line', () => {
    render(<CostVisibleContext.Provider value={false}><BranchChip branches={[br('abcdef12-3456')]} /></CostVisibleContext.Provider>);
    const t = screen.getByText('⑂ 1 chat').getAttribute('title')!;
    expect(t).toContain('12.3k tokens');
    expect(t).not.toContain('$');
    expect(branchLine(br('abcdef12-3456'), false)).not.toContain('$');
  });
  it('a branch with no requests of its own says so instead of "0 tokens · $0.00"', () => {
    const t = branchesTitle([br('empty123-0000', { tokens: 0, costUsd: 0 })]);
    expect(t).toContain('no messages of its own');
    expect(t).not.toMatch(/0 tokens|\$0\.00/);
  });
});

describe('a conversation with chat branches is one card, never a "copy"', () => {
  it('GraphView: chip instead of the copy badge', () => {
    const { container } = render(<GraphView sessions={[ses({ branches: [br('COPY0001')] })]} selected={null} onSelect={() => {}} events={[]} />);
    expect(container.querySelector('.node.root .t')!.textContent).toContain('⑂ 1 chat');
    expect(container.textContent).not.toContain('⑂ fork');
  });
  it('GraphView: the copy badge stays only for a copy whose original is unknown', () => {
    const { container } = render(<GraphView sessions={[ses({ id: 'COPY', forkOf: 'GONE' })]} selected={null} onSelect={() => {}} events={[]} />);
    expect(container.textContent).toContain('⑂ fork');
  });
  it('a branch line uses the app-wide 24-hour date style', () => {
    const b = br('COPY0001');
    expect(branchLine(b)).toContain(`started ${fmtWhen(b.startedAt, Date.now(), true)}`);
    expect(branchLine(b)).not.toMatch(/AM|PM/);
  });
});
