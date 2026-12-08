import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import type { SearchHit, SearchPage } from './SearchResults';
import type { LiveAgent, LiveSession, SessionSummary } from '@av/shared';

const clip = vi.hoisted(() => ({ copyText: vi.fn(async (_t: string) => true) }));
vi.mock('../clipboard', () => clip);

import { CommandPalette, fuzzyScore, searchPalette, buildIndex, REPLAY_EVENT, readReplayDetail, type PaletteActions } from './CommandPalette';
import { useEscape } from '../escStack';

const NOW = Date.now();
const agent = (p: Partial<LiveAgent> & { id: string }): LiveAgent => ({ parentId: null, type: 'general-purpose', description: '', task: '', status: 'running', startedAt: NOW - 60_000, tokens: 0, toolCalls: 0, children: 0, ...p });
const sess = (p: Partial<LiveSession> & { id: string }): LiveSession => ({ name: p.id, cwd: '/Users/me/proj', branch: 'main', source: 'cli', status: 'idle', startedAt: NOW - 3_600_000, lastEventAt: NOW - 60_000, tokens: 0, costUsd: 0, agents: [agent({ id: 'main', status: 'idle' })], ...p });
const hist = (p: Partial<SessionSummary> & { id: string }): SessionSummary => ({ name: p.id, cwd: '/Users/me/old', branch: 'main', source: 'cli', startedAt: NOW - 86_400_000, endedAt: NOW - 80_000_000, lastEventAt: NOW - 80_000_000, agents: 1, tokens: 0, costUsd: 0, ...p });

const actions = (): PaletteActions & Record<string, ReturnType<typeof vi.fn>> => ({ open: vi.fn(), replay: vi.fn(), tab: vi.fn(), settings: vi.fn(), theme: vi.fn(), help: vi.fn(), newSession: vi.fn() }) as never;

const live = [
  sess({ id: 'aaaa1111-0000-0000-0000-000000000001', name: 'Fix login bug', cwd: '/Users/me/web-app', branch: 'feat/login', status: 'running' }),
  sess({ id: 'bbbb2222-0000-0000-0000-000000000002', name: 'Docs pass', cwd: '/Users/me/docs', branch: 'main',
    agents: [agent({ id: 'main', status: 'idle' }), agent({ id: 'ag1', type: 'Explore', description: 'Find the payment code', status: 'running' })] }),
];

function setup(over: Partial<React.ComponentProps<typeof CommandPalette>> = {}) {
  const on = actions();
  const onClose = vi.fn();
  const loadHistory = vi.fn(async () => [hist({ id: 'cccc3333-0000-0000-0000-000000000003', name: 'Old migration work' })]);
  const r = render(<CommandPalette open onClose={onClose} sessions={live} loadHistory={loadHistory} theme="light" on={on} {...over} />);
  return { on, onClose, loadHistory, ...r };
}
const input = () => screen.getByRole('combobox');
const type = (q: string) => fireEvent.change(input(), { target: { value: q } });
const activeOption = () => document.getElementById(input().getAttribute('aria-activedescendant') ?? '')!;
const key = (k: string, o: object = {}) => fireEvent.keyDown(input(), { key: k, ...o });

beforeEach(() => { localStorage.clear(); clip.copyText.mockClear(); });

describe('fuzzyScore', () => {
  it('ranks exact > prefix > word start > substring > scattered letters, and -1 for no match', () => {
    const exact = fuzzyScore('usage', 'usage');
    const prefix = fuzzyScore('usa', 'usage');
    const word = fuzzyScore('log', 'fix login bug');
    const sub = fuzzyScore('ogi', 'fix login bug');
    const scattered = fuzzyScore('flb', 'fix login bug');
    expect(exact).toBeGreaterThan(prefix);
    expect(prefix).toBeGreaterThan(word);
    expect(word).toBeGreaterThan(sub);
    expect(sub).toBeGreaterThan(scattered);
    expect(scattered).toBeGreaterThan(0);
    expect(fuzzyScore('xyz', 'fix login bug')).toBe(-1);
  });
});

describe('searchPalette', () => {
  const idx = (h: SessionSummary[] = []) => buildIndex({ sessions: live, history: h, theme: 'light', now: NOW });
  it('the best match comes first across groups: "usage" → the Usage tab', () => {
    const g = searchPalette(idx(), 'usage', []);
    expect(g[0].items[0].label).toBe('Usage');
  });
  it('each part of the Claude Code screen is one search away: mcp, plugin, skill, agent, command, output style, memory', () => {
    const first = (q: string) => searchPalette(idx(), q, [])[0].items[0];
    expect(first('mcp').run).toEqual({ kind: 'link', hash: '#/claude-code/mcp' });
    expect(first('plugin').run).toEqual({ kind: 'link', hash: '#/claude-code/plugins' });
    expect(first('skill').run).toEqual({ kind: 'link', hash: '#/claude-code/defs/skill' });
    expect(first('custom agent').run).toEqual({ kind: 'link', hash: '#/claude-code/defs/agent' });
    expect(first('slash command').run).toEqual({ kind: 'link', hash: '#/claude-code/defs/command' });
    expect(first('output style').run).toEqual({ kind: 'link', hash: '#/claude-code/defs/style' });
    expect(first('claude.md').run).toEqual({ kind: 'link', hash: '#/claude-code/memory' });
    expect(first('statusline').run).toEqual({ kind: 'link', hash: '#/claude-code/hooks' });
  });
  it('finds a live session by name, folder, branch and id prefix', () => {
    for (const q of ['login bug', 'web-app', 'feat/login', 'aaaa1111']) {
      const g = searchPalette(idx(), q, []);
      expect(g[0].items[0].id).toBe('s:aaaa1111-0000-0000-0000-000000000001');
    }
  });
  it('a sub-agent is found by its description or type', () => {
    expect(searchPalette(idx(), 'payment', [])[0].items[0].id).toBe('a:bbbb2222-0000-0000-0000-000000000002/ag1');
    expect(searchPalette(idx(), 'explore', []).flatMap(g => g.items).some(i => i.id.startsWith('a:'))).toBe(true);
  });
  it('History sessions are searchable; a session that is live is not listed twice', () => {
    const h = [hist({ id: 'cccc3333-0000-0000-0000-000000000003', name: 'Old migration work' }), hist({ id: live[0].id, name: 'Fix login bug' })];
    const all = searchPalette(idx(h), 'login', []).flatMap(g => g.items);
    expect(all.filter(i => i.label === 'Fix login bug')).toHaveLength(1);
    expect(searchPalette(idx(h), 'migration', [])[0].key).toBe('history');
  });
  it('a uuid is not matched by scattered letters (no noise from ids)', () => {
    expect(searchPalette(idx(), 'a0b', []).flatMap(g => g.items).some(i => i.id.startsWith('s:'))).toBe(false);
  });
  it('empty query: recent picks first, then live sessions, tabs and actions — no duplicates', () => {
    const g = searchPalette(idx(), '', ['t:usage', 's:' + live[1].id, 'gone:1']);
    expect(g[0].key).toBe('recent');
    expect(g[0].items.map(i => i.id)).toEqual(['t:usage', 's:' + live[1].id]);
    const ids = g.flatMap(x => x.items.map(i => i.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(g.map(x => x.key)).toEqual(expect.arrayContaining(['sessions', 'tabs', 'actions']));
  });
  it('1000 History + 50 live sessions: results are capped per group and the search stays fast', () => {
    const many = Array.from({ length: 50 }, (_, i) => sess({ id: `dddd${String(i).padStart(4, '0')}-0000-0000-0000-000000000000`, name: `Session ${i} refactor` }));
    const h = Array.from({ length: 1000 }, (_, i) => hist({ id: `eeee${String(i).padStart(4, '0')}-0000-0000-0000-000000000000`, name: `Past refactor ${i}`, cwd: `/Users/me/repo${i % 30}` }));
    const ix = buildIndex({ sessions: many, history: h, theme: 'dim', now: NOW });
    const t0 = performance.now();
    for (const q of ['r', 're', 'ref', 'refa', 'refactor', 'repo1']) searchPalette(ix, q, []);
    expect(performance.now() - t0).toBeLessThan(process.env.CI ? 3000 : 300); // CI runners are slower
    for (const g of searchPalette(ix, 'refactor', [])) expect(g.items.length).toBeLessThanOrEqual(8);
  });
});

describe('palette times read like the cards', () => {
  it('a state shows how long it has lasted ("Working · 8m"), not an ambiguous "8m ago"', () => {
    const s = sess({ id: 'x', status: 'running', statusSince: NOW - 8 * 60_000, agents: [agent({ id: 'main', status: 'running' }), agent({ id: 'k', description: 'Probe', status: 'running', startedAt: NOW - 3 * 60_000, last: { tool: 'Bash', target: 'x', ts: NOW - 5_000 } })] });
    const ix = buildIndex({ sessions: [s], history: [], theme: 'light', now: NOW });
    expect(ix.find(i => i.id === 's:x')!.meta).toMatch(/^Working · 8m$/);
    // a running sub-agent: for how long it has run (the list is newest first, so the times read in order)
    expect(ix.find(i => i.id === 'a:x/k')!.meta).toBe('Working · 3m');
  });
});

describe('CommandPalette', () => {
  it('is an aria-modal dialog with a combobox controlling a listbox of grouped options', async () => {
    setup();
    const d = screen.getByRole('dialog');
    expect(d).toHaveAttribute('aria-modal', 'true');
    const cb = input();
    expect(cb).toHaveFocus();
    expect(cb).toHaveAttribute('aria-expanded', 'true');
    const lb = screen.getByRole('listbox');
    expect(cb.getAttribute('aria-controls')).toBe(lb.id);
    expect(screen.getAllByRole('group').length).toBeGreaterThan(1);
    expect(activeOption()).toHaveAttribute('role', 'option');
    expect(activeOption()).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(screen.getAllByRole('option').length).toBeGreaterThan(3));
  });

  it('renders nothing and loads nothing while closed', () => {
    const { loadHistory } = setup({ open: false });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(loadHistory).not.toHaveBeenCalled();
  });

  it('a live session row shows a status dot and its time', () => {
    setup();
    type('login');
    const opt = activeOption();
    expect(opt.querySelector('.sd.running')).not.toBeNull();
    expect(opt.textContent).toMatch(/Working/);
    expect(opt.textContent).toMatch(/Working · \d+[smh]/);
  });

  it('↑ / ↓ move the highlight (wrapping), Enter opens the highlighted session', () => {
    const { on, onClose } = setup();
    type('o'); // matches several things
    const first = activeOption().id;
    key('ArrowDown');
    expect(activeOption().id).not.toBe(first);
    key('ArrowUp');
    expect(activeOption().id).toBe(first);
    key('ArrowUp'); // wraps to the last
    const n = screen.getAllByRole('option').length;
    expect(activeOption()).toBe(screen.getAllByRole('option')[n - 1]);
    type('login bug');
    key('Enter');
    expect(on.open).toHaveBeenCalledWith(live[0].id, 'main');
    expect(onClose).toHaveBeenCalled();
  });

  it('mouse: hover highlights, click runs', () => {
    const { on } = setup();
    type('payment');
    const opt = screen.getAllByRole('option')[0];
    fireEvent.mouseMove(opt);
    expect(opt).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(opt);
    expect(on.open).toHaveBeenCalledWith(live[1].id, 'ag1');
  });

  it('tabs and actions: each one calls its handler', () => {
    const cases: [string, string, unknown[]][] = [
      ['Agents', 'tab', ['graph']], ['Usage', 'tab', ['usage']], ['Analysis', 'tab', ['analysis']], ['Extensions', 'tab', ['toolkit']], ['Sessions', 'tab', ['history']],
      ['Chats', 'tab', ['chats']], ['Settings', 'settings', []], ['Plan & limits', 'tab', ['analysis']], ['dim theme', 'theme', []], ['Keyboard shortcuts', 'help', []], ['New session', 'newSession', []],
    ];
    for (const [q, fn, args] of cases) {
      const { on, unmount } = setup();
      type(q);
      key('Enter');
      expect(on[fn]).toHaveBeenCalledWith(...args);
      unmount();
    }
  });

  it('closing gives focus back to what had it before it opened (the input is not mistaken for that)', () => {
    const on = actions(), onClose = vi.fn(), loadHistory = vi.fn(async () => []);
    const { rerender } = render(<><button type="button">gear</button><CommandPalette open={false} onClose={onClose} sessions={live} loadHistory={loadHistory} theme="light" on={on} /></>);
    const gear = screen.getByRole('button', { name: 'gear' });
    gear.focus();
    rerender(<><button type="button">gear</button><CommandPalette open onClose={onClose} sessions={live} loadHistory={loadHistory} theme="light" on={on} /></>);
    expect(input()).toHaveFocus();
    rerender(<><button type="button">gear</button><CommandPalette open={false} onClose={onClose} sessions={live} loadHistory={loadHistory} theme="light" on={on} /></>);
    expect(gear).toHaveFocus();
  });

  it('a History session opens its replay (History is loaded lazily on open, then cached)', async () => {
    const { on, loadHistory, rerender, onClose } = setup();
    expect(loadHistory).toHaveBeenCalledTimes(1);
    type('migration');
    await waitFor(() => expect(screen.getByText('Old migration work')).toBeInTheDocument());
    key('Enter');
    expect(on.replay).toHaveBeenCalledWith('cccc3333-0000-0000-0000-000000000003');
    rerender(<CommandPalette open={false} onClose={onClose} sessions={live} loadHistory={loadHistory} theme="light" on={on} />);
    rerender(<CommandPalette open onClose={onClose} sessions={live} loadHistory={loadHistory} theme="light" on={on} />);
    expect(loadHistory).toHaveBeenCalledTimes(1);
  });

  it('copy: ⌘Enter on a session copies its resume command; the Copy action uses the last highlighted session', async () => {
    setup();
    type('docs pass');
    key('Enter', { metaKey: true });
    await waitFor(() => expect(clip.copyText).toHaveBeenCalledWith("cd '/Users/me/docs' && claude --resume bbbb2222-0000-0000-0000-000000000002"));
    expect(await screen.findByText(/Copied/)).toBeInTheDocument();
    clip.copyText.mockClear();
    type('copy resume');
    expect(activeOption().textContent).toContain('Docs pass');
    key('Enter');
    await waitFor(() => expect(clip.copyText).toHaveBeenCalledWith("cd '/Users/me/docs' && claude --resume bbbb2222-0000-0000-0000-000000000002"));
  });

  it('a background session copies `claude attach`, never a resume that would fork it', async () => {
    setup({ sessions: [sess({ id: 'ffff0000-0000-0000-0000-000000000009', name: 'Bg job', kind: 'bg' })] });
    type('bg job');
    key('Enter', { ctrlKey: true });
    await waitFor(() => expect(clip.copyText).toHaveBeenCalledWith('claude attach ffff0000'));
  });

  it('remembers recent picks and lists them first when the query is empty', () => {
    const a = setup();
    type('toolkit');
    key('Enter');
    a.unmount();
    setup();
    const groups = screen.getAllByRole('group');
    expect(groups[0]).toHaveAccessibleName('Recent');
    expect(groups[0].textContent).toContain('Extensions');
  });

  it('a broken localStorage never breaks the palette', () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
    const { on } = setup();
    type('usage');
    key('Enter');
    expect(on.tab).toHaveBeenCalledWith('usage');
    get.mockRestore(); set.mockRestore();
  });

  it('Tab keeps focus inside the palette', () => {
    setup();
    key('Tab');
    expect(input()).toHaveFocus();
    key('Tab', { shiftKey: true });
    expect(input()).toHaveFocus();
  });

  it('Esc closes only the palette, the top of the Esc stack (not the panel under it)', () => {
    const under = vi.fn();
    function Panel() { useEscape(under); return null; }
    const onClose = vi.fn();
    render(<><Panel /><CommandPalette open onClose={onClose} sessions={live} loadHistory={async () => []} theme="light" on={actions()} /></>);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(under).not.toHaveBeenCalled();
  });
  it('Esc pressed in its search field (where the cursor is) closes it', () => {
    const onClose = vi.fn();
    render(<CommandPalette open onClose={onClose} sessions={live} loadHistory={async () => []} theme="light" on={actions()} />);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a click on the backdrop closes it', () => {
    const { onClose } = setup();
    fireEvent.mouseDown(document.querySelector('.cmdk-bg')!);
    expect(onClose).toHaveBeenCalled();
  });

  it('says so when nothing matches', () => {
    setup();
    type('zq');
    expect(screen.getByText(/No match/)).toBeInTheDocument();
    expect(input()).not.toHaveAttribute('aria-activedescendant');
    // from 3 characters the conversation search is still offered
    type('zzzzqqq');
    expect(screen.getByText(/No session, tab or action for/)).toBeInTheDocument();
    expect(activeOption().textContent).toContain('Show all results for “zzzzqqq”');
  });

  it('REPLAY_EVENT is a stable name the History view listens to', () => {
    expect(REPLAY_EVENT).toBe('av:open-replay');
  });
});

describe('CommandPalette: search conversations', () => {
  const hitOf = (p: Partial<SearchHit> & { eventId: string }): SearchHit => ({ sessionId: 'S9', eventSessionId: 'S9', sessionName: 'Deploy the gateway', agentId: 'main', kind: 'narration', ts: NOW - 5000, snippet: 'we <mark>rolled</mark> it back', score: -1, ...p });
  const pageOf = (hits: SearchHit[]): SearchPage => ({ hits, more: false, terms: [], indexing: false, tookMs: 1 });

  it('needs 3 characters, debounces 200 ms, aborts the previous request and shows up to 8 hits with snippets', async () => {
    vi.useFakeTimers();
    try {
      const signals: AbortSignal[] = [];
      const search = vi.fn(async (p: { q: string; limit?: number }, s: AbortSignal) => { signals.push(s); return pageOf(Array.from({ length: 8 }, (_, i) => hitOf({ eventId: `${p.q}${i}` }))); });
      setup({ searchConversations: search });
      type('ro');
      await act(async () => { await vi.advanceTimersByTimeAsync(400); });
      expect(search).not.toHaveBeenCalled();
      type('rol');
      await act(async () => { await vi.advanceTimersByTimeAsync(150); });
      expect(search).not.toHaveBeenCalled();
      type('roll');
      await act(async () => { await vi.advanceTimersByTimeAsync(200); });
      expect(search).toHaveBeenCalledTimes(1);
      expect(search.mock.calls[0]![0]).toMatchObject({ q: 'roll', limit: 8, order: 'rank' });
      type('rolle');
      expect(signals[0]!.aborted).toBe(true);
      await act(async () => { await vi.advanceTimersByTimeAsync(200); });
      expect(search).toHaveBeenCalledTimes(2);
      const grp = screen.getByRole('group', { name: 'Search conversations' });
      expect(grp.querySelectorAll('[role=option]')).toHaveLength(9); // 8 hits + "Show all results"
      expect(grp.querySelector('mark')!.textContent).toBe('rolled');
      expect(grp.textContent).toContain('Show all results for “rolle”');
    } finally { vi.useRealTimers(); }
  });

  it('a hit opens that session\'s replay at that event', async () => {
    const h = hitOf({ eventId: 'ev-42', agentId: 'ag1', agentName: 'Audit', ts: NOW - 9000, eventSessionId: 'COPY' });
    const { on, onClose } = setup({ searchConversations: vi.fn(async () => pageOf([h])) });
    type('rolled');
    const opt = await screen.findByText('Deploy the gateway', { selector: '.cmdk-l' }, { timeout: process.env.CI ? 10_000 : 2000 });
    fireEvent.click(opt.closest('[role=option]')!);
    expect(onClose).toHaveBeenCalled();
    expect(on.replay).toHaveBeenCalledWith('S9', { eventId: 'ev-42', agentId: 'ag1', ts: NOW - 9000, eventSessionId: 'COPY' });
  });

  it('Enter on "Show all results" opens the full results dialog, whose hits open the replay too', async () => {
    const h = hitOf({ eventId: 'ev-7' });
    const search = vi.fn(async () => pageOf([h]));
    const r = setup({ searchConversations: search });
    type('rolled');
    const all = await screen.findByText('Show all results for “rolled”', undefined, { timeout: process.env.CI ? 10_000 : 2000 });
    while (activeOption() !== all.closest('[role=option]')) key('ArrowDown');
    key('Enter');
    expect(r.onClose).toHaveBeenCalled();
    r.rerender(<CommandPalette open={false} onClose={r.onClose} sessions={live} loadHistory={r.loadHistory} theme="light" on={r.on} searchConversations={search} />);
    const dlg = await screen.findByRole('dialog', { name: 'Search conversations' });
    await waitFor(() => expect(dlg.querySelectorAll('.sr-hit')).toHaveLength(1));
    expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'rolled', order: 'recent' }), expect.anything());
    fireEvent.click(dlg.querySelector('.sr-hit')!);
    expect(r.on.replay).toHaveBeenCalledWith('S9', { eventId: 'ev-7', agentId: 'main', ts: h.ts, eventSessionId: 'S9' });
    expect(screen.queryByRole('dialog', { name: 'Search conversations' })).toBeNull();
  });

  it('a failing search says so without breaking the local results', async () => {
    setup({ searchConversations: vi.fn(async () => { throw new Error('boom'); }) });
    type('fix login');
    expect(await screen.findByText(/conversation search is unavailable/i, undefined, { timeout: process.env.CI ? 10_000 : 2000 })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Live sessions' })).toBeInTheDocument();
  });
});

describe('readReplayDetail', () => {
  it('takes a bare id or { id, at }, and ignores anything else', () => {
    expect(readReplayDetail('S1')).toEqual({ id: 'S1' });
    expect(readReplayDetail({ id: 'S1', at: { eventId: 'e', agentId: 'main', ts: 5 } })).toEqual({ id: 'S1', at: { eventId: 'e', agentId: 'main', ts: 5 } });
    expect(readReplayDetail({ id: 'S1', at: { agentId: 3 } })).toEqual({ id: 'S1' });
    expect(readReplayDetail(42)).toBeNull();
    expect(readReplayDetail({})).toBeNull();
  });
});

describe('palette: Chats and the limits', () => {
  it('"chats" finds the Chats screen; Plan & limits opens Analysis, where the limit bars are', () => {
    const idx = buildIndex({ sessions: [], history: [], theme: 'dim', now: 0 });
    const tabs = searchPalette(idx, 'chats', []).flatMap(g => g.items);
    expect(tabs[0]).toMatchObject({ id: 't:chats', label: 'Chats', run: { kind: 'tab', tab: 'chats' } });
    const lim = idx.find(i => i.id === 'x:limits')!;
    expect(lim).toMatchObject({ sub: 'Analysis', run: { kind: 'tab', tab: 'analysis' } });
  });
});
