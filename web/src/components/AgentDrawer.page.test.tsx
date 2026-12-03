import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { AvEvent, LiveSession } from '@av/shared';

vi.mock('../api', () => ({ api: {
  chatStatus: vi.fn().mockResolvedValue({ available: true, running: [] }),
  get: vi.fn().mockResolvedValue({ models: [] }),
  chat: vi.fn(), chatStop: vi.fn(), chatAnswer: vi.fn(), chatAttach: vi.fn().mockResolvedValue(null), events: vi.fn().mockResolvedValue([]),
} }));
import { AgentDrawer } from './AgentDrawer';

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

  it('with the side column, Details sits next to the chat: both show, Details is no tab', async () => {
    render(<AgentDrawer layout="page" side session={session} agent={main} liveEvents={talk} loadEvents={async () => talk} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByRole('tab', { name: /Chat/ })).toHaveAttribute('aria-selected', 'true'));
    expect(screen.queryByRole('tab', { name: 'Details' })).toBeNull();
    const details = screen.getByRole('complementary', { name: 'Details' });
    expect(details).toBeVisible();
    expect(details.textContent).toMatch(/Tool calls/);
  });

  it('without it, Details is a tab as in the panel', async () => {
    render(<AgentDrawer layout="page" session={session} agent={main} liveEvents={talk} loadEvents={async () => talk} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Details' })).toBeInTheDocument());
    expect(screen.queryByRole('complementary', { name: 'Details' })).toBeNull();
  });

  it('the panel on the Agents screen is unchanged: Close and the docked page', () => {
    render(<AgentDrawer session={session} agent={main} liveEvents={talk} loadEvents={async () => talk} onClose={() => {}} />);
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
    expect(document.body.classList.contains('docked')).toBe(true);
  });
});
