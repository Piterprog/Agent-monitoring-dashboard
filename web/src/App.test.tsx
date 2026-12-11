import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor, within } from '@testing-library/react';

const settings = { retentionDays: 30, theme: 'light', view: 'wall', apiKeyMode: false, logOpen: false, logHeight: 240, sessionFilter: 'all', dailyBudgetUsd: null, notifyApproval: true, notifyFinished: true, notifySound: false, remindEveryMin: 0, customHost: null, plan: 'team', planPriceUsd: 200, planConfirmed: true, notifyLimits: true };
const mocks = vi.hoisted(() => ({ live: { snapshot: null as unknown, events: [] as unknown[], connected: true }, views: null as null | Record<string, unknown> }));
vi.mock('./useLive', () => ({ useLive: () => mocks.live }));
vi.mock('./api', () => ({
  api: {
    getProfile: vi.fn(async () => ({ name: 'Alex', createdAt: 1 })),
    getSettings: vi.fn(async () => ({ ...settings })),
    updateSettings: vi.fn(async (p: object) => ({ ...settings, ...p })),
    setProfile: vi.fn(async (name: string) => ({ name, createdAt: 1 })),
    limitWarningShown: vi.fn(async () => undefined),
    events: vi.fn(async () => []),
    sessions: vi.fn(async () => []),
    folders: vi.fn(async () => [{ cwd: '/Users/u/app', name: 'app', lastUsed: 1, sessions: 1 }]),
    newSession: vi.fn(async () => ({ sessionId: 'S1' })),
    chatStatus: vi.fn(async () => ({ available: true })),
    chatAttach: vi.fn(async () => null),
    tipLibrary: vi.fn(async () => ({ entries: [] })),
    get: vi.fn(async (url: string) => (url === '/api/account' ? { plan: { tier: 'default_claude_max_5x', seat: 'team_tier_1', since: null } } : url === '/api/health' ? { claudeDirOk: true, claudeDir: '/claude' } : {})),
  },
}));
// the views are tested on their own; here only the shell around them
vi.mock('./Views', () => ({ Views: (p: Record<string, unknown>) => { mocks.views = p; return null; } }));
import App from './App';

const setHash = (h: string) => history.replaceState(null, '', location.pathname + h);

describe('App: the tab in the address', () => {
  beforeEach(() => { setHash(''); mocks.live = { snapshot: null, events: [], connected: true }; });

  it('no tab in the address: a saved view of the removed Wall opens the graph, and writes it to the address', async () => {
    render(<App />);
    // the first App render of the file also pays for loading every screen: under a full parallel run that can pass 1 s
    expect(await screen.findByRole('button', { name: /^Agents$/, current: 'page' }, { timeout: process.env.CI ? 20_000 : 5000 })).toBeInTheDocument();
    // the address is written by an effect after the render that marks the tab: wait for it, do not race it
    await waitFor(() => expect(location.hash).toBe('#/graph'));
    expect(screen.queryByRole('button', { name: /Wall/ })).toBeNull();
  });

  it('an old #/wall bookmark opens the graph', async () => {
    setHash('#/wall');
    render(<App />);
    expect(await screen.findByRole('button', { name: /^Agents$/, current: 'page' })).toBeInTheDocument();
  });

  it('the first Tab stop is "Skip to content": it moves focus into the main area, past the header and the rail', async () => {
    setHash('#/usage');
    render(<App />);
    await screen.findByRole('button', { name: /Usage/, current: 'page' });
    const skip = screen.getByRole('link', { name: 'Skip to content' });
    const focusables = document.querySelectorAll('a[href],button,input,textarea,select,[tabindex]:not([tabindex="-1"])');
    expect(focusables[0]).toBe(skip);
    fireEvent.click(skip);
    const main = document.querySelector('main')!;
    expect(main.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(main);
    expect(location.hash).toBe('#/usage'); // the route stays
  });

  it('a tab in the address wins over the saved view', async () => {
    setHash('#/usage');
    render(<App />);
    expect(await screen.findByRole('button', { name: /Usage/, current: 'page' })).toBeInTheDocument();
    expect(location.hash).toBe('#/usage');
  });

  it('switching tabs adds a history step, so Back returns to the previous tab', async () => {
    setHash('#/graph');
    render(<App />);
    await screen.findByRole('button', { name: /^Agents$/, current: 'page' });
    const before = history.length;
    fireEvent.click(screen.getByRole('button', { name: /Extensions/ }));
    expect(location.hash).toBe('#/extensions');
    expect(history.length).toBe(before + 1);
    // Back: the browser restores the old hash and fires hashchange
    act(() => { setHash('#/graph'); window.dispatchEvent(new HashChangeEvent('hashchange')); });
    expect(screen.getByRole('button', { name: /^Agents$/, current: 'page' })).toBeInTheDocument();
  });

  it('the number keys switch tabs too, and the graph is remembered as the view', async () => {
    const { api } = await import('./api');
    setHash('#/usage');
    render(<App />);
    await screen.findByRole('button', { name: /Usage/, current: 'page' });
    fireEvent.keyDown(window, { key: '1' });
    expect(screen.getByRole('button', { name: /^Agents$/, current: 'page' })).toBeInTheDocument();
    expect(location.hash).toBe('#/graph');
    expect(api.updateSettings).toHaveBeenCalledWith({ view: 'graph' });
  });
});

describe('App: settings changed in another tab', () => {
  it('a theme changed elsewhere is applied when this tab comes back, not only the header button', async () => {
    const { api } = await import('./api');
    document.documentElement.dataset.theme = 'light';
    render(<App />);
    await screen.findByRole('button', { name: /^Agents$/, current: 'page' });
    (api.getSettings as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ ...settings, theme: 'dim' });
    act(() => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe('dim'));
  });
});

describe('App: the intro replay', () => {
  it('leaving the replayed intro puts the open tab back in the address', async () => {
    setHash('#/welcome');
    render(<App />);
    expect(await screen.findByText('PRESS START')).toBeInTheDocument();
    // the intro listens for keys from the frame it shows (a layout effect): an Esc pressed at once is never lost
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(await screen.findByRole('button', { name: /^Agents$/, current: 'page' })).toBeInTheDocument();
    expect(location.hash).toBe('#/graph');
  });
});

describe('App: connection state', () => {
  beforeEach(() => { setHash('#/graph'); });
  it('before the first connection it says Connecting, not Reconnecting', async () => {
    mocks.live = { snapshot: null, events: [], connected: false };
    render(<App />);
    await screen.findByRole('button', { name: /^Agents$/, current: 'page' });
    expect(screen.queryByText(/Reconnecting/)).toBeNull();
    expect(screen.getByText('Connecting…')).toBeInTheDocument();
  });
  it('a dropped connection is shown once (the header badge), not twice', async () => {
    mocks.live = { snapshot: null, events: [], connected: true };
    const { rerender } = render(<App />);
    await screen.findByRole('button', { name: /^Agents$/, current: 'page' });
    mocks.live = { snapshot: null, events: [], connected: false };
    rerender(<App />);
    expect(screen.getAllByText(/Reconnecting/)).toHaveLength(1);
  });
});

describe('App: bottom nudges', () => {
  it('the plan question and the notifications nudge are stacked in one place, never drawn on top of each other', async () => {
    const { api } = await import('./api');
    vi.mocked(api.getSettings).mockResolvedValueOnce({ ...settings, planConfirmed: false } as never);
    vi.stubGlobal('Notification', Object.assign(function () {}, { permission: 'default', requestPermission: vi.fn() }));
    try { localStorage.removeItem('av-notify-nudge'); } catch { /* ignore */ }
    setHash('#/graph');
    const { container } = render(<App />);
    await screen.findByText(/Confirm your plan/);
    const stack = container.ownerDocument.querySelector('.nudges')!;
    expect(stack).not.toBeNull();
    expect(stack.querySelectorAll('.banner')).toHaveLength(2);
    vi.unstubAllGlobals();
  });
});

describe('App: kiosk mode', () => {
  it('leaving fullscreen with the browser (Esc) also leaves kiosk mode, so the tabs come back', async () => {
    setHash('#/graph');
    render(<App />);
    await screen.findByRole('button', { name: /^Agents$/, current: 'page' });
    fireEvent.keyDown(window, { key: 'f' });
    expect(document.body.classList.contains('kiosk')).toBe(true);
    act(() => { document.dispatchEvent(new Event('fullscreenchange')); }); // document.fullscreenElement is null: fullscreen ended
    expect(document.body.classList.contains('kiosk')).toBe(false);
  });
});

describe('App: everything follows the plan', () => {
  beforeEach(() => { setHash('#/graph'); mocks.live = { snapshot: null, events: [], connected: true }; mocks.views = null; });
  const withPlan = async (plan: string | null, account: unknown = { plan: { tier: 'default_claude_max_5x', seat: 'team_tier_1', since: null } }) => {
    const { api } = await import('./api');
    vi.mocked(api.getSettings).mockResolvedValue({ ...settings, plan, planPriceUsd: plan === 'team' ? 200 : null } as never);
    vi.mocked(api.get).mockImplementation((async (url: string) => (url === '/api/account' ? (account instanceof Error ? Promise.reject(account) : account) : url === '/api/health' ? { claudeDirOk: true, claudeDir: '/claude' } : {})) as never);
    const r = render(<App />);
    await screen.findByRole('button', { name: /^Agents$/, current: 'page' });
    return r;
  };
  afterEach(async () => { const { api } = await import('./api'); vi.mocked(api.getSettings).mockImplementation(async () => ({ ...settings }) as never); vi.mocked(api.get).mockImplementation((async (url: string) => (url === '/api/account' ? { plan: { tier: 'default_claude_max_5x', seat: 'team_tier_1', since: null } } : url === '/api/health' ? { claudeDirOk: true, claudeDir: '/claude' } : {})) as never); });

  it.each(['free', 'pro', 'proAnnual', 'max', 'ultra', 'team', 'enterprise'])('%s: the header shows plan limits, never "$ Today"', async plan => {
    await withPlan(plan);
    expect(screen.getByText('Plan limits')).toBeInTheDocument();
    expect(screen.queryByText('Today')).toBeNull();
  });
  it('api: the header shows "$ Today" (real spend) and never plan limits', async () => {
    await withPlan('api');
    expect(screen.getByText('Today')).toBeInTheDocument();
    expect(screen.queryByText('Plan limits')).toBeNull();
  });
  it('no plan chosen: the detected one — an API-key account (no plan in ~/.claude.json) is spend', async () => {
    await withPlan(null, { plan: null });
    await waitFor(() => expect(screen.getByText('Today')).toBeInTheDocument());
  });
  it('no plan chosen and the account unknown: never shown as a bill, and the views are told it is unknown (not "API key")', async () => {
    await withPlan(null, new Error('down'));
    expect(screen.getByText('Plan limits')).toBeInTheDocument();
    expect(mocks.views?.detected ?? null).toBeNull();
  });
  it('limit notifications fire on a plan, never with an API key — and follow a plan change', async () => {
    const made: string[] = [];
    vi.stubGlobal('Notification', Object.assign(function (this: unknown, t: string) { made.push(t); }, { permission: 'granted', requestPermission: vi.fn() }));
    const w = { key: 'fiveHour:9:p80', window: 'fiveHour', kind: 'p80', usedPct: 82, resetsAt: Date.now() + 3_600_000 };
    mocks.live = { snapshot: { kpis: { agentsRunning: 0, needsYou: 0, tokensPerMin: 0, tokensToday: 0, costTodayUsd: 0 }, sessions: [], serverTime: 0, limits: { ts: Date.now(), stale: false, fiveHour: { usedPct: 82, resetsAt: w.resetsAt }, warnings: [w] } }, events: [], connected: true };
    const r = await withPlan('api');
    await new Promise(res => setTimeout(res, 20));
    expect(made).toEqual([]);
    r.unmount();
    await withPlan('team');
    await waitFor(() => expect(made.some(t => t.includes('5-hour session limit at 82%'))).toBe(true));
    vi.unstubAllGlobals();
  });
});

describe('App: deferred fixes', () => {
  beforeEach(() => { mocks.live = { snapshot: null, events: [], connected: true }; });
  afterEach(async () => { const { api } = await import('./api'); vi.mocked(api.getSettings).mockImplementation(async () => ({ ...settings }) as never); });
  it('the plan question names the plan in force — a chosen plan, not the detected one', async () => {
    const { api } = await import('./api');
    vi.mocked(api.getSettings).mockResolvedValue({ ...settings, plan: 'max', planPriceUsd: null, planConfirmed: false } as never);
    setHash('#/graph');
    render(<App />);
    const b = await screen.findByText(/Confirm your plan/);
    const text = b.closest('.banner')!.textContent!;
    expect(text).toContain('Max');
    expect(text).not.toMatch(/detected/);
  });
  it('/ on History focuses its search field; on Usage and Toolkit it does nothing and never throws', async () => {
    setHash('#/history');
    render(<App />);
    await screen.findByRole('button', { name: /^Sessions/, current: 'page' });
    const main = document.querySelector('main')!;
    const box = document.createElement('input'); box.setAttribute('data-search', ''); main.appendChild(box);
    fireEvent.keyDown(window, { key: '/' });
    expect(document.activeElement).toBe(box);
    box.remove(); box.blur();
    fireEvent.keyDown(window, { key: 'u' });
    expect(() => fireEvent.keyDown(window, { key: '/' })).not.toThrow();
  });
});

describe('App: QA round 4 — shell', () => {
  beforeEach(() => { setHash('#/graph'); mocks.live = { snapshot: null, events: [], connected: true }; mocks.views = null; });
  afterEach(async () => { const { api } = await import('./api'); vi.mocked(api.updateSettings).mockClear(); });

  it('T switches the theme with exactly one save, also under React StrictMode', async () => {
    const { api } = await import('./api');
    const { StrictMode } = await import('react');
    render(<StrictMode><App /></StrictMode>);
    await screen.findByRole('button', { name: /^Agents$/, current: 'page' });
    vi.mocked(api.updateSettings).mockClear();
    await act(async () => { fireEvent.keyDown(window, { key: 't' }); });
    expect(api.updateSettings).toHaveBeenCalledTimes(1);
    expect(api.updateSettings).toHaveBeenCalledWith({ theme: 'dim' });
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe('dim'));
  });

  it('a save that fails is undone and said, never silent (the theme flips back, a banner offers Retry)', async () => {
    const { api } = await import('./api');
    render(<App />);
    await screen.findByRole('button', { name: /^Agents$/, current: 'page' });
    const before = document.documentElement.dataset.theme;
    vi.mocked(api.updateSettings).mockRejectedValueOnce(new Error('403'));
    await act(async () => { fireEvent.keyDown(window, { key: 't' }); });
    expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn't save/);
    expect(document.documentElement.dataset.theme).toBe(before);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry' })); });
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe('dim'));
    expect(screen.queryByText(/Couldn't save/)).toBeNull();
  });

  it('typing in an editable element never triggers a shortcut', async () => {
    render(<App />);
    await screen.findByRole('button', { name: /^Agents$/, current: 'page' });
    const ed = document.createElement('div'); ed.contentEditable = 'true'; document.body.appendChild(ed);
    Object.defineProperty(ed, 'isContentEditable', { value: true });
    fireEvent.keyDown(ed, { key: '3' });
    expect(screen.getByRole('button', { name: /^Agents$/, current: 'page' })).toBeInTheDocument();
    ed.remove();
  });

  it('Back / Forward to another tab closes the side panel, like a click on that tab', async () => {
    render(<App />);
    await screen.findByRole('button', { name: /^Agents$/, current: 'page' });
    act(() => { (mocks.views!.setFocusAgent as (f: unknown) => void)({ sessionId: 'S', agentId: 'main' }); });
    expect(mocks.views!.focusAgent).toEqual({ sessionId: 'S', agentId: 'main' });
    act(() => { setHash('#/usage'); window.dispatchEvent(new HashChangeEvent('hashchange')); });
    expect(screen.getByRole('button', { name: /Usage/, current: 'page' })).toBeInTheDocument();
    expect(mocks.views!.focusAgent).toBeNull();
  });

  it('the ? key opens the shortcut list (there is no ? button in the header any more — the list also lives in Settings), Esc closes it', async () => {
    render(<App />);
    await screen.findByRole('button', { name: /^Agents$/, current: 'page' });
    expect(screen.queryByRole('button', { name: 'Keyboard shortcuts' })).toBeNull();
    fireEvent.keyDown(window, { key: '?' });
    expect(screen.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).toBeNull();
  });
});

describe('App: the notifications nudge', () => {
  it('goes away once notifications are allowed elsewhere (Settings, the browser), without a reload', async () => {
    const N = Object.assign(function () {}, { permission: 'default', requestPermission: vi.fn() });
    vi.stubGlobal('Notification', N);
    try { localStorage.removeItem('av-notify-nudge'); } catch { /* ignore */ }
    setHash('#/graph');
    mocks.live = { snapshot: null, events: [], connected: true };
    const { rerender } = render(<App />);
    expect(await screen.findByText(/Get a desktop notification/)).toBeInTheDocument();
    N.permission = 'granted';
    mocks.live = { snapshot: null, events: [], connected: true };
    rerender(<App />);
    expect(screen.queryByText(/Get a desktop notification/)).toBeNull();
    vi.unstubAllGlobals();
  });
});

describe('App: views can switch tabs', () => {
  it('a view asking for History (Toolkit "Where it failed" → Open) gets the History tab and the address follows', async () => {
    setHash('#/toolkit');
    mocks.live = { snapshot: null, events: [], connected: true };
    render(<App />);
    await screen.findByRole('button', { name: /Extensions/, current: 'page' });
    act(() => { (mocks.views!.onTab as (t: string) => void)('history'); });
    expect(screen.getByRole('button', { name: /^Sessions/, current: 'page' })).toBeInTheDocument();
    expect(location.hash).toBe('#/sessions');
  });
});

describe('App: the command palette (⌘K / Ctrl+K)', () => {
  const sess = { id: 'aaaa1111-0000-0000-0000-000000000001', name: 'Fix login bug', cwd: '/w', branch: 'main', source: 'cli', status: 'running', startedAt: 0, lastEventAt: Date.now(), tokens: 0, costUsd: 0, agents: [{ id: 'main', parentId: null, type: 'main', description: '', task: '', status: 'running', startedAt: 0, tokens: 0, toolCalls: 0, children: 0 }] };
  beforeEach(() => { setHash('#/usage'); mocks.live = { snapshot: { sessions: [sess], kpis: { needsYou: 0 } }, events: [], connected: true }; mocks.views = null; try { localStorage.clear(); } catch { /* ignore */ } });

  it('⌘K opens it, also while typing in a field; ⌘K again closes it', async () => {
    render(<App />);
    await screen.findByRole('button', { name: /Usage/, current: 'page' });
    const box = document.createElement('input'); document.body.appendChild(box); box.focus();
    fireEvent.keyDown(box, { key: 'k', metaKey: true });
    expect(screen.getByRole('dialog', { name: 'Command palette' })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'k', metaKey: true });
    expect(screen.queryByRole('dialog', { name: 'Command palette' })).toBeNull();
    box.remove();
  });

  it('Ctrl+K opens it too; there is no header button for it', async () => {
    render(<App />);
    await screen.findByRole('button', { name: /Usage/, current: 'page' });
    expect(screen.queryByRole('button', { name: /Command palette/ })).toBeNull();
    fireEvent.keyDown(window, { key: 'K', ctrlKey: true });
    expect(screen.getByRole('dialog', { name: 'Command palette' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Command palette' })).toBeNull();
  });

  it('never opens over another dialog', async () => {
    render(<App />);
    await screen.findByRole('button', { name: /Usage/, current: 'page' });
    fireEvent.keyDown(window, { key: '?' });
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    expect(screen.queryByRole('dialog', { name: 'Command palette' })).toBeNull();
  });

  it('picking a live session goes to the Agents tab and opens its panel (the card is revealed by the same path as the attention panel)', async () => {
    render(<App />);
    await screen.findByRole('button', { name: /Usage/, current: 'page' });
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'login' } });
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    expect(screen.getByRole('button', { name: /^Agents$/, current: 'page' })).toBeInTheDocument();
    expect(mocks.views!.focusAgent).toEqual({ sessionId: sess.id, agentId: 'main' });
  });

  it('picking a tab switches to it', async () => {
    render(<App />);
    await screen.findByRole('button', { name: /Usage/, current: 'page' });
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'toolkit' } });
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    expect(screen.getByRole('button', { name: /Extensions/, current: 'page' })).toBeInTheDocument();
  });

  it('a History session: the History tab opens and the replay is asked for', async () => {
    const { api } = await import('./api');
    vi.mocked(api.sessions).mockResolvedValueOnce([{ id: 'cccc3333-0000-0000-0000-000000000003', name: 'Old migration', cwd: '/w', branch: '', source: 'cli', startedAt: 0, endedAt: 1, lastEventAt: 1, agents: 1, tokens: 0, costUsd: 0 }] as never);
    const seen: string[] = [];
    const h = (e: Event) => seen.push((e as CustomEvent<string>).detail);
    window.addEventListener('av:open-replay', h);
    render(<App />);
    await screen.findByRole('button', { name: /Usage/, current: 'page' });
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'migration' } });
    await screen.findByText('Old migration');
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    expect(screen.getByRole('button', { name: /^Sessions/, current: 'page' })).toBeInTheDocument();
    expect(seen).toEqual(['cccc3333-0000-0000-0000-000000000003']);
    window.removeEventListener('av:open-replay', h);
  });
});

describe('App: a new session', () => {
  it('N opens New session; Start closes it at once and opens the new session on its Chat as soon as its card exists', async () => {
    const { api } = await import('./api');
    setHash('#/graph');
    const { rerender } = render(<App />);
    await screen.findByRole('button', { name: /^Agents$/, current: 'page' });
    fireEvent.keyDown(window, { key: 'n' });
    const dlg = screen.getByRole('dialog', { name: 'New session' });
    await waitFor(() => expect(within(dlg).getByRole('button', { name: /^Folder: / })).toHaveAttribute('title', '/Users/u/app')); // the folder chip under the task
    fireEvent.change(within(dlg).getByLabelText('What should Claude do?'), { target: { value: 'Say hi' } });
    await waitFor(() => expect(within(dlg).getByRole('button', { name: /Start/ })).toBeEnabled());
    fireEvent.click(within(dlg).getByRole('button', { name: /Start/ }));
    await waitFor(() => expect(api.newSession).toHaveBeenCalledWith(expect.objectContaining({ cwd: '/Users/u/app', message: 'Say hi', mode: 'ask' })));
    // the dialog closes at once; the banner says it starts until the session exists
    expect(await screen.findByText(/Starting Claude in app/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'New session' })).toBeNull();
    mocks.live.snapshot = { sessions: [{ id: 'S1', name: 'new', cwd: '/Users/u/app', status: 'running', agents: [] }], kpis: {} };
    rerender(<App />);
    await waitFor(() => expect(mocks.views!.focusAgent).toEqual({ sessionId: 'S1', agentId: 'main', pane: 'chat' }));
    expect(screen.queryByText(/Starting Claude in app/)).toBeNull();
    expect(screen.queryByRole('dialog', { name: 'New session' })).toBeNull();
    mocks.live.snapshot = null;
  });

  it('Alt+N opens New session also while you type in a box (N alone types the letter there)', async () => {
    setHash('#/graph');
    render(<App />);
    await screen.findByRole('button', { name: /^Agents$/, current: 'page' });
    const box = document.createElement('textarea'); document.body.appendChild(box); box.focus();
    fireEvent.keyDown(box, { key: 'n' });
    expect(screen.queryByRole('dialog', { name: 'New session' })).toBeNull();
    // Mac: Alt+N is a dead key (key '˜'), so it is read by the physical key
    fireEvent.keyDown(box, { key: '˜', code: 'KeyN', altKey: true });
    expect(screen.getByRole('dialog', { name: 'New session' })).toBeInTheDocument();
    box.remove();
  });

  it('a second start while the first one is still starting: each keeps its own banner, so the first one\'s error is not lost', async () => {
    const { api } = await import('./api');
    let failFirst!: (e: Error) => void;
    (api.newSession as ReturnType<typeof vi.fn>).mockImplementationOnce(() => new Promise((_, rej) => { failFirst = rej; })).mockImplementationOnce(() => new Promise(() => {}));
    setHash('#/graph');
    render(<App />);
    await screen.findByRole('button', { name: /^Agents$/, current: 'page' });
    for (const t of ['First', 'Second']) {
      fireEvent.keyDown(window, { key: 'n' });
      const dlg = screen.getByRole('dialog', { name: 'New session' });
      await waitFor(() => expect(within(dlg).getByRole('button', { name: /^Folder: / })).toHaveAttribute('title', '/Users/u/app'));
      fireEvent.change(within(dlg).getByLabelText('What should Claude do?'), { target: { value: t } });
      fireEvent.click(within(dlg).getByRole('button', { name: /^Start/ }));
    }
    expect(screen.getAllByText(/Starting Claude in app/)).toHaveLength(2);
    await act(async () => { failFirst(new Error('folder outside your home')); });
    expect(await screen.findByRole('alert')).toHaveTextContent('outside your home');
    expect(screen.getByText(/Starting Claude in app/)).toBeInTheDocument();
  });

  it('+ on a project opens New session in that folder', async () => {
    setHash('#/graph');
    render(<App />);
    await screen.findByRole('button', { name: /^Agents$/, current: 'page' });
    act(() => { window.dispatchEvent(new CustomEvent('av:new-session', { detail: { cwd: '/Users/u/other' } })); });
    const dlg = screen.getByRole('dialog', { name: 'New session' });
    await waitFor(() => expect(within(dlg).getByRole('button', { name: /^Folder: / })).toHaveAttribute('title', '/Users/u/other')); // the folder chip under the task
  });
});

describe('applyTheme', () => {
  it('switches at once: no colour transition on every element (thousands of nodes froze the page for ~0.5 s)', async () => {
    const { applyTheme } = await import('./App');
    const el = document.documentElement;
    applyTheme('light'); applyTheme('dim');
    expect(el.dataset.theme).toBe('dim');
    expect(el.classList.contains('theming')).toBe(false);
    const css = require('node:fs').readFileSync(require('node:path').join(__dirname, 'styles.css'), 'utf8') as string;
    expect(css).not.toMatch(/\.theming/); // no colour transition on every element while the theme changes
  });
});
