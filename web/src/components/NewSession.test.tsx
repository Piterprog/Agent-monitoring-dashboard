import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act, within } from '@testing-library/react';
import type { LiveSession, SessionSummary } from '@av/shared';
import { NewSession, PendingStart, type NewSessionProps } from './NewSession';

afterEach(() => { cleanup(); try { localStorage.clear(); } catch { /* */ } });

const FOLDERS = [{ cwd: '/Users/u/work/app', name: 'app', lastUsed: 2, sessions: 3 }, { cwd: '/Users/u/site', name: 'site', lastUsed: 1, sessions: 1 }];
const MODELS = [{ id: 'claude-opus-5-5', label: 'Opus 5.5' }, { id: 'claude-haiku-5-5', label: 'Haiku 5.5' }];
const RECIPES = [{ title: 'Plan first', text: 'Make a plan before you change anything.' }];

/** the folder chip under the task (its title is the full path) */
const chip = () => screen.getByRole('button', { name: /^Folder: |^Pick a folder/ });
const folderValue = () => (chip().title.startsWith('/') ? chip().title : '');
/** the folder picker opens from the chip */
const openPicker = () => { if (chip().getAttribute('aria-expanded') !== 'true') fireEvent.click(chip()); };
const folderInput = () => { openPicker(); return screen.getByLabelText('Folder') as HTMLInputElement; };
const recents = () => { openPicker(); return screen.getByRole('group', { name: 'Recent projects' }); };
const browseBtn = () => { openPicker(); return screen.getByRole('button', { name: 'Browse' }); };
/** the folder's sessions are folded into one line until asked for */
const listHere = async () => { await screen.findByRole('button', { name: /already in/ }); sessionsHere(); return screen.getByRole('list', { name: 'Sessions in app' }); };
const sessionsHere = () => { const b = screen.getByRole('button', { name: /already in/ }); if (b.getAttribute('aria-expanded') !== 'true') fireEvent.click(b); };

function setup(p: Partial<NewSessionProps> = {}) {
  const props: NewSessionProps = {
    folders: vi.fn(async () => FOLDERS), recipes: vi.fn(async () => RECIPES), models: MODELS, defaultModel: 'claude-haiku-5-5',
    browse: vi.fn(async (p?: string) => (p === '/Users/u/work'
      ? { path: '/Users/u/work', home: '/Users/u', parent: '/Users/u', dirs: [{ name: 'app', path: '/Users/u/work/app', git: true, sessions: 3 }, { name: 'notes', path: '/Users/u/work/notes', git: false, sessions: 0 }] }
      : { path: '/Users/u', home: '/Users/u', parent: null, dirs: [{ name: 'work', path: '/Users/u/work', git: false, sessions: 0 }] })),
    status: { available: true }, start: vi.fn(async () => ({ sessionId: 'S1' })), sessions: [], attach: vi.fn(async () => null), history: vi.fn(async () => []), send: vi.fn(async () => new ReadableStream<Uint8Array>()), onOpen: vi.fn(), onStarted: vi.fn(), onBackground: vi.fn(), onClose: vi.fn(), ...p,
  };
  const view = render(<NewSession {...props} />);
  return Object.assign(props, { rerender: (q: Partial<NewSessionProps>) => view.rerender(<NewSession {...props} {...q} />) });
}

describe('NewSession', () => {
  it('is a labelled modal dialog; Esc and Cancel close it', async () => {
    const p = setup();
    expect(screen.getByRole('dialog', { name: 'New session' })).toHaveAttribute('aria-modal', 'true');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(p.onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(p.onClose).toHaveBeenCalledTimes(2);
  });

  it('recent projects are one click away, by name and ~ path; the first is picked; a typed path works', async () => {
    setup();
    await waitFor(() => expect(folderValue()).toBe('/Users/u/work/app'));
    const rec = recents();
    const site = within(rec).getByRole('button', { name: /site/ });
    expect(within(rec).getByRole('button', { name: /app/ })).toHaveAttribute('aria-pressed', 'true');
    expect(site).toHaveTextContent('~/site');
    fireEvent.click(site); // picking closes the picker: the chip names the folder
    expect(folderValue()).toBe('/Users/u/site');
    expect(screen.queryByRole('group', { name: 'Recent projects' })).toBeNull();
    expect(within(recents()).getByRole('button', { name: /site/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(folderInput(), { target: { value: '/Users/u/new' } });
    expect(folderValue()).toBe('/Users/u/new');
  });

  it('a folder handed in (+ on a project) wins over the recent one', async () => {
    setup({ initialCwd: '/Users/u/site' });
    await waitFor(() => expect(recents()).toBeInTheDocument());
    expect(folderValue()).toBe('/Users/u/site');
  });

  it('modes are exactly Ask me / Allow edits / Auto mode / Plan only, Ask me first; the model defaults to the one used lately', () => {
    setup();
    const mode = screen.getByLabelText('Permissions') as HTMLSelectElement;
    expect([...mode.options].map(o => o.value).sort()).toEqual(['ask', 'auto', 'edits', 'plan']);
    expect(mode.value).toBe('ask');
    expect((screen.getByLabelText('Model') as HTMLSelectElement).value).toBe('claude-haiku-5-5');
  });

  it('Start waits for a folder and a message; a recipe fills the message without starting', async () => {
    const p = setup();
    const go = screen.getByRole('button', { name: /Start/ });
    expect(go).toBeDisabled();
    fireEvent.click(await screen.findByRole('button', { name: 'Plan first' }));
    expect((screen.getByLabelText('What should Claude do?') as HTMLTextAreaElement).value).toBe('Make a plan before you change anything.');
    expect(p.start).not.toHaveBeenCalled();
    await waitFor(() => expect(go).toBeEnabled());
    // a recipe never wipes what you wrote: it is added under it
    fireEvent.change(screen.getByLabelText('What should Claude do?'), { target: { value: 'Fix the login bug.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Plan first' }));
    expect((screen.getByLabelText('What should Claude do?') as HTMLTextAreaElement).value).toBe('Fix the login bug.\n\nMake a plan before you change anything.');
    fireEvent.change(folderInput(), { target: { value: '' } });
    expect(go).toBeDisabled();
  });

  it('Enter starts, as in the chat (Shift+Enter is a new line); the effort picked goes along', async () => {
    const p = setup();
    await waitFor(() => expect(folderValue()).not.toBe(''));
    const box = screen.getByLabelText('What should Claude do?');
    fireEvent.change(box, { target: { value: 'Plan the migration' } });
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
    expect(p.start).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Effort'), { target: { value: 'high' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(p.start).toHaveBeenCalledWith({ cwd: '/Users/u/work/app', message: 'Plan the migration', model: 'claude-haiku-5-5', mode: 'ask', effort: 'high' }));
  });

  it('a name for the new session goes with it (optional; Claude Code shows it everywhere)', async () => {
    const p = setup();
    await waitFor(() => expect(folderValue()).not.toBe(''));
    fireEvent.change(screen.getByLabelText('Session name (optional)'), { target: { value: '  Fix login  ' } });
    const box = screen.getByLabelText('What should Claude do?');
    fireEvent.change(box, { target: { value: 'Go' } });
    fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(p.start).toHaveBeenCalledWith(expect.objectContaining({ message: 'Go', name: 'Fix login' })));
  });
  it('Start (or Ctrl+Enter) sends folder, message, model and mode, then hands the new id on', async () => {
    const p = setup();
    await waitFor(() => expect(folderValue()).not.toBe(''));
    const box = screen.getByLabelText('What should Claude do?');
    fireEvent.change(box, { target: { value: 'Fix the flaky test' } });
    fireEvent.change(screen.getByLabelText('Permissions'), { target: { value: 'edits' } });
    fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(p.start).toHaveBeenCalledWith({ cwd: '/Users/u/work/app', message: 'Fix the flaky test', model: 'claude-haiku-5-5', mode: 'edits' }));
    // the dialog stays and says it is starting until the session exists, then hands it on
    expect(await screen.findByRole('status')).toHaveTextContent('Starting Claude in app…');
    expect(p.onStarted).not.toHaveBeenCalled();
    p.rerender({ sessions: [{ id: 'S1', name: 'x', cwd: '/Users/u/work/app', status: 'running', agents: [] } as never] });
    await waitFor(() => expect(p.onStarted).toHaveBeenCalledWith('S1', '/Users/u/work/app'));
  });

  it('a folder Claude Code was not trusted in: says what trusting means, and starts only after "Trust this folder and start"', async () => {
    const start = vi.fn(async (b: { trust?: boolean }) => { if (!b.trust) throw new Error('folder not trusted'); return { sessionId: 'S1' }; });
    setup({ start: start as never });
    await waitFor(() => expect(folderValue()).not.toBe(''));
    fireEvent.change(screen.getByLabelText('What should Claude do?'), { target: { value: 'Do it' } });
    fireEvent.click(screen.getByRole('button', { name: /^Start/ }));
    const warn = await screen.findByRole('alert');
    expect(warn).toHaveTextContent('Claude Code has not been trusted in this folder yet');
    expect(warn).toHaveTextContent('hooks and MCP servers');
    expect(start).toHaveBeenCalledTimes(1);
    expect((screen.getByLabelText('What should Claude do?') as HTMLTextAreaElement).value).toBe('Do it');
    fireEvent.click(screen.getByRole('button', { name: 'Trust this folder and start' }));
    await waitFor(() => expect(start).toHaveBeenCalledTimes(2));
    expect(start.mock.calls[1]![0]).toMatchObject({ trust: true, message: 'Do it' });
    expect(await screen.findByRole('status')).toHaveTextContent(/Starting Claude in/);
  });
  it('a folder Claude Code itself never trusted: how to trust it once (the session then shows in Claude Code), or start here only', async () => {
    const start = vi.fn(async (b: { trust?: boolean }) => { if (!b.trust) throw new Error('folder not trusted by Claude Code'); return { sessionId: 'S1' }; });
    setup({ start: start as never });
    await waitFor(() => expect(folderValue()).not.toBe(''));
    fireEvent.change(screen.getByLabelText('What should Claude do?'), { target: { value: 'Do it' } });
    fireEvent.click(screen.getByRole('button', { name: /^Start/ }));
    const warn = await screen.findByRole('alert');
    expect(warn).toHaveTextContent('Claude Code has not been trusted in this folder yet');
    expect(warn).toHaveTextContent(`cd ${folderValue()} && claude`);
    expect(within(warn).getByRole('button', { name: /Copy/ })).toBeTruthy();
    fireEvent.click(within(warn).getByRole('button', { name: 'Start here only' }));
    await waitFor(() => expect(start).toHaveBeenCalledTimes(2));
    expect(start.mock.calls[1]![0]).toMatchObject({ trust: true, message: 'Do it' });
  });
  it('the trust question belongs to one folder: picking another one takes it away', async () => {
    setup({ start: vi.fn(async () => { throw new Error('folder not trusted'); }) });
    await waitFor(() => expect(folderValue()).not.toBe(''));
    fireEvent.change(screen.getByLabelText('What should Claude do?'), { target: { value: 'Do it' } });
    fireEvent.click(screen.getByRole('button', { name: /^Start/ }));
    await screen.findByRole('button', { name: 'Trust this folder and start' });
    fireEvent.change(folderInput(), { target: { value: '/Users/u/other' } });
    expect(screen.queryByRole('button', { name: 'Trust this folder and start' })).toBeNull();
  });
  it('an error is shown and the message stays', async () => {
    setup({ start: vi.fn(async () => { throw new Error('folder outside your home'); }) });
    await waitFor(() => expect(folderValue()).not.toBe(''));
    fireEvent.change(screen.getByLabelText('What should Claude do?'), { target: { value: 'Do it' } });
    fireEvent.click(screen.getByRole('button', { name: /Start/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That folder is outside your home folder. Pick a project inside it.');
    expect((screen.getByLabelText('What should Claude do?') as HTMLTextAreaElement).value).toBe('Do it');
  });

  it('Claude stops before the session exists: the reason shows in the dialog and you can try again', async () => {
    const enc = (o: object) => new TextEncoder().encode(JSON.stringify(o) + '\n');
    const attach = vi.fn(async () => new ReadableStream<Uint8Array>({ start(c) { c.enqueue(enc({ type: 'bridge_error', code: 1, stderr: 'Error: model not found' })); c.close(); } }));
    setup({ attach });
    await waitFor(() => expect(folderValue()).not.toBe(''));
    fireEvent.change(screen.getByLabelText('What should Claude do?'), { target: { value: 'Do it' } });
    fireEvent.click(screen.getByRole('button', { name: /Start/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('model not found');
    expect(screen.getByRole('button', { name: /Start/ })).toBeEnabled();
  });

  it('while it starts, Hide keeps it going in the background', async () => {
    const p = setup();
    await waitFor(() => expect(folderValue()).not.toBe(''));
    fireEvent.change(screen.getByLabelText('What should Claude do?'), { target: { value: 'Do it' } });
    fireEvent.click(screen.getByRole('button', { name: /Start/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Hide' }));
    expect(p.onBackground).toHaveBeenCalledWith('S1', '/Users/u/work/app');
  });

  it('while it starts, Esc does what Hide does: the start goes on and shows in the banner', async () => {
    const p = setup();
    await waitFor(() => expect(folderValue()).not.toBe(''));
    fireEvent.change(screen.getByLabelText('What should Claude do?'), { target: { value: 'Do it' } });
    fireEvent.click(screen.getByRole('button', { name: /Start/ }));
    await screen.findByRole('button', { name: 'Hide' });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(p.onBackground).toHaveBeenCalledWith('S1', '/Users/u/work/app');
    expect(p.onClose).not.toHaveBeenCalled();
  });

  it('remembers folder, model, permissions and an unsent task for next time; a started task is not kept', async () => {
    setup();
    await waitFor(() => expect(folderValue()).not.toBe(''));
    fireEvent.click(within(recents()).getByRole('button', { name: /site/ }));
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'claude-opus-5-5' } });
    fireEvent.change(screen.getByLabelText('Permissions'), { target: { value: 'plan' } });
    fireEvent.change(screen.getByLabelText('What should Claude do?'), { target: { value: 'Half-written idea' } });
    cleanup();
    const p = setup();
    await waitFor(() => expect(recents()).toBeInTheDocument());
    expect(folderValue()).toBe('/Users/u/site');
    expect((screen.getByLabelText('Model') as HTMLSelectElement).value).toBe('claude-opus-5-5');
    expect((screen.getByLabelText('Permissions') as HTMLSelectElement).value).toBe('plan');
    expect((screen.getByLabelText('What should Claude do?') as HTMLTextAreaElement).value).toBe('Half-written idea');
    fireEvent.click(screen.getByRole('button', { name: /Start/ }));
    await waitFor(() => expect(p.start).toHaveBeenCalled());
    cleanup();
    setup();
    expect((screen.getByLabelText('What should Claude do?') as HTMLTextAreaElement).value).toBe('');
  });

  it('a remembered folder that is no longer among your folders (deleted since) gives way to the newest one', async () => {
    localStorage.setItem('av.newSession', JSON.stringify({ cwd: '/Users/u/deleted-since' }));
    setup();
    await waitFor(() => expect(folderValue()).toBe('/Users/u/work/app'));
  });

  it('Remote Control: offered for a background session; checked, the session starts connected and it is remembered', async () => {
    const p = setup({ status: { available: true, approvals: true, background: true } });
    await waitFor(() => expect(folderValue()).not.toBe(''));
    const rc = screen.getByRole('checkbox', { name: /Remote Control/ });
    expect(rc).not.toBeChecked();
    fireEvent.click(rc);
    const box = screen.getByLabelText('What should Claude do?');
    fireEvent.change(box, { target: { value: 'Go' } });
    fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(p.start).toHaveBeenCalledWith(expect.objectContaining({ message: 'Go', remote: true })));
    expect(JSON.parse(localStorage.getItem('av.newSession')!).remote).toBe(true);
    // not a background session (the dashboard's own run): not offered
    p.rerender({ status: { available: true } });
    expect(screen.queryByRole('checkbox', { name: /Remote Control/ })).toBeNull();
  });
  it('Run on: Cloud — claude --cloud with the folder, task and model; no permissions, effort or Remote; remembered', async () => {
    const c = { id: 'session_01TestCloudSession000', url: 'https://claude.ai/code/session_01TestCloudSession000', title: 'Go', cwd: '/Users/u/work/app', task: 'Go', createdAt: 1 };
    const startCloud = vi.fn(async () => c), onCloud = vi.fn();
    const p = setup({ status: { available: true, approvals: true, background: true }, startCloud, onCloud });
    await waitFor(() => expect(folderValue()).not.toBe(''));
    fireEvent.change(screen.getByLabelText('Run on'), { target: { value: 'cloud' } });
    for (const n of ['Permissions', 'Effort']) expect(screen.queryByLabelText(n)).toBeNull();
    expect(screen.queryByRole('checkbox', { name: /Remote Control/ })).toBeNull();
    expect(document.querySelector('.ns-modehelp')!.textContent).toMatch(/GitHub/);
    const box = screen.getByLabelText('What should Claude do?');
    fireEvent.change(box, { target: { value: 'Go' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(startCloud).toHaveBeenCalledWith({ cwd: '/Users/u/work/app', task: 'Go', model: 'claude-haiku-5-5' }));
    expect(p.start).not.toHaveBeenCalled();
    await waitFor(() => expect(onCloud).toHaveBeenCalledWith(c));
    expect(JSON.parse(localStorage.getItem('av.newSession')!).where).toBe('cloud');
  });
  it('Run on is offered only with the chat helper and a way to start in the cloud', () => {
    setup({ status: { available: false, reason: 'no-token' }, startCloud: vi.fn() });
    expect(screen.queryByLabelText('Run on')).toBeNull();
  });
  it('says what the chosen permissions mean, and where Claude\'s questions reach you', () => {
    const p = setup({ status: { available: true, approvals: true, background: true } });
    const help = () => document.querySelector('.ns-modehelp')!.textContent;
    expect(help()).toBe('Ask me: Claude asks before every file edit and command. It runs as a Claude Code background session (claude agents, /resume); you answer its questions in its Chat here.');
    fireEvent.change(screen.getByLabelText('Permissions'), { target: { value: 'plan' } });
    expect(help()).toMatch(/^Plan only: Claude only reads and writes a plan; it changes nothing until you approve the plan\./);
    // answering off: the dashboard's own run, which asks in the chat (not listed in Claude Code until it is on)
    p.rerender({ status: { available: true } });
    fireEvent.change(screen.getByLabelText('Permissions'), { target: { value: 'ask' } });
    expect(help()).toMatch(/You answer its questions in its Chat here\. To have it as a Claude Code background session \(claude agents, \/resume\), turn on Settings → Connections → “Answer terminal prompts and questions here”\./);
    // answering on, but the installed hook is older: still the dashboard's own run — say what to update
    p.rerender({ status: { available: true, approvals: true } });
    expect(help()).toMatch(/You answer its questions in its Chat here\. To have it as a Claude Code background session \(claude agents, \/resume\), run the install command in Settings → Connections again: the installed hook is from an older version\./);
  });

  it('the chat helper is off: says how to start it, and Start stays off', async () => {
    setup({ status: { available: false, reason: 'not-running' } });
    expect(screen.getByText('sh helper/bridge.sh')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('What should Claude do?'), { target: { value: 'Do it' } });
    await waitFor(() => expect(folderValue()).not.toBe(''));
    expect(screen.getByRole('button', { name: /Start/ })).toBeDisabled();
    // the helper alone sees your disk: no browsing without it
    expect(browseBtn()).toBeDisabled();
  });
});

const sess = (id: string) => ({ id, name: 'x', cwd: '/w', status: 'running', agents: [] }) as unknown as LiveSession;
const stream = (lines: object[]) => new ReadableStream<Uint8Array>({ start(c) { for (const l of lines) c.enqueue(new TextEncoder().encode(JSON.stringify(l) + '\n')); c.close(); } });

const NOW = Date.now();
const live = (id: string, name: string, cwd: string, status: string, ago: number) => ({ id, name, cwd, status, lastEventAt: NOW - ago, startedAt: NOW - ago - 1000, agents: [{ id: 'main', status: status === 'running' ? 'running' : 'done' }] }) as unknown as LiveSession;
const past = (id: string, name: string, cwd: string, ago: number) => ({ id, name, cwd, branch: '', source: 'cli', startedAt: NOW - ago - 1000, endedAt: NOW - ago, lastEventAt: NOW - ago, agents: 1, tokens: 0, costUsd: 0 }) as unknown as SessionSummary;

describe("NewSession: the folder's sessions", () => {
  const APP = '/Users/u/work/app';
  const many = () => ({
    sessions: [live('L1', 'Fix checkout totals', APP, 'running', 60_000), live('X', 'Elsewhere', '/Users/u/site', 'running', 1000)],
    history: vi.fn(async (cwd: string) => (cwd === APP ? [past('L1', 'Fix checkout totals', APP, 60_000), past('H1', 'Add Stripe webhooks', APP, 7_200_000), past('H2', 'Refactor cart', APP, 90_000_000)] : [])),
  });

  it("lists the picked folder's sessions: live ones first with Open, older ones with Continue, each once", async () => {
    const p = setup(many());
    const list = await listHere();
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(3));
    const rows = within(list).getAllByRole('listitem');
    expect(rows.map(r => r.querySelector('b')!.textContent)).toEqual(['Fix checkout totals', 'Add Stripe webhooks', 'Refactor cart']);
    expect(within(rows[0]!).getByRole('button', { name: 'Open Fix checkout totals' })).toBeInTheDocument();
    expect(within(rows[1]!).getByRole('button', { name: 'Continue Add Stripe webhooks' })).toBeInTheDocument();
    expect(p.history).toHaveBeenCalledWith(APP);
    expect(rows[1]!.textContent).toMatch(/2h ago(?! ago)/);
    fireEvent.click(within(rows[0]!).getByRole('button', { name: 'Open Fix checkout totals' }));
    expect(p.onOpen).toHaveBeenCalledWith('L1');
  });

  it('a parent that re-renders (a new history function each time) keeps the list, never blanks it', async () => {
    const m = many();
    const p = setup(m);
    const list = await listHere();
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(3));
    p.rerender({ history: (c: string) => m.history(c) });
    expect(within(screen.getByRole('list', { name: 'Sessions in app' })).getAllByRole('listitem')).toHaveLength(3);
    expect(m.history).toHaveBeenCalledTimes(1);
  });

  it('Continue: the task becomes the next message of that session; Send writes to it, then opens it', async () => {
    const p = setup(many());
    await listHere(); fireEvent.click(await screen.findByRole('button', { name: 'Continue Add Stripe webhooks' }));
    expect(screen.getByRole('note', { name: 'Continuing' })).toHaveTextContent('Add Stripe webhooks');
    fireEvent.change(screen.getByLabelText('Your next message'), { target: { value: 'Now add retries' } });
    fireEvent.click(screen.getByRole('button', { name: /^Send/ }));
    await waitFor(() => expect(p.send).toHaveBeenCalledWith({ sessionId: 'H1', message: 'Now add retries', model: 'claude-haiku-5-5', mode: 'ask' }, expect.anything()));
    expect(p.start).not.toHaveBeenCalled();
    expect(await screen.findByRole('status')).toHaveTextContent('Continuing Add Stripe webhooks…');
    p.rerender({ sessions: [...many().sessions, live('H1', 'Add Stripe webhooks', APP, 'running', 0)] });
    await waitFor(() => expect(p.onStarted).toHaveBeenCalledWith('H1', APP));
  });

  it('task first, short: the task box comes first; the folder is a chip under it; its sessions are one folded line', async () => {
    setup(many());
    const box = screen.getByLabelText('What should Claude do?');
    expect(document.activeElement).toBe(box);
    const more = await screen.findByRole('button', { name: /3 sessions already in app · 1 working/ });
    expect(screen.queryByRole('list', { name: 'Sessions in app' })).toBeNull();
    expect(screen.queryByLabelText('Folder')).toBeNull(); // the picker is closed until the chip is pressed
    fireEvent.click(more);
    expect(screen.getByRole('list', { name: 'Sessions in app' })).toBeInTheDocument();
    fireEvent.click(chip());
    expect(screen.queryByRole('list', { name: 'Sessions in app' })).toBeNull(); // one thing open at a time
    expect(screen.getByLabelText('Folder')).toBeInTheDocument();
  });

  it('✕ goes back to a new session, and so does picking another folder', async () => {
    setup(many());
    await listHere(); fireEvent.click(await screen.findByRole('button', { name: 'Continue Add Stripe webhooks' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start a new session instead' }));
    expect(screen.queryByRole('note', { name: 'Continuing' })).toBeNull();
    expect(screen.getByRole('button', { name: /^Start/ })).toBeInTheDocument();
    sessionsHere(); fireEvent.click(screen.getByRole('button', { name: 'Continue Add Stripe webhooks' }));
    fireEvent.click(within(recents()).getByRole('button', { name: /site/ }));
    expect(screen.queryByRole('note', { name: 'Continuing' })).toBeNull();
  });
});

describe('NewSession: browse folders', () => {
  it('Esc in the folder browser closes the browser only: the dialog, the name and the task stay', async () => {
    const p = setup();
    await waitFor(() => expect(folderValue()).toBe('/Users/u/work/app'));
    fireEvent.click(browseBtn());
    await screen.findByRole('group', { name: 'Folders in ~' });
    expect(screen.queryByRole('group', { name: 'Recent projects' })).toBeNull(); // the folder list gets the room (the dialog fit no more)
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Folders in ~' })).toBeNull());
    expect(p.onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Browse' }));
    expect(screen.getByRole('group', { name: 'Recent projects' })).toBeInTheDocument(); // hidden only while browsing
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(p.onClose).not.toHaveBeenCalled(); // the picker closes next
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(p.onClose).toHaveBeenCalledTimes(1);
  });
  it('Browse opens at home; a folder opens into it; Up goes back; Use this folder picks it', async () => {
    const p = setup();
    await waitFor(() => expect(folderValue()).toBe('/Users/u/work/app'));
    fireEvent.change(folderInput(), { target: { value: '' } });
    fireEvent.click(browseBtn());
    const list = await screen.findByRole('group', { name: 'Folders in ~' });
    expect(p.browse).toHaveBeenCalledWith(undefined);
    expect(screen.getByRole('button', { name: /Up/ })).toBeDisabled();
    fireEvent.click(within(list).getByRole('button', { name: /^work/ }));
    const inWork = await screen.findByRole('group', { name: 'Folders in ~/work' });
    const app = within(inWork).getByRole('button', { name: /^app/ });
    expect(app).toHaveTextContent('git');
    expect(app).toHaveTextContent('3 sessions');
    expect(within(screen.getByRole('navigation', { name: 'Path' })).getByText('work')).toHaveAttribute('aria-current', 'location');
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Path' })).getByRole('button', { name: '~' }));
    await screen.findByRole('group', { name: 'Folders in ~' });
    fireEvent.click(within(screen.getByRole('group', { name: 'Folders in ~' })).getByRole('button', { name: /^work/ }));
    await screen.findByRole('group', { name: 'Folders in ~/work' });
    fireEvent.click(screen.getByRole('button', { name: /Up/ }));
    await screen.findByRole('group', { name: 'Folders in ~' });
    fireEvent.click(within(screen.getByRole('group', { name: 'Folders in ~' })).getByRole('button', { name: /^work/ }));
    await screen.findByRole('group', { name: 'Folders in ~/work' });
    fireEvent.click(screen.getByRole('button', { name: 'Use this folder' }));
    expect(folderValue()).toBe('/Users/u/work');
    expect(screen.queryByRole('group', { name: /^Folders in/ })).toBeNull();
  });
  it('type to filter the folders; Enter opens the first match; Backspace in an empty filter goes up', async () => {
    setup();
    await waitFor(() => expect(folderValue()).toBe('/Users/u/work/app'));
    fireEvent.change(folderInput(), { target: { value: '/Users/u/work' } });
    fireEvent.click(browseBtn());
    await screen.findByRole('group', { name: 'Folders in ~/work' });
    const filt = screen.getByLabelText('Filter folders');
    expect(filt).toHaveFocus();
    fireEvent.change(filt, { target: { value: 'NOT' } });
    expect(within(screen.getByRole('group', { name: 'Folders in ~/work' })).getAllByRole('button').map(b => b.textContent)).toEqual([expect.stringMatching(/^notes/)]);
    fireEvent.change(filt, { target: { value: '' } });
    fireEvent.keyDown(filt, { key: 'Backspace' });
    await screen.findByRole('group', { name: 'Folders in ~' });
    fireEvent.change(screen.getByLabelText('Filter folders'), { target: { value: 'wo' } });
    fireEvent.keyDown(screen.getByLabelText('Filter folders'), { key: 'Enter' });
    await screen.findByRole('group', { name: 'Folders in ~/work' });
  });
  it('Esc inside the folder browser closes only the browser', async () => {
    const p = setup();
    fireEvent.click(browseBtn());
    await screen.findByLabelText('Filter folders');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByLabelText('Filter folders')).toBeNull();
    expect(p.onClose).not.toHaveBeenCalled();
  });

  it('opens where the typed folder is, and says why when the folder cannot be listed', async () => {
    const browse = vi.fn(async (p?: string) => { if (p === '/etc') throw new Error('folder outside your home'); return { path: '/Users/u', home: '/Users/u', parent: null, dirs: [] }; });
    setup({ browse });
    fireEvent.change(folderInput(), { target: { value: '/etc' } });
    fireEvent.click(browseBtn());
    expect(await screen.findByText('That folder is outside your home folder. Pick a project inside it.')).toBeInTheDocument();
    expect(browse).toHaveBeenCalledWith('/etc');
  });
});

describe('PendingStart', () => {
  it('says it is starting, then opens the session as soon as its card exists', async () => {
    const onReady = vi.fn();
    const attach = vi.fn(async () => null);
    const { rerender } = render(<PendingStart id="S1" cwd="/Users/u/work/app" sessions={[]} attach={attach} onReady={onReady} onDismiss={() => {}} />);
    expect(screen.getByRole('status')).toHaveTextContent('Starting Claude in app…');
    rerender(<PendingStart id="S1" cwd="/Users/u/work/app" sessions={[sess('S1')]} attach={attach} onReady={onReady} onDismiss={() => {}} />);
    expect(onReady).toHaveBeenCalledWith('S1');
  });

  it('Claude stops before it writes anything: shows why instead of "Starting…" forever', async () => {
    const attach = vi.fn(async () => stream([{ type: 'bridge_error', code: 1, stderr: 'Error: model not found' }]));
    const onDismiss = vi.fn();
    render(<PendingStart id="S1" cwd="/w/app" sessions={[]} attach={attach} onReady={() => {}} onDismiss={onDismiss} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('model not found');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Dismiss' })); });
    expect(onDismiss).toHaveBeenCalled();
  });

  it('no card after a while: says where to look and can be dismissed (never "Starting…" for ever)', async () => {
    vi.useFakeTimers();
    try {
      const onDismiss = vi.fn();
      render(<PendingStart id="S1" cwd="/w/app" sessions={[]} attach={vi.fn(async () => null)} onReady={() => {}} onDismiss={onDismiss} />);
      expect(screen.getByRole('status')).toHaveTextContent('Starting Claude in app…');
      expect(screen.getByRole('button', { name: 'Dismiss' })).toBeInTheDocument(); // you can always let go of it
      await act(async () => { vi.advanceTimersByTime(46_000); });
      expect(screen.getByRole('status')).toHaveTextContent(/not shown up yet.*Sessions/i);
      fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
      expect(onDismiss).toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it('a known failure gets the fix next to it', async () => {
    render(<PendingStart id="S1" cwd="/w/app" sessions={[]} attach={vi.fn(async () => stream([{ type: 'bridge_error', code: 1, stderr: 'Invalid API key · Please run /login' }]))} onReady={() => {}} onDismiss={() => {}} />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/run `claude` in a terminal and \/login/);
  });
  it('a prompt handed in (Tips → Ask Claude → New session) fills the task box instead of the saved draft', () => {
    localStorage.setItem('av.newSession', JSON.stringify({ draft: 'old draft' }));
    setup({ initialText: 'Write the plan to PROGRESS.md' });
    expect(document.querySelector('textarea.ns-msg')).toHaveValue('Write the plan to PROGRESS.md');
  });
});
