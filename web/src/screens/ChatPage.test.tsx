import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { AvEvent, LiveSession } from '@av/shared';

vi.mock('../api', () => ({ api: {
  chatStatus: vi.fn().mockResolvedValue({ available: true }),
  get: vi.fn().mockResolvedValue({ models: [] }),
  events: vi.fn().mockResolvedValue([
    { id: 'p1', ts: 1000, sessionId: 'S', agentId: 'main', kind: 'prompt', target: 'what is broken?' },
    { id: 'n1', ts: 2000, sessionId: 'S', agentId: 'main', kind: 'narration', snippet: 'The **login** check.' },
    { id: 't1', ts: 2500, sessionId: 'S', agentId: 'main', kind: 'tool_call', tool: 'Bash', target: 'ls' },
  ]),
  chat: vi.fn(), chatStop: vi.fn(), chatAnswer: vi.fn(), chatAttach: vi.fn().mockResolvedValue(null),
} }));
import { ChatPage } from './ChatPage';

const sess = (p: Partial<LiveSession> = {}): LiveSession => ({ id: 'S', name: 'fix login', cwd: '/w', branch: '', source: 'cli', status: 'idle', startedAt: 0, lastEventAt: Date.now(), tokens: 0, costUsd: 0, agents: [], hasConversation: true, ...p });

describe('ChatPage (#/chat/<id>, its own browser window)', () => {
  it('only that session: its name and status, the recent conversation and the chat box', async () => {
    const live: AvEvent[] = [{ id: 'n2', ts: 3000, sessionId: 'S', agentId: 'main', kind: 'narration', snippet: 'Fixed it.' }, { id: 'x', ts: 3000, sessionId: 'OTHER', agentId: 'main', kind: 'narration', snippet: 'not mine' }];
    const { container } = render(<ChatPage id="S" session={sess()} loaded events={live} />);
    expect(screen.getByRole('heading', { name: /fix login/ })).toBeInTheDocument();
    expect(screen.getByText('Completed')).toBeInTheDocument();
    expect(await screen.findByText('what is broken?')).toBeInTheDocument();
    expect(screen.getByText('login')).toBeInTheDocument(); // markdown
    expect(screen.getByText('Fixed it.')).toBeInTheDocument();
    expect(screen.queryByText('not mine')).toBeNull();
    expect(screen.queryByText('ls')).toBeNull(); // tool calls are not the conversation
    const texts = [...container.querySelectorAll('.cp-conv .turn')].map(t => t.textContent);
    expect(texts[0]).toContain('what is broken?'); // oldest first, like a chat
    expect(screen.getByLabelText('Message to this session')).toBeInTheDocument();
    expect(container.querySelector('header nav, .tabs')).toBeNull();
    expect(document.title).toContain('fix login');
  });
  it('a fork you made starts with the conversation it was forked from (the server sends those lines under the original id)', async () => {
    const { api } = await import('../api');
    vi.mocked(api.events).mockResolvedValueOnce([
      { id: 'o1', ts: 1000, sessionId: 'ORIG', agentId: 'main', kind: 'prompt', target: 'remember PINEAPPLE' },
      { id: 'f1', ts: 5000, sessionId: 'F', agentId: 'main', kind: 'prompt', target: 'which word?' },
    ] as AvEvent[]);
    render(<ChatPage id="F" session={sess({ id: 'F', forkOf: 'ORIG', forkOwn: true })} loaded events={[]} />);
    expect(await screen.findByText('which word?')).toBeInTheDocument();
    expect(screen.getByText('remember PINEAPPLE')).toBeInTheDocument();
  });
  it('a file edit shows as in the terminal: Update(path) and what it changed (other tool calls stay out)', () => {
    const live: AvEvent[] = [
      { id: 'c1', ts: 3000, sessionId: 'S', agentId: 'main', kind: 'tool_call', tool: 'Edit', target: '/w/src/a.ts', callId: 'ue' },
      { id: 'r1', ts: 3100, sessionId: 'S', agentId: 'main', kind: 'tool_result', callId: 'ue', ok: true, added: 4, removed: 1 }];
    render(<ChatPage id="S" session={sess()} loaded events={live} />);
    expect(screen.getByRole('group', { name: /Update.*a\.ts/ }).textContent).toMatch(/Added 4 lines, removed 1 line/);
  });
  it('a blank answer (an image only) is no empty bubble', () => {
    const { container } = render(<ChatPage id="S" session={sess()} loaded events={[{ id: 'b1', ts: 3000, sessionId: 'S', agentId: 'main', kind: 'narration', snippet: ' ' }, { id: 'b2', ts: 3100, sessionId: 'S', agentId: 'main', kind: 'narration', snippet: '(no content)' }]} />);
    expect(container.querySelectorAll('.cp-conv .bot')).toHaveLength(0);
  });
  it('an API error is a failure line, not an answer', () => {
    const live: AvEvent[] = [{ id: 'e1', ts: 3000, sessionId: 'S', agentId: 'main', kind: 'narration', tool: 'ApiError', snippet: 'Login expired · Please run /login' }];
    const { container } = render(<ChatPage id="S" session={sess()} loaded events={live} />);
    const row = screen.getByText(/Login expired/).closest('.cfail');
    expect(row).not.toBeNull();
    expect(container.querySelector('.bot .cfail, .bot')?.textContent ?? '').not.toContain('Login expired');
  });
  it('opens scrolled to the newest message', async () => {
    const { container } = render(<ChatPage id="S" session={sess()} loaded events={[]} />);
    const box = container.querySelector<HTMLElement>('.cp-conv')!;
    Object.defineProperty(box, 'scrollHeight', { configurable: true, value: 900 });
    await screen.findByText('what is broken?');
    await vi.waitFor(() => expect(box.scrollTop).toBe(900));
  });
  it('says so when the session is not in the dashboard', () => {
    render(<ChatPage id="S" session={undefined} loaded events={[]} />);
    expect(screen.getByText(/not in the dashboard/i)).toBeInTheDocument();
  });
  it('waits for the live data before saying anything is missing', () => {
    render(<ChatPage id="S" session={undefined} loaded={false} events={[]} />);
    expect(screen.getByText(/Loading/)).toBeInTheDocument();
  });
});
