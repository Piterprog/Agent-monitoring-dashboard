import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import type { LibraryEntry, LiveSession, Tip } from '@av/shared';

const library: LibraryEntry[] = [
  { id: 'compact', topic: 'context', title: 'Compact with a focus', body: '/compact summarises the conversation to free context.', action: { kind: 'command', text: '/compact' }, docUrl: 'https://code.claude.com/docs/en/context-window', verified: '2026-12-03' },
  { id: 'parallel', topic: 'agents', title: 'Run sub-agents in parallel', body: 'Ask for separate sub-agents per area.', action: { kind: 'prompt', text: 'Use parallel sub-agents' }, docUrl: 'https://code.claude.com/docs/en/sub-agents', verified: '2026-12-03' },
  { id: 'plugins', topic: 'plugins', title: 'Plugins from the official marketplace', body: '/plugin opens the manager.', docUrl: 'https://code.claude.com/docs/en/plugins/install', verified: '2026-12-03' },
];
vi.mock('../api', () => ({ api: { tipLibrary: vi.fn(() => Promise.resolve(library)), tipsPicked: vi.fn(() => Promise.resolve([{ rule: 'plugin-match', subject: 'typescript-lsp', at: 1, text: 'Installed typescript-lsp' }])) } }));
import { Tips } from './Tips';

const tip = (o: Partial<Tip>): Tip => ({ key: 'k', rule: 'ctx-high', level: 'tip', topic: 'context', subject: '*', title: 'Compact at this breakpoint', why: 'w', action: { kind: 'command', text: '/compact' }, docUrl: 'https://code.claude.com/docs/en/x', firedAt: 1, ...o });
const sess = { id: 'S', name: 'Fix login', cwd: '/w/app', status: 'idle', startedAt: 0, agents: [] } as unknown as LiveSession;
const h = { act: vi.fn(), mute: vi.fn(), ask: vi.fn(), askDisabled: () => undefined, claim: vi.fn() };

describe('Tips screen', () => {
  it('nothing to fix: the empty state, the Library still there', async () => {
    render(<Tips tips={[]} sessions={[]} handlers={h} onOpenSession={() => {}} />);
    expect(screen.getByText('Nothing to fix right now. Tips appear here when your sessions show a habit worth changing.')).toBeInTheDocument();
    expect(await screen.findByText('Compact with a focus')).toBeInTheDocument();
  });
  it('For you now groups tips by session (its name opens it) and across sessions', () => {
    const onOpen = vi.fn();
    render(<Tips tips={[tip({ key: 'a', sessionId: 'S' }), tip({ key: 'b', title: 'Pick the model per task', rule: 'model-mix' })]} sessions={[sess]} handlers={h} onOpenSession={onOpen} />);
    const now = screen.getByRole('region', { name: 'For you now' });
    fireEvent.click(within(now).getByRole('button', { name: /Fix login/ }));
    expect(onOpen).toHaveBeenCalledWith('S');
    expect(within(now).getByText('Across your sessions')).toBeInTheDocument();
    expect(within(now).getByText('Pick the model per task')).toBeInTheDocument();
  });
  it('the Library: search and topic chips narrow it', async () => {
    render(<Tips tips={[]} sessions={[]} handlers={h} onOpenSession={() => {}} />);
    const lib = screen.getByRole('region', { name: 'Library' });
    await within(lib).findByText('Compact with a focus');
    fireEvent.change(within(lib).getByRole('searchbox', { name: /Search the Library/ }), { target: { value: 'parallel' } });
    expect(within(lib).queryByText('Compact with a focus')).toBeNull();
    expect(within(lib).getByText('Run sub-agents in parallel')).toBeInTheDocument();
    fireEvent.change(within(lib).getByRole('searchbox', { name: /Search the Library/ }), { target: { value: '' } });
    fireEvent.click(within(lib).getByRole('button', { name: 'Plugins' }));
    expect(within(lib).getAllByRole('article').map(a => a.getAttribute('aria-label'))).toEqual(['Plugins from the official marketplace']);
  });
  it('a Library prompt can go to Claude too', async () => {
    const ask = vi.fn();
    render(<Tips tips={[]} sessions={[]} handlers={{ ...h, ask }} onOpenSession={() => {}} />);
    const card = (await screen.findByText('Run sub-agents in parallel')).closest('article')!;
    fireEvent.click(within(card as HTMLElement).getByRole('button', { name: 'Ask Claude' }));
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ title: 'Run sub-agents in parallel', action: { kind: 'prompt', text: 'Use parallel sub-agents' } }));
  });
  it('habits picked up are noted once, quietly', async () => {
    render(<Tips tips={[]} sessions={[]} handlers={h} onOpenSession={() => {}} />);
    expect(await screen.findByText('Installed typescript-lsp')).toBeInTheDocument();
  });
});
