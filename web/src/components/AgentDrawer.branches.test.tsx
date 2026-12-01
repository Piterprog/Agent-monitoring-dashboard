import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import type { AvEvent, LiveAgent, LiveSession } from '@av/shared';
import { AgentDrawer } from './AgentDrawer';
import { CostVisibleContext } from '../plan';

// a conversation continued from the dashboard chat while open in a terminal: the chat ran in a copy (a branch) folded into the card
const NOW = Date.now();
const main: LiveAgent = { id: 'main', parentId: null, type: 'main', description: '', task: '', status: 'idle' as never, startedAt: NOW - 60_000, tokens: 0, toolCalls: 0, children: 1 };
const sub: LiveAgent = { id: 'agent-x', sessionId: 'BRANCH01-aaaa', parentId: 'main', type: 'Explore', description: 'Look around', task: 'look', status: 'done', startedAt: NOW - 5000, endedAt: NOW - 1000, tokens: 10, toolCalls: 1, children: 0 };
const session: LiveSession = { id: 'ORIG0001-bbbb', name: 'Conversation', cwd: '/w', branch: 'main', source: 'cli', status: 'idle', startedAt: NOW - 600_000, lastEventAt: NOW, tokens: 100, costUsd: 1, agents: [main, sub],
  resumeId: 'BRANCH01-aaaa', branches: [{ id: 'BRANCH01-aaaa', startedAt: NOW - 300_000, lastEventAt: NOW - 1000, status: 'idle', tokens: 12_300, costUsd: 0.25 }] };
const ev = (id: string, ts: number, sessionId: string, agentId = 'main'): AvEvent => ({ id, ts, sessionId, agentId, kind: 'tool_call', tool: 'Bash', target: id });

describe('AgentDrawer: a conversation with a chat branch', () => {
  it('Open in terminal resumes the newest part (the branch); the copy badge is not shown', () => {
    const { container } = render(<AgentDrawer session={session} agent={main} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    expect(container.querySelector('.openterm .cmd')!.textContent).toBe("cd '/w' && claude --resume BRANCH01-aaaa");
    expect(container.textContent).not.toContain('⑂ copy');
  });
  it('a background session is still attached by its own id', () => {
    const bg = { ...session, kind: 'bg' as const, pid: 7 };
    const { container } = render(<AgentDrawer session={bg} agent={main} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    expect(container.querySelector('.openterm .cmd')!.textContent).toBe('claude attach ORIG0001');
  });
  it('lists the chat branches: short id, status, start, tokens, $ — and says the terminal does not see them', () => {
    const { container } = render(<AgentDrawer session={session} agent={main} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    const box = container.querySelector('.branches')!;
    expect(box.textContent).toContain('Chat branches');
    expect(box.textContent).toContain('BRANCH01');
    expect(box.textContent).toMatch(/completed/i);
    expect(box.textContent).toContain('12.3k');
    expect(box.textContent).toContain('$0.25');
    expect(box.textContent).toMatch(/terminal.*(does not|doesn't) see/i);
  });
  it('$ hidden (a plan without showCost): the branches list tokens, never $', () => {
    const { container } = render(<CostVisibleContext.Provider value={false}><AgentDrawer session={session} agent={main} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} /></CostVisibleContext.Provider>);
    const box = container.querySelector('.branches')!;
    expect(box.textContent).toContain('12.3k');
    expect(box.textContent).not.toContain('$');
  });
  it('a branch with no requests of its own: its real start time and "no messages of its own", not "0 tok · $0.00"', () => {
    const empty = { ...session, branches: [{ id: 'EMPTY001-cccc', startedAt: NOW - 6 * 3_600_000, lastEventAt: NOW - 5 * 3_600_000, status: 'ended' as const, tokens: 0, cacheReadTokens: 0, costUsd: 0 }] };
    const { container } = render(<AgentDrawer session={empty} agent={main} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    const box = container.querySelector('.branches')!;
    expect(box.textContent).toContain('started 6h ago');
    expect(box.textContent).toContain('no messages of its own');
    expect(box.textContent).not.toContain('0 tok');
    expect(box.textContent).not.toContain('$0.00');
  });
  it('journal rows from the branch carry a "⑂ chat" mark; live events of the branch are included', async () => {
    const load = vi.fn().mockResolvedValue([ev('orig-ev', NOW - 3000, 'ORIG0001-bbbb'), ev('br-ev', NOW - 2000, 'BRANCH01-aaaa')]);
    const { container } = render(<AgentDrawer session={session} agent={main} liveEvents={[ev('br-live', NOW - 500, 'BRANCH01-aaaa'), ev('other', NOW - 400, 'OTHER')]} loadEvents={load} onClose={() => {}} />);
    await screen.findByText('orig-ev');
    const rows = [...container.querySelectorAll('.jr')];
    const row = (t: string) => rows.find(r => r.textContent!.includes(t))!;
    expect(row('br-ev').textContent).toContain('⑂ chat');
    expect(row('br-live').textContent).toContain('⑂ chat');
    expect(row('orig-ev').textContent).not.toContain('⑂ chat');
    expect(container.textContent).not.toContain('other');
  });
  it('a sub-agent that ran in the branch loads its journal from the branch session', async () => {
    const load = vi.fn().mockResolvedValue([]);
    render(<AgentDrawer session={session} agent={sub} liveEvents={[]} loadEvents={load} onClose={() => {}} />);
    await waitFor(() => expect(load).toHaveBeenCalledWith({ sessionId: 'BRANCH01-aaaa', agentId: 'agent-x', limit: 500 }));
  });
});
