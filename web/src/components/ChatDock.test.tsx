import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, within } from '@testing-library/react';
import type { LiveSession } from '@av/shared';

vi.mock('../api', () => ({ api: {
  chatStatus: vi.fn().mockResolvedValue({ available: true }),
  get: vi.fn().mockResolvedValue({ models: [] }),
  chat: vi.fn(), chatStop: vi.fn(), chatAnswer: vi.fn(), chatAttach: vi.fn().mockResolvedValue(null),
} }));
import { ChatDock } from './ChatDock';
import { chatStore, CHATS_KEY, openChatWindow } from '../chatDock';

const sess = (id: string, p: Partial<LiveSession> = {}): LiveSession => ({ id, name: `name ${id}`, cwd: '/w', branch: '', source: 'cli', status: 'idle', startedAt: 0, lastEventAt: Date.now(), tokens: 0, costUsd: 0, agents: [], hasConversation: true, ...p });
const win = (id: string) => document.querySelector<HTMLElement>(`.chatwin[data-sid="${id}"]`);

describe('ChatDock', () => {
  beforeEach(() => { localStorage.clear(); act(() => chatStore.set([])); Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1600 }); });

  it('one floating window per open session: name, status, Minimize, Close, Open in new window, and the chat itself', async () => {
    render(<ChatDock sessions={[sess('A', { model: 'claude-opus-5-5' }), sess('B', { status: 'running' })]} />);
    act(() => { openChatWindow('A'); openChatWindow('B'); });
    const a = win('A')!, b = win('B')!;
    expect(a.getAttribute('role')).toBe('dialog');
    expect(a.getAttribute('aria-modal')).toBeNull(); // not a modal: the graph stays usable
    expect(within(a).getByText('name A')).toBeInTheDocument();
    expect(within(a).getByText('Completed')).toBeInTheDocument();
    expect(within(b).getByText('Working')).toBeInTheDocument();
    // header: the state pill, then model and mode as one quiet line of text — no boxed badges to squeeze
    expect(a.querySelector('.cw-h .mbadge')).toBeNull();
    expect(a.querySelector('.cw-h .permbadge')).toBeNull();
    expect(a.querySelector('.cw-h .cw-meta')!.textContent).toBe('Opus 5.5');
    for (const n of ['Minimize', 'Close', 'Open in new window']) expect(within(a).getByRole('button', { name: new RegExp(n) })).toBeInTheDocument();
    await vi.waitFor(() => expect(within(a).getByLabelText('Message to this session')).not.toBeDisabled());
    // a running session keeps its own words
    expect(within(b).getByLabelText('Message to this session')).toHaveAttribute('placeholder', expect.stringMatching(/Claude is working — write now, it goes when Claude finishes/));
    // newest first = rightmost (the dock lays out row-reverse)
    expect([...document.querySelectorAll('.chatwin')].map(e => e.getAttribute('data-sid'))).toEqual(['B', 'A']);
  });

  it('Minimize keeps only the header bar (the chat stays mounted, so a running reply goes on) and is remembered', () => {
    render(<ChatDock sessions={[sess('A')]} />);
    act(() => openChatWindow('A'));
    fireEvent.click(within(win('A')!).getByRole('button', { name: /Minimize/ }));
    expect(win('A')!.classList.contains('min')).toBe(true);
    expect(win('A')!.querySelector('.chat-compose')).not.toBeNull();
    expect(JSON.parse(localStorage.getItem(CHATS_KEY)!)).toEqual([{ id: 'A', min: true }]);
    fireEvent.click(within(win('A')!).getByRole('button', { name: /Restore/ }));
    expect(win('A')!.classList.contains('min')).toBe(false);
  });

  it('a minimized window shows when the session needs you', () => {
    render(<ChatDock sessions={[sess('A', { status: 'waiting' })]} />);
    act(() => { openChatWindow('A'); });
    fireEvent.click(within(win('A')!).getByRole('button', { name: /Minimize/ }));
    expect(win('A')!.classList.contains('cw-attn')).toBe(true);
    expect(within(win('A')!).getByText('Approval needed')).toBeInTheDocument();
  });

  it('Close removes the window; Esc closes only the focused chat window', async () => {
    render(<ChatDock sessions={[sess('A'), sess('B')]} />);
    act(() => { openChatWindow('A'); openChatWindow('B'); });
    await vi.waitFor(() => expect(win('A')!.querySelector('textarea')).not.toBeDisabled());
    act(() => win('A')!.querySelector('textarea')!.focus());
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(win('A')).toBeNull();
    expect(win('B')).not.toBeNull();
    // nothing focused in a chat window: Esc leaves it alone
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(win('B')).not.toBeNull();
    fireEvent.click(within(win('B')!).getByRole('button', { name: /Close/ }));
    expect(win('B')).toBeNull();
  });

  it('Open in new window opens #/chat/<id> in its own browser window and leaves the dock', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    render(<ChatDock sessions={[sess('A')]} />);
    act(() => openChatWindow('A'));
    fireEvent.click(within(win('A')!).getByRole('button', { name: /Open in new window/ }));
    expect(open).toHaveBeenCalledWith(expect.stringMatching(/#\/chat\/A$/), 'av-chat-A', expect.stringContaining('popup'));
    expect(win('A')).toBeNull();
    open.mockRestore();
  });

  it('windows that do not fit collapse into a "+N chats" chip; picking one brings it to the front', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 900 });
    render(<ChatDock sessions={[sess('A'), sess('B'), sess('C')]} />);
    act(() => { openChatWindow('A'); openChatWindow('B'); openChatWindow('C'); });
    expect([...document.querySelectorAll('.chatwin')].map(e => e.getAttribute('data-sid'))).toEqual(['C', 'B']);
    const chip = screen.getByRole('button', { name: /\+1 chat/ });
    fireEvent.click(chip);
    fireEvent.click(screen.getByRole('menuitem', { name: /name A/ }));
    expect([...document.querySelectorAll('.chatwin')].map(e => e.getAttribute('data-sid'))).toEqual(['A', 'C']);
  });

  it('the side panel takes room: fewer windows fit', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1300 });
    const { rerender } = render(<ChatDock sessions={[sess('A'), sess('B'), sess('C')]} />);
    act(() => { openChatWindow('A'); openChatWindow('B'); openChatWindow('C'); });
    expect(document.querySelectorAll('.chatwin').length).toBe(3);
    rerender(<ChatDock sessions={[sess('A'), sess('B'), sess('C')]} reserveRight={480} />);
    expect(document.querySelectorAll('.chatwin').length).toBe(1);
  });

  it('a saved window whose session is gone is not drawn', () => {
    render(<ChatDock sessions={[sess('A')]} />);
    act(() => { openChatWindow('GONE'); openChatWindow('A'); });
    expect(win('GONE')).toBeNull();
    expect(win('A')).not.toBeNull();
  });
});
