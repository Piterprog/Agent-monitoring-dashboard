import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import type { LiveSession } from '@av/shared';

vi.mock('../api', () => ({ api: {
  chatStatus: vi.fn().mockResolvedValue({ available: true, running: ['S'] }),
  get: vi.fn().mockImplementation((url: string) => Promise.resolve(url.startsWith('/api/sessions/') ? { costBreakdown: {
    input: { tokens: 1200, usd: 0.005 }, output: { tokens: 322_555, usd: 6.45 }, cacheWrite: { tokens: 932_511, usd: 6.81 }, cacheRead: { tokens: 220_543_059, usd: 44.11 } } } : { models: [] })),
  chat: vi.fn(), chatStop: vi.fn(), chatAnswer: vi.fn(), chatAttach: vi.fn().mockResolvedValue(null), events: vi.fn().mockResolvedValue([]),
} }));
import { AgentDrawer } from './AgentDrawer';

const main = { id: 'main', parentId: null, type: 'main', description: '', task: '', status: 'running' as const, startedAt: 0, tokens: 0, toolCalls: 0, children: 0 };
const session: LiveSession = { id: 'S', name: 'qa', cwd: '/w', branch: '', source: 'sdk', status: 'running', startedAt: 0, lastEventAt: 0, tokens: 0, costUsd: 0, hasConversation: true, agents: [main] };

describe('AgentDrawer + dashboard chat', () => {
  it('a session run by the dashboard chat is not "open in another terminal"', async () => {
    render(<AgentDrawer session={session} agent={main} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText(/running from this dashboard's chat/i)).toBeInTheDocument());
    expect(screen.queryByText(/open in another terminal/)).toBeNull();
  });
  it('the chat is not inside the panel any more: a Chat button next to Open in terminal opens it in its own window', async () => {
    const onChat = vi.fn();
    const { container } = render(<AgentDrawer session={{ ...session, status: 'idle' }} agent={main} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} onChat={onChat} />);
    expect(container.querySelector('.chat')).toBeNull();
    expect(screen.queryByLabelText('Message to this session')).toBeNull();
    const btn = screen.getByRole('button', { name: /^Chat/ });
    expect(btn.closest('.hd')).not.toBeNull();
    fireEvent.click(btn);
    expect(onChat).toHaveBeenCalledWith('S');
  });
  it('a sub-agent cannot be chatted with: its panel has no Chat button', () => {
    const sub = { ...main, id: 'A1', parentId: 'main', type: 'Explore', description: 'Research' };
    render(<AgentDrawer session={{ ...session, agents: [main, sub] }} agent={sub} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} onChat={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /^Chat/ })).toBeNull();
  });
  it('the session panel shows where the cost goes, so the tokens and the dollars add up', async () => {
    const { container } = render(<AgentDrawer session={{ ...session, tokens: 1_256_266, costUsd: 57.37 }} agent={main} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    await waitFor(() => expect(container.querySelector('.costsplit')).not.toBeNull());
    const t = container.querySelector('.costsplit')!.textContent!;
    expect(t).toMatch(/Cache reads.*220\.5M.*\$44\.11.*77%/s);
    expect(t).toMatch(/Output.*322\.6k.*\$6\.45/s);
  });
  it('$ hidden (a plan without showCost): the split shows tokens and the share of usage, no $', async () => {
    const { container } = render(<CostVisibleContext.Provider value={false}><AgentDrawer session={{ ...session, tokens: 1_256_266, costUsd: 57.37 }} agent={main} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} /></CostVisibleContext.Provider>);
    await waitFor(() => expect(container.querySelector('.costsplit')).not.toBeNull());
    const t = container.querySelector('.costsplit')!.textContent!;
    // the token count says it is tokens, so a big count next to a smaller share is not read as a contradiction
    expect(t).toMatch(/Cache reads.*220\.5M tok.*77%/s);
    expect(container.querySelector('.costsplit > i')!.textContent).toBe('Share of usage, by token type');
    expect(t).not.toContain('$');
  });
});
import { CostVisibleContext } from '../plan';


describe('AgentDrawer: write from the Chat tab', () => {
  const m = { sessionId: 'S', agentId: 'main' };
  const talk = [
    { ...m, id: 'p1', ts: 1000, kind: 'prompt' as const, target: 'Fix the flaky test' },
    { ...m, id: 'n1', ts: 2000, kind: 'narration' as const, snippet: 'Found it.' },
  ];
  const idle = { ...session, status: 'idle' as const };
  const open = (onChat = vi.fn()) => render(<AgentDrawer session={idle} agent={main} liveEvents={talk} loadEvents={async () => []} onClose={() => {}} onChat={onChat} />);

  it('the Chat tab has the message box under the conversation, outside its scroll', async () => {
    const { container } = open();
    const box = await screen.findByLabelText('Message to this session');
    expect(box.closest('#dpane-chat')).not.toBeNull();
    expect(box.closest('.dscroll')).toBeNull();
    expect(box.closest('.dcompose')).not.toBeNull();
    expect(container.querySelector('#dpane-chat .dscroll')!.textContent).toContain('Fix the flaky test');
  });

  it('the header Chat button goes to the Chat tab and puts the cursor in the box (no window)', async () => {
    const onChat = vi.fn();
    open(onChat);
    fireEvent.click(screen.getByRole('tab', { name: /Details/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Chat/ }));
    expect(screen.getByRole('tab', { name: /Chat/ })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Message to this session')));
    expect(onChat).not.toHaveBeenCalled();
  });

  it('while this chat is open in its own window, the tab says so instead of a second box', async () => {
    const { openChatWindow, closeChatWindow } = await import('../chatDock');
    openChatWindow('S');
    try {
      open();
      expect(screen.queryByLabelText('Message to this session')).toBeNull();
      expect(screen.getByText(/open in its own window/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Show it/ })).toBeInTheDocument();
    } finally { closeChatWindow('S'); }
  });
});
