import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import type { ChatFolders } from '@av/shared';
import type { LiveSession } from '@av/shared';

vi.mock('../api', () => ({ api: {
  chatStatus: vi.fn().mockResolvedValue({ available: true, running: [] }),
  get: vi.fn().mockResolvedValue({ models: [] }),
  chat: vi.fn(), chatStop: vi.fn(), chatAnswer: vi.fn(), chatAttach: vi.fn().mockResolvedValue(null), events: vi.fn().mockResolvedValue([]),
} }));
import { Chats, projectsOf, type FolderApi } from './Chats';
import { NEW_SESSION_EVENT } from '../components/NewSession';
import { CLOUD_SESSION_EVENT } from '../newSessionEvent';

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
/** the chat rows of a list (each also has its own ⋯ menu button) */
const rows = (ul: HTMLElement) => within(ul).getAllByRole('button').filter(b => b.classList.contains('ch-row'));

beforeEach(() => { try { localStorage.clear(); sessionStorage.clear(); } catch { /* none */ } });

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
    expect(rows(web).map(b => b.textContent)).toEqual([
      expect.stringContaining('Fix checkout totals'), expect.stringContaining('Refactor cart store')]); // the one waiting for you is pinned on top
    expect(screen.getByRole('region', { name: 'Session Fix checkout totals' })).toBeInTheDocument();
    expect(within(web).getByRole('button', { name: /^Fix checkout totals/ })).toHaveAttribute('aria-current', 'true');
  });

  it('a closed session opened from Sessions (no longer in the live list) is loaded and opened here, to continue it', async () => {
    const old = ses('OLD1', 'Last month\'s migration', '/w/infra', 30 * 86_400_000, { status: 'ended' });
    const loadSession = vi.fn(async () => old);
    render(<Chats {...base} sessions={list} focus={{ sessionId: 'OLD1', agentId: 'main', pane: 'chat' }} onFocus={() => {}} loadSession={loadSession} />);
    expect(loadSession).toHaveBeenCalledWith('OLD1');
    expect(await screen.findByRole('region', { name: "Session Last month's migration" })).toBeInTheDocument();
  });

  it('a project heading shows a folder icon (it is a directory); its full path is the tooltip', () => {
    render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} />);
    const head = screen.getByRole('list', { name: 'web-shop' }).closest('section')!.querySelector('.ch-ph')!;
    expect(head.querySelector('.ch-dir svg')).not.toBeNull();
    expect(head.querySelector('.ch-pn')!.getAttribute('title')).toMatch(/web-shop$/);
  });

  it('a chat row is just its name: no session kind ("Terminal session") and no branch (that is in the message box)', () => {
    render(<Chats {...base} sessions={[
      ses('g1', 'Admins auth', '/w/a', 60_000, { branch: 'feat/sso-login', kind: 'bg', pid: 7 }),
      ses('g2', 'In my terminal', '/w/a', 120_000, { pid: 8 }),
    ]} focus={null} onFocus={() => {}} />);
    for (const n of [/^Admins auth/, /^In my terminal/]) expect(screen.getByRole('button', { name: n }).querySelector('.ch-kind')).toBeNull();
    expect(screen.getByRole('button', { name: /^In my terminal/ }).textContent).not.toMatch(/Terminal session/);
    expect(screen.getByRole('button', { name: /^Admins auth/ }).textContent).not.toMatch(/feat\/sso-login|Background session/);
  });

  it('a chat waiting for you says so in the list', () => {
    render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} />);
    expect(screen.getByRole('button', { name: /^Add Stripe webhooks/ }).textContent).toMatch(/Approval/);
  });

  it('chats that need you are pinned on top in their own group (never behind Show more), with their folder', () => {
    const many = [...Array.from({ length: 7 }, (_, i) => ses(`m${i}`, `Chat ${i}`, '/Users/me/big', i * 60_000)),
      ses('w1', 'Old question', '/Users/me/big', 9 * 3_600_000, { status: 'waiting' })];
    render(<Chats {...base} sessions={many} focus={null} onFocus={() => {}} />);
    const nav = screen.getByRole('navigation', { name: 'Chats' });
    const lists = within(nav).getAllByRole('list');
    expect(lists[0]).toHaveAccessibleName('Needs you');
    expect(rows(lists[0]).map(b => b.textContent)).toEqual([expect.stringContaining('Old question')]);
    expect(rows(lists[0])[0].title).toContain('big');
    expect(rows(within(nav).getByRole('list', { name: 'big' })).map(b => b.textContent)).not.toContainEqual(expect.stringContaining('Old question'));
  });
  it('Needs you shows every chat that waits, with no Show more / fewer button', () => {
    const many = Array.from({ length: 7 }, (_, i) => ses(`w${i}`, `Waiting ${i}`, '/Users/me/big', i * 60_000, { status: 'waiting' }));
    render(<Chats {...base} sessions={many} focus={null} onFocus={() => {}} />);
    const needs = screen.getByRole('list', { name: 'Needs you' });
    expect(rows(needs)).toHaveLength(7);
    expect(screen.queryByRole('button', { name: /Show fewer|Show \d+ more/ })).toBeNull();
  });
  it('no Needs you group when nothing waits', () => {
    render(<Chats {...base} sessions={list.filter(s => s.status !== 'waiting')} focus={null} onFocus={() => {}} />);
    expect(screen.queryByRole('list', { name: 'Needs you' })).toBeNull();
  });
  it('the chat list can be made a little wider or narrower by its right edge, within fixed bounds; remembered; double-click resets', () => {
    const { container, unmount } = render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} />);
    const page = container.querySelector('.chats') as HTMLElement;
    const nav = screen.getByRole('navigation', { name: 'Chats' });
    const grip = screen.getByRole('separator', { name: 'Resize the chat list' });
    expect(page.style.getPropertyValue('--chlw')).toBe(''); // the default width until you drag
    expect(grip.getAttribute('aria-valuenow')).toBe('260'); // a separator always says its value: the measured width (0 here → the minimum)
    Object.defineProperty(nav, 'offsetWidth', { value: 280, configurable: true });
    fireEvent.pointerDown(grip, { button: 0, clientX: 280 });
    fireEvent.pointerMove(grip, { clientX: 320 });
    fireEvent.pointerUp(grip, { clientX: 340 });
    expect(page.style.getPropertyValue('--chlw')).toBe('340px');
    expect(localStorage.getItem('av.chats.listW')).toBe('340');
    fireEvent.keyDown(grip, { key: 'ArrowRight' });
    expect(page.style.getPropertyValue('--chlw')).toBe('364px');
    fireEvent.pointerDown(grip, { button: 0, clientX: 300 });
    fireEvent.pointerUp(grip, { clientX: 2000 }); // never wider than 420
    expect(page.style.getPropertyValue('--chlw')).toBe('420px');
    fireEvent.pointerDown(grip, { button: 0, clientX: 300 });
    fireEvent.pointerUp(grip, { clientX: -2000 }); // never narrower than 260 (the search box keeps room)
    expect(page.style.getPropertyValue('--chlw')).toBe('260px');
    expect(grip.getAttribute('aria-valuemin')).toBe('260');
    expect(grip.getAttribute('aria-valuemax')).toBe('420');
    expect(grip.getAttribute('aria-valuenow')).toBe('260');
    unmount();
    const again = render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} />);
    expect((again.container.querySelector('.chats') as HTMLElement).style.getPropertyValue('--chlw')).toBe('260px');
    fireEvent.doubleClick(screen.getByRole('separator', { name: 'Resize the chat list' }));
    expect((again.container.querySelector('.chats') as HTMLElement).style.getPropertyValue('--chlw')).toBe('');
    expect(localStorage.getItem('av.chats.listW')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Hide chat list' }));
    expect(screen.queryByRole('separator', { name: 'Resize the chat list' })).toBeNull(); // the folded strip has a fixed width
  });
  it('the folded strip still says how many chats need you, and opens the first', () => {
    const onFocus = vi.fn();
    render(<Chats {...base} sessions={list} focus={null} onFocus={onFocus} />);
    fireEvent.click(screen.getByRole('button', { name: 'Hide chat list' }));
    const b = screen.getByRole('button', { name: '1 chat needs you' });
    expect(b.textContent).toContain('1');
    fireEvent.click(b);
    expect(onFocus).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'a3' }));
  });

  it('the folded strip lists the working chats, each opens on a click and the open one is marked', () => {
    const onFocus = vi.fn();
    render(<Chats {...base} sessions={list} focus={null} onFocus={onFocus} />);
    fireEvent.click(screen.getByRole('button', { name: 'Hide chat list' }));
    const w = screen.getByRole('button', { name: 'Fix checkout totals — Working' });
    expect(w).toHaveAttribute('aria-current', 'true');
    expect(screen.queryByRole('button', { name: /Refactor cart store/ })).toBeNull();
    fireEvent.click(w);
    expect(onFocus).toHaveBeenCalledWith({ sessionId: 'a2', agentId: 'main', pane: 'chat' });
  });

  it('a click opens that chat', () => {
    const onFocus = vi.fn();
    render(<Chats {...base} sessions={list} focus={null} onFocus={onFocus} />);
    fireEvent.click(screen.getByRole('button', { name: /^Per-tenant rate limits/ }));
    expect(onFocus).toHaveBeenCalledWith({ sessionId: 'b1', agentId: 'main', pane: 'chat' });
  });

  it('the focused session is the one shown', () => {
    render(<Chats {...base} sessions={list} focus={{ sessionId: 'b1', agentId: 'main' }} onFocus={() => {}} />);
    expect(screen.getByRole('region', { name: 'Session Per-tenant rate limits' })).toBeInTheDocument();
  });

  it('a reload opens the chat you had open, not the newest one', () => {
    const a = render(<Chats {...base} sessions={list} focus={{ sessionId: 'b1', agentId: 'main' }} onFocus={() => {}} />);
    a.unmount();
    render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} />);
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
    expect(rows(big)).toHaveLength(5);
    fireEvent.click(screen.getByRole('button', { name: 'Show 3 more' }));
    expect(rows(big)).toHaveLength(8);
  });

  it('the header has no tabs: its Side panel button opens a column (details, activity, changes, tasks, plan, links, terminal), and it stays open next time', async () => {
    const { unmount } = render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} />);
    expect(screen.queryAllByRole('tab')).toEqual([]);
    expect(screen.queryByRole('complementary', { name: 'Side panel' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Side panel' }));
    expect(screen.getByRole('button', { name: 'Side panel' })).toHaveAttribute('aria-pressed', 'true');
    const panel = screen.getByRole('complementary', { name: 'Side panel' });
    for (const r of ['Details', 'Activity', 'Changes', 'Tasks', 'Plan', 'Links', 'Terminal']) expect(within(panel).getByRole('button', { name: new RegExp(r) })).toBeInTheDocument();
    unmount();
    render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} />);
    expect(screen.getByRole('complementary', { name: 'Side panel' })).toBeInTheDocument();
  });

  it('the header is short: the terminal command is in the side panel (its Terminal section), not a resume block', () => {
    try { localStorage.setItem('av.chats.side', 'on'); localStorage.removeItem('av.chats.sideView'); } catch { /* none */ }
    render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} />);
    expect(document.querySelector('.dacts .dterm')).toBeNull(); // none in the header
    fireEvent.click(within(screen.getByRole('complementary', { name: 'Side panel' })).getByRole('button', { name: /Terminal/ }));
    expect(screen.getByText(/claude --resume/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Copy resume command/ })).toBeNull();
    expect(screen.queryByText(/open in another terminal/)).toBeNull();
  });

  it('the side panel takes a column only where the chat keeps room to read (about 650 px, from 1320 px wide); narrower it slides out over the chat', () => {
    const qs: string[] = [];
    const mm = window.matchMedia;
    window.matchMedia = ((q: string) => { qs.push(q); return { matches: false, media: q, addEventListener() {}, removeEventListener() {} }; }) as never;
    try {
      localStorage.setItem('av.chats.side', 'on');
      render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} />);
      expect(qs).toContain('(min-width: 1320px)');
      expect(document.querySelector('.drawer.sideover > .dside')).not.toBeNull();
    } finally { window.matchMedia = mm; }
  });

  it('the chat list folds to a thin strip and back, and stays as you left it', () => {
    const { unmount } = render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Hide chat list' }));
    expect(screen.queryByRole('searchbox', { name: 'Search chats' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Session Fix checkout totals' })).toBeInTheDocument();
    unmount();
    render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show chat list' }));
    expect(screen.getByRole('searchbox', { name: 'Search chats' })).toBeInTheDocument();
  });

  it('the side panel closes from its own corner (sliding out)', async () => {
    try { localStorage.setItem('av.chats.side', 'on'); } catch { /* none */ }
    render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Close the side panel' }));
    // it slides out first, then leaves
    expect(screen.getByRole('complementary', { name: 'Side panel' })).toHaveClass('leaving');
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Side panel' })).toBeNull());
  });

  it('the chat list starts with a plain "New session" button (not a bare "+ New")', () => {
    const h = vi.fn();
    window.addEventListener(NEW_SESSION_EVENT, h);
    render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} />);
    const b = within(screen.getByRole('navigation', { name: 'Chats' })).getByRole('button', { name: 'New session' });
    expect(b).toHaveTextContent('New session');
    expect(b.title).toMatch(/folder of yours.*\(N · Alt\+N\)/);
    fireEvent.click(b);
    window.removeEventListener(NEW_SESSION_EVENT, h);
    expect(h).toHaveBeenCalled();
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

/** an in-memory folder store, as the server keeps it */
function fakeFolders(init: ChatFolders = { folders: [], items: {} }) {
  let st: ChatFolders = structuredClone(init), n = 0;
  const api: FolderApi = {
    load: vi.fn(async () => structuredClone(st)),
    add: vi.fn(async (name, color) => { const f = { id: `f${++n}`, name, color }; st.folders.push(f); return f; }),
    update: vi.fn(async (id, p) => { st.folders = st.folders.map(f => (f.id === id ? { ...f, ...p } : f)); }),
    remove: vi.fn(async id => { st.folders = st.folders.filter(f => f.id !== id); st.items = Object.fromEntries(Object.entries(st.items).filter(([, v]) => v !== id)); }),
    move: vi.fn(async (sid, fid) => { if (fid) st.items[sid] = fid; else delete st.items[sid]; }),
    projectColor: vi.fn(async (cwd, color) => { const p = { ...st.projects }; if (color) p[cwd] = color; else delete p[cwd]; st.projects = p; }),
  };
  return api;
}
const sorted = { folders: [{ id: 'r', name: 'Release', color: 'green' as const }], items: { a1: 'r' } };

describe('Chats screen: your folders', () => {
  it('a project gets a color from its ⋯ menu, and loses it with No color', async () => {
    const f = fakeFolders();
    render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} folders={f} />);
    const sec = () => screen.getByRole('list', { name: 'web-shop' }).closest('section')!;
    await waitFor(() => expect(f.load).toHaveBeenCalled());
    expect(sec()).not.toHaveAttribute('data-color');
    fireEvent.click(screen.getByRole('button', { name: 'Project web-shop: color' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Teal' }));
    expect(sec()).toHaveAttribute('data-color', 'teal');
    expect(f.projectColor).toHaveBeenCalledWith(expect.stringMatching(/web-shop$/), 'teal');
    fireEvent.click(screen.getByRole('button', { name: 'Project web-shop: color' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'No color' }));
    expect(sec()).not.toHaveAttribute('data-color');
    expect(f.projectColor).toHaveBeenLastCalledWith(expect.stringMatching(/web-shop$/), null);
  });
  it('your folders come first, in their color; a chat in a folder leaves its project', async () => {
    render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} folders={fakeFolders(sorted)} />);
    const rel = await screen.findByRole('list', { name: 'Release' });
    expect(rel.closest('section')).toHaveAttribute('data-color', 'green');
    expect(within(rel).getByRole('button', { name: /^Refactor cart store/ })).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'web-shop' })).queryByRole('button', { name: /^Refactor cart store/ })).toBeNull();
    const names = [...document.querySelectorAll('.ch-proj ul')].map(u => u.getAttribute('aria-label'));
    expect(names.slice(0, 2)).toEqual(['Needs you', 'Release']); // only what waits for you is above your folders
  });

  it('New folder: a name and a color', async () => {
    const f = fakeFolders();
    render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} folders={f} />);
    fireEvent.click(screen.getByRole('button', { name: 'New folder' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Folder name' }), { target: { value: 'Bugs' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Red' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(f.add).toHaveBeenCalledWith('Bugs', 'red'));
    expect(await screen.findByRole('list', { name: 'Bugs' })).toBeInTheDocument();
  });

  it('a chat moves into a folder from its menu, and back out', async () => {
    const f = fakeFolders(sorted);
    render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} folders={f} />);
    await screen.findByRole('list', { name: 'Release' });
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Per-tenant rate limits' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Release' }));
    await waitFor(() => expect(f.move).toHaveBeenCalledWith('b1', 'r'));
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Refactor cart store' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Back to web-shop' }));
    await waitFor(() => expect(f.move).toHaveBeenCalledWith('a1', null));
  });

  it('a chat can be archived from its menu, after you confirm: it leaves the list, the open chat moves on', async () => {
    const onArchive = vi.fn().mockResolvedValue(undefined);
    const onFocus = vi.fn();
    render(<Chats {...base} sessions={list} focus={{ sessionId: 'b1', agentId: 'main' }} onFocus={onFocus} onArchive={onArchive} />);
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Per-tenant rate limits' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Archive chat/ }));
    expect(onArchive).not.toHaveBeenCalled();
    expect(screen.getByText(/transcript stays/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Yes, archive' }));
    await waitFor(() => expect(onArchive).toHaveBeenCalledWith('b1'));
    expect(onFocus).toHaveBeenCalledWith(null);
  });

  it('from the keyboard: Archive chat moves focus to Yes, archive (it is not lost to the page)', () => {
    render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} onArchive={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Per-tenant rate limits' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Archive chat/ }));
    expect(screen.getByRole('menuitem', { name: 'Yes, archive' })).toHaveFocus();
  });

  it('right-click on a chat opens its menu too', () => {
    render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} onArchive={vi.fn()} />);
    fireEvent.contextMenu(screen.getByRole('button', { name: /^Refactor cart store/ }));
    expect(screen.getByRole('menuitem', { name: /Archive chat/ })).toBeInTheDocument();
  });

  it('a menu near the bottom of the window opens upward, so nothing is cut off', () => {
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const r = this.classList.contains('ch-menu') ? { top: 700, bottom: 900 } : { top: 0, bottom: 800 };
      return { ...r, left: 0, right: 200, width: 200, height: r.bottom - r.top, x: 0, y: r.top, toJSON() {} } as DOMRect;
    });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
    render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} onArchive={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Refactor cart store' }));
    expect(screen.getByRole('menu')).toHaveClass('up');
    rect.mockRestore();
  });

  it('the destructive items stand apart: a trash icon and a bold name', () => {
    render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} onArchive={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Refactor cart store' }));
    const item = screen.getByRole('menuitem', { name: /Archive chat/ });
    expect(item.querySelector('svg.ti')).not.toBeNull();
    expect(item.querySelector('b')?.textContent).toBe('Archive chat');
  });

  it('a working chat cannot be archived until it is done', () => {
    render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} onArchive={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Fix checkout totals' }));
    expect(screen.getByRole('menuitem', { name: /Archive chat/ })).toBeDisabled();
  });

  it('dragging a chat onto a folder puts it there', async () => {
    const f = fakeFolders(sorted);
    render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} folders={f} />);
    const rel = await screen.findByRole('list', { name: 'Release' });
    const data = new Map<string, string>();
    const dataTransfer = { setData: (k: string, v: string) => data.set(k, v), getData: (k: string) => data.get(k) ?? '', effectAllowed: '', dropEffect: '', types: ['text/x-av-session'] };
    fireEvent.dragStart(screen.getByRole('button', { name: /^Per-tenant rate limits/ }), { dataTransfer });
    fireEvent.dragOver(rel.closest('section')!, { dataTransfer });
    fireEvent.drop(rel.closest('section')!, { dataTransfer });
    await waitFor(() => expect(f.move).toHaveBeenCalledWith('b1', 'r'));
  });

  it('a folder can be renamed, recolored and removed (its chats go back to their projects)', async () => {
    const f = fakeFolders(sorted);
    render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} folders={f} />);
    await screen.findByRole('list', { name: 'Release' });
    fireEvent.click(screen.getByRole('button', { name: 'Folder Release: actions' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Purple' }));
    await waitFor(() => expect(f.update).toHaveBeenCalledWith('r', { color: 'purple' }));
    fireEvent.click(screen.getByRole('button', { name: 'Folder Release: actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
    const box = screen.getByRole('textbox', { name: 'Folder name' });
    fireEvent.change(box, { target: { value: 'Shipped' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(f.update).toHaveBeenCalledWith('r', { name: 'Shipped' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Folder Shipped: actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Delete folder/ }));
    await waitFor(() => expect(f.remove).toHaveBeenCalledWith('r'));
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'web-shop' })).getByRole('button', { name: /^Refactor cart store/ })).toBeInTheDocument());
  });
});

describe('Chats screen: Fork… (Claude Code\'s /fork)', () => {
  it('Fork… in a chat\'s menu opens Fork for that session', () => {
    const seen = vi.fn();
    window.addEventListener('av:fork-session', seen);
    render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} onArchive={async () => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Refactor cart store' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Fork…/ }));
    expect((seen.mock.calls[0]![0] as CustomEvent).detail).toMatchObject({ id: 'a1', name: 'Refactor cart store' });
    expect(screen.queryByRole('menu')).toBeNull();
    window.removeEventListener('av:fork-session', seen);
  });
});

describe('Chats screen: rename a chat (Claude Code\'s own name)', () => {
  it('Rename… in its menu: type a name, Save renames it; the list shows it at once', async () => {
    const rename = vi.fn().mockResolvedValue(undefined);
    render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} onArchive={async () => {}} rename={rename} />);
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Refactor cart store' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Rename/ }));
    const box = screen.getByRole('textbox', { name: 'New name for Refactor cart store' });
    expect(box).toHaveValue('Refactor cart store');
    fireEvent.change(box, { target: { value: '  Cart store v2 ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(rename).toHaveBeenCalledWith('a1', 'Cart store v2'));
    expect(await screen.findByRole('button', { name: /^Cart store v2/ })).toBeInTheDocument();
  });
  it('open in a terminal: its own process keeps the name, so the form gives the /rename command to copy instead', async () => {
    const rename = vi.fn();
    const open = list.map(x => (x.id === 'a1' ? { ...x, pid: 42, kind: 'interactive' } : x));
    render(<Chats {...base} sessions={open} focus={null} onFocus={() => {}} onArchive={async () => {}} rename={rename} />);
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Refactor cart store' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Rename/ }));
    fireEvent.change(screen.getByRole('textbox', { name: 'New name for Refactor cart store' }), { target: { value: 'New one' } });
    expect(screen.getByText(/open in a terminal/i)).toBeInTheDocument();
    expect(screen.getByText('/rename New one')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(rename).not.toHaveBeenCalled();
  });
  it('a background session has no terminal: the form says to attach first, with both commands to copy', () => {
    const open = list.map(x => (x.id === 'a1' ? { ...x, pid: 42, kind: 'bg' } : x));
    render(<Chats {...base} sessions={open} focus={null} onFocus={() => {}} onArchive={async () => {}} rename={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Refactor cart store' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Rename/ }));
    fireEvent.change(screen.getByRole('textbox', { name: 'New name for Refactor cart store' }), { target: { value: 'New one' } });
    expect(screen.queryByText(/open in a terminal/i)).toBeNull();
    expect(screen.getByText(/runs in the background/i)).toBeInTheDocument();
    expect(screen.getByText('claude attach a1')).toBeInTheDocument();
    expect(screen.getByText('/rename New one')).toBeInTheDocument();
  });
  it('a refusal is shown in words; Esc / Cancel leaves the name alone', async () => {
    const rename = vi.fn().mockRejectedValue(new Error('a reply is running - rename it when it finishes'));
    render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} onArchive={async () => {}} rename={rename} />);
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Refactor cart store' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Rename/ }));
    fireEvent.change(screen.getByRole('textbox', { name: 'New name for Refactor cart store' }), { target: { value: 'X' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/reply is running/);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: /^Refactor cart store/ })).toBeInTheDocument();
  });
});

describe('Chats: cloud sessions started here', () => {
  const C = { id: 'session_01TestCloudSession000', url: 'https://claude.ai/code/session_01TestCloudSession000', title: 'Fix it in the cloud', cwd: '/w/app', task: 'Fix it', createdAt: NOW - 60_000 };
  const cloudApi = (items = [C]) => ({ list: vi.fn(async () => items), send: vi.fn(async () => {}), remove: vi.fn(async () => {}) });
  it('a Cloud group over the projects; one opens in place of the chat, a chat row brings the chat back', async () => {
    const cloud = cloudApi();
    render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} cloud={cloud} />);
    const grp = await screen.findByRole('list', { name: 'Cloud' });
    // under the projects: the chats waiting for you stay first
    const lists = screen.getAllByRole('list'); expect(lists[lists.length - 1]).toBe(grp);
    fireEvent.click(within(grp).getByRole('button', { name: /Fix it in the cloud/ }));
    expect(screen.getByRole('heading', { name: 'Fix it in the cloud' })).toBeInTheDocument();
    fireEvent.click(rows(screen.getAllByRole('list').find(u => u.getAttribute('aria-label') !== 'Cloud')!)[0]);
    expect(screen.queryByRole('heading', { name: 'Fix it in the cloud' })).toBeNull();
  });
  it('one just started (the event) is listed and opened; removed, it leaves the list', async () => {
    const cloud = cloudApi([]);
    render(<Chats {...base} sessions={list} focus={null} onFocus={() => {}} cloud={cloud} />);
    await waitFor(() => expect(cloud.list).toHaveBeenCalled());
    expect(screen.queryByRole('list', { name: 'Cloud' })).toBeNull();
    cloud.list.mockResolvedValue([C]);
    window.dispatchEvent(new CustomEvent(CLOUD_SESSION_EVENT, { detail: { id: C.id } }));
    expect(await screen.findByRole('heading', { name: 'Fix it in the cloud' })).toBeInTheDocument();
    cloud.list.mockResolvedValue([]);
    fireEvent.click(screen.getByRole('button', { name: 'Remove from list…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, remove' }));
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Cloud' })).toBeNull());
    expect(cloud.remove).toHaveBeenCalledWith(C.id);
  });
});
