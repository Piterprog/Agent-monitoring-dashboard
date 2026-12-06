import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import type { AvEvent, LiveSession } from '@av/shared';

vi.mock('../api', () => ({ api: {
  chatStatus: vi.fn().mockResolvedValue({ available: true, running: [] }),
  get: vi.fn().mockResolvedValue({ models: [] }),
  chat: vi.fn(), chatStop: vi.fn(), chatAnswer: vi.fn(), chatAttach: vi.fn().mockResolvedValue(null), events: vi.fn().mockResolvedValue([]),
} }));
import { seenIn, AgentDrawer } from './AgentDrawer';

const main = { id: 'main', parentId: null, type: 'main', description: '', task: '', status: 'idle' as const, startedAt: 0, tokens: 0, toolCalls: 0, children: 0 };
const session: LiveSession = { id: 'S', name: 'web-shop fix', cwd: '/w', branch: '', source: 'cli', status: 'idle', startedAt: 0, lastEventAt: 0, tokens: 0, costUsd: 0, hasConversation: true, agents: [main] };
const talk: AvEvent[] = [{ sessionId: 'S', agentId: 'main', id: 'p1', ts: 1000, kind: 'prompt', target: 'Fix the flaky test' } as AvEvent];

afterEach(() => { document.body.classList.remove('docked'); });

describe('AgentDrawer as a page (the Chats screen)', () => {
  it('fills its place: no Close, no resize grip, the page is not docked', () => {
    render(<AgentDrawer layout="page" session={session} agent={main} liveEvents={talk} loadEvents={async () => talk} onClose={() => {}} />);
    expect(screen.getByRole('region', { name: 'Session web-shop fix' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    expect(screen.queryByRole('separator', { name: 'Resize panel' })).toBeNull();
    expect(document.body.classList.contains('docked')).toBe(false);
  });

  it('Esc does not close it (there is nothing to close back to)', () => {
    const onClose = vi.fn();
    render(<AgentDrawer layout="page" session={session} agent={main} liveEvents={talk} loadEvents={async () => talk} onClose={onClose} />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('with the side panel, Details is in it next to the chat (its first section), not a tab', async () => {
    localStorage.removeItem('av.chats.sideView');
    render(<AgentDrawer layout="page" side session={session} agent={main} liveEvents={talk} loadEvents={async () => talk} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByRole('tab', { name: /Chat/ })).toHaveAttribute('aria-selected', 'true'));
    expect(screen.queryByRole('tab', { name: 'Details' })).toBeNull();
    const panel = screen.getByRole('complementary', { name: 'Side panel' });
    fireEvent.click(within(panel).getByRole('button', { name: /Details/ }));
    expect(panel.textContent).toMatch(/Tool calls/);
  });

  it('without it, Details is a tab as in the panel', async () => {
    render(<AgentDrawer layout="page" session={session} agent={main} liveEvents={talk} loadEvents={async () => talk} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Details' })).toBeInTheDocument());
    expect(screen.queryByRole('complementary', { name: 'Side panel' })).toBeNull();
  });

  it('the panel on the Agents screen is unchanged: Close and the docked page', () => {
    render(<AgentDrawer session={session} agent={main} liveEvents={talk} loadEvents={async () => talk} onClose={() => {}} />);
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
    expect(document.body.classList.contains('docked')).toBe(true);
  });
});

describe('the side panel on Agents: watch here, talk in Chats', () => {
  it('a short header: a quiet Terminal button, no resume block or warning', () => {
    render(<AgentDrawer session={{ ...session, status: 'running' }} agent={main} liveEvents={talk} loadEvents={async () => talk} onClose={() => {}} />);
    expect(screen.getByRole('button', { name: 'Terminal' })).toHaveAttribute('title', expect.stringContaining('claude --resume'));
    expect(screen.queryByRole('button', { name: /Copy resume command/ })).toBeNull();
    expect(screen.queryByText(/open in another terminal/)).toBeNull();
  });

  it('the Chat tab reads the conversation; replying happens in Chats', async () => {
    const onReply = vi.fn();
    render(<AgentDrawer session={session} agent={main} liveEvents={talk} loadEvents={async () => talk} onClose={() => {}} onReply={onReply} />);
    await waitFor(() => expect(screen.getByRole('tab', { name: /Chat/ })).toHaveAttribute('aria-selected', 'true'));
    expect(screen.queryByLabelText('Message to this session')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Reply in Chats/ }));
    expect(onReply).toHaveBeenCalledWith('S');
  });

  it('the header opens the session in Chats too (also before there is a conversation)', () => {
    const onReply = vi.fn();
    render(<AgentDrawer session={session} agent={main} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} onReply={onReply} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open in Chats' }));
    expect(onReply).toHaveBeenCalledWith('S');
  });

  it('a sub-agent has neither (it cannot be chatted with)', () => {
    const sub = { ...main, id: 'A1', parentId: 'main', type: 'Explore', description: 'Research' };
    render(<AgentDrawer session={{ ...session, agents: [main, sub] }} agent={sub} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} onReply={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Open in Chats' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Terminal' })).toBeNull();
  });

  it('in Chats a session with nothing said yet (only a /command, or just started) still has its Chat and the box', async () => {
    render(<AgentDrawer layout="page" session={session} agent={main} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} onReply={vi.fn()} />);
    expect(await screen.findByRole('tab', { name: /Chat/ })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByLabelText('Message to this session')).toBeInTheDocument();
  });

  it('in Chats the box has no "Open in a window": you are already where you talk', async () => {
    render(<AgentDrawer layout="page" session={session} agent={main} liveEvents={talk} loadEvents={async () => talk} onClose={() => {}} onReply={vi.fn()} onChat={vi.fn()} />);
    await waitFor(() => expect(screen.getByLabelText('Message to this session')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /Open in a window/ })).toBeNull();
  });

  it('in Chats (page) the message box stays', async () => {
    render(<AgentDrawer layout="page" session={session} agent={main} liveEvents={talk} loadEvents={async () => talk} onClose={() => {}} onReply={vi.fn()} />);
    await waitFor(() => expect(screen.getByLabelText('Message to this session')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /Reply in Chats/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open in Chats' })).toBeNull();
  });
});

describe('Chats header: no model / mode badges (the message box below shows and sets them)', () => {
  it('page: no badges in the header; the panel keeps them', () => {
    const s = { ...session, permissionMode: 'auto' };
    const a = { ...main, model: 'claude-opus-5-5' };
    const { container, unmount } = render(<AgentDrawer layout="page" session={s} agent={a} liveEvents={talk} loadEvents={async () => talk} onClose={() => {}} />);
    expect(container.querySelector('.hd .mbadge')).toBeNull();
    expect(container.querySelector('.hd .sub')!.textContent).not.toMatch(/auto mode/i);
    unmount();
    const p = render(<AgentDrawer session={s} agent={a} liveEvents={talk} loadEvents={async () => talk} onClose={() => {}} />);
    expect(p.container.querySelector('.hd .mbadge')).not.toBeNull();
  });
});

describe('a question from a run started here is answered here, not in a terminal', () => {
  it('Chats: no "switch to the terminal" box — the question waits in the chat below', async () => {
    const { api } = await import('../api');
    (api.chatStatus as any).mockResolvedValue({ available: true, running: ['S'] });
    render(<AgentDrawer layout="page" session={{ ...session, status: 'waiting' }} agent={{ ...main, status: 'waiting' }} liveEvents={talk} loadEvents={async () => talk} onClose={() => {}} />);
    await waitFor(() => expect(api.chatStatus).toHaveBeenCalled());
    await new Promise(r => setTimeout(r, 0));
    expect(screen.queryByText(/Switch to the terminal/)).toBeNull();
    expect(screen.queryByText(/Waiting for your permission/)).toBeNull();
  });
  it('the Agents panel says to answer it in Chats', async () => {
    const { api } = await import('../api');
    (api.chatStatus as any).mockResolvedValue({ available: true, running: ['S'] });
    const onReply = vi.fn();
    render(<AgentDrawer session={{ ...session, status: 'waiting' }} agent={{ ...main, status: 'waiting' }} liveEvents={talk} loadEvents={async () => talk} onClose={() => {}} onReply={onReply} />);
    expect(await screen.findByText(/Claude asks you in the chat/)).toBeInTheDocument();
    expect(screen.queryByText(/Switch to the terminal/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Answer in Chats' }));
    expect(onReply).toHaveBeenCalledWith('S');
  });
});

describe('a sent message is recognised in the transcript (so it is shown once)', () => {
  it('also when it came with pictures: the transcript says [Image] in front', async () => {
    const { promptKey } = await import('./AgentDrawer');
    expect(promptKey('[Image] What is  this?')).toBe(promptKey('What is this?'));
    expect(promptKey('[Image ×2] compare')).toBe(promptKey('compare'));
    expect(promptKey('[Image #1] look')).toBe(promptKey('[Image #1] look'));
  });
});

describe('Use again (Chats)', () => {
  it('puts your earlier message in the box', async () => {
    const { api } = await import('../api');
    (api.chatStatus as any).mockResolvedValue({ available: true, running: [] });
    render(<AgentDrawer layout="page" session={session} agent={main} liveEvents={talk} loadEvents={async () => talk} onClose={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Use again' }));
    await waitFor(() => expect(screen.getByLabelText('Message to this session')).toHaveValue('Fix the flaky test'));
  });
  it('the Agents panel (read-only) has no Use again', async () => {
    render(<AgentDrawer session={session} agent={main} liveEvents={talk} loadEvents={async () => talk} onClose={() => {}} />);
    await screen.findAllByRole('button', { name: 'Copy message' });
    expect(screen.queryByRole('button', { name: 'Use again' })).toBeNull();
  });
});

describe('the Chats page header keeps to what helps', () => {
  it('no counts on the tabs: Chat · Details · Activity', () => {
    render(<AgentDrawer layout="page" session={session} agent={main} liveEvents={talk} loadEvents={async () => talk} onClose={() => {}} />);
    expect(screen.getAllByRole('tab').map(t => t.textContent)).toEqual(['Chat', 'Details', 'Activity']);
  });

  it('"continues …" only when the earlier conversation had another name', async () => {
    const { api } = await import('../api');
    (api.get as ReturnType<typeof vi.fn>).mockImplementation(async (url: string) => (url.includes('OLD1') ? { summary: { name: 'web-shop fix' } } : url.includes('OLD2') ? { summary: { name: 'cart work' } } : { models: [] }));
    const { unmount } = render(<AgentDrawer layout="page" session={{ ...session, continuesFrom: 'OLD1' }} agent={main} liveEvents={talk} loadEvents={async () => talk} onClose={() => {}} />);
    await new Promise(r => setTimeout(r, 20));
    expect(screen.queryByText(/continues/)).toBeNull();
    unmount();
    render(<AgentDrawer layout="page" session={{ ...session, continuesFrom: 'OLD2' }} agent={main} liveEvents={talk} loadEvents={async () => talk} onClose={() => {}} />);
    expect(await screen.findByText(/continues cart work/)).toBeInTheDocument();
  });
});

describe('a long chat name', () => {
  it('is one line cut with … (the whole name in its tooltip), so the header stays one row', () => {
    const long = 'PRJ-123 : Tracing for every service in the platform with a long tail';
    const { container } = render(<AgentDrawer layout="page" session={{ ...session, name: long }} agent={main} liveEvents={talk} loadEvents={async () => talk} onClose={() => {}} />);
    const n = container.querySelector('.hd h3 .hname')!;
    expect(n.textContent).toBe(long);
    expect(n.getAttribute('title')).toBe(long);
  });
});

describe('seenIn: a finished chat turn the transcript already shows is not repeated', () => {
  const row = (text: string, ts: number) => ({ type: 'prompt' as const, id: text, ts, text });
  it('the same words, sent then', () => {
    expect(seenIn([row('fix the bug', 1000)], 'fix the bug', 900)).toBe(true);
    expect(seenIn([row('fix the bug', 1000)], 'other', 900)).toBe(false);
  });
  it('a /command shows under Claude Code’s own name (/cost is written as /usage): any command after it counts', () => {
    expect(seenIn([row('/usage', 1000)], '/cost', 900)).toBe(true);
    expect(seenIn([row('/usage', 1000)], '/cost', 200_000)).toBe(false);
    expect(seenIn([row('hello', 1000)], '/cost', 900)).toBe(false);
    expect(seenIn([row('/compact', 1000)], '/compact keep the plan', 900)).toBe(true); // its arguments are never kept
  });
});
