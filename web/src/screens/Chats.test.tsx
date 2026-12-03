import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import type { LiveSession } from '@av/shared';

vi.mock('../api', () => ({ api: {
  chatStatus: vi.fn().mockResolvedValue({ available: true, running: [] }),
  get: vi.fn().mockResolvedValue({ models: [] }),
  chat: vi.fn(), chatStop: vi.fn(), chatAnswer: vi.fn(), chatAttach: vi.fn().mockResolvedValue(null), events: vi.fn().mockResolvedValue([]),
} }));
import { Chats, projectsOf } from './Chats';
import { NEW_SESSION_EVENT } from '../components/NewSession';

const NOW = Date.now();
const main = { id: 'main', parentId: null, type: 'main', description: '', task: '', status: 'idle' as const, startedAt: 0, tokens: 0, toolCalls: 0, children: 0 };
const ses = (id: string, name: string, cwd: string, ago: number, p: Partial<LiveSession> = {}): LiveSession =>
  ({ id, name, cwd, branch: '', source: 'cli', status: 'idle', startedAt: 0, lastEventAt: NOW - ago, tokens: 0, costUsd: 0, agents: [main], ...p });
const list = [
  ses('a1', 'Refactor cart store', '/Users/me/web-shop', 2 * 3_600_000),
  ses('b1', 'Per-tenant rate limits', '/Users/me/api-gateway', 25 * 60_000),
  ses('a2', 'Fix checkout totals', '/Users/me/web-shop', 60_000, { status: 'running' }),
  ses('a3', 'Add Stripe webhooks', '/Users/me/web-shop', 5 * 60_000, { status: 'waiting' }),
];
const base = { events: [], loadEvents: async () => [] };

beforeEach(() => { try { localStorage.clear(); } catch { /* none */ } });

describe('projectsOf', () => {
  it('groups chats by folder, newest activity first, newest chat first inside', () => {
    const p = projectsOf(list, '');
    expect(p.map(x => x.name)).toEqual(['web-shop', 'api-gateway']);
    expect(p[0]!.sessions.map(s => s.id)).toEqual(['a2', 'a3', 'a1']);
  });
  it('search looks at the name, the folder and the branch', () => {
    expect(projectsOf(list, 'tenant').map(x => x.name)).toEqual(['api-gateway']);
    expect(projectsOf(list, 'web-shop')[0]!.sessions).toHaveLength(3);
    expect(projectsOf([ses('x', 'X', '/r', 0, { branch: 'fix/totals' })], 'totals')).toHaveLength(1);
  });
});

describe('Chats screen', () => {
  it('lists each project with its chats; the newest one is open by default', () => {
    render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} />);
    const nav = screen.getByRole('navigation', { name: 'Chats' });
    const web = within(nav).getByRole('list', { name: 'web-shop' });
    expect(within(web).getAllByRole('button').map(b => b.textContent)).toEqual([
      expect.stringContaining('Fix checkout totals'), expect.stringContaining('Add Stripe webhooks'), expect.stringContaining('Refactor cart store')]);
    expect(screen.getByRole('region', { name: 'Session Fix checkout totals' })).toBeInTheDocument();
    expect(within(web).getByRole('button', { name: /Fix checkout totals/ })).toHaveAttribute('aria-current', 'true');
  });

  it('a chat waiting for you says so in the list', () => {
    render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} />);
    expect(screen.getByRole('button', { name: /Add Stripe webhooks/ }).textContent).toMatch(/Approval/);
  });

  it('a click opens that chat', () => {
    const onFocus = vi.fn();
    render(<Chats {...base} sessions={list} focus={null} onFocus={onFocus} />);
    fireEvent.click(screen.getByRole('button', { name: /Per-tenant rate limits/ }));
    expect(onFocus).toHaveBeenCalledWith({ sessionId: 'b1', agentId: 'main', pane: 'chat' });
  });

  it('the focused session is the one shown', () => {
    render(<Chats {...base} sessions={list} focus={{ sessionId: 'b1', agentId: 'main' }} onFocus={() => {}} />);
    expect(screen.getByRole('region', { name: 'Session Per-tenant rate limits' })).toBeInTheDocument();
  });

  it('+ on a project starts a new session in its folder', () => {
    const h = vi.fn();
    window.addEventListener(NEW_SESSION_EVENT, h);
    render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'New session in api-gateway' }));
    window.removeEventListener(NEW_SESSION_EVENT, h);
    expect((h.mock.calls[0]![0] as CustomEvent).detail).toEqual({ cwd: '/Users/me/api-gateway' });
  });

  it('the search box filters the list', () => {
    render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} />);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search chats' }), { target: { value: 'tenant' } });
    expect(screen.queryByRole('list', { name: 'web-shop' })).toBeNull();
    expect(screen.getByRole('list', { name: 'api-gateway' })).toBeInTheDocument();
  });

  it('a long project shows five chats and Show N more', () => {
    const many = Array.from({ length: 8 }, (_, i) => ses(`m${i}`, `Chat ${i}`, '/Users/me/big', i * 60_000));
    render(<Chats {...base} sessions={many} focus={null} onFocus={() => {}} />);
    const big = screen.getByRole('list', { name: 'big' });
    expect(within(big).getAllByRole('button')).toHaveLength(5);
    fireEvent.click(screen.getByRole('button', { name: 'Show 3 more' }));
    expect(within(big).getAllByRole('button')).toHaveLength(8);
  });

  it('the Details column can be hidden, and stays hidden next time', () => {
    const { unmount } = render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} />);
    const t = screen.getByRole('button', { name: 'Details' });
    expect(t).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('complementary', { name: 'Details' })).toBeInTheDocument();
    fireEvent.click(t);
    expect(screen.queryByRole('complementary', { name: 'Details' })).toBeNull();
    unmount();
    render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} />);
    expect(screen.getByRole('button', { name: 'Details' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('no sessions: says so and offers New session', () => {
    const h = vi.fn();
    window.addEventListener(NEW_SESSION_EVENT, h);
    render(<Chats {...base} sessions={[]} focus={null} onFocus={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'New session' }));
    window.removeEventListener(NEW_SESSION_EVENT, h);
    expect(screen.getByText(/No chats yet/)).toBeInTheDocument();
    expect(h).toHaveBeenCalled();
  });
});
