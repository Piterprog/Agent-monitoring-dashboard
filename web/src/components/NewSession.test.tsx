import { describe, it, expect, vi, afterEach } from 'vitest';
import { StrictMode } from 'react';
import { render, screen, fireEvent, waitFor, cleanup, act, within } from '@testing-library/react';
import type { LiveSession, SessionSummary } from '@av/shared';
import { NewSession, PendingStart, type NewSessionProps, type NewStart } from './NewSession';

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
/** effort, Run on and Remote are folded under More */
const openMore = () => { const b = screen.getByRole('button', { name: /^More/ }); if (b.getAttribute('aria-expanded') !== 'true') fireEvent.click(b); };
const sessionsHere = () => { const b = screen.getByRole('button', { name: /already in/ }); if (b.getAttribute('aria-expanded') !== 'true') fireEvent.click(b); };

function setup(p: Partial<NewSessionProps> = {}) {
  const props: NewSessionProps = {
    folders: vi.fn(async () => FOLDERS), recipes: vi.fn(async () => RECIPES), models: MODELS, defaultModel: 'claude-haiku-5-5',
    browse: vi.fn(async (p?: string) => (p === '/Users/u/work'
      ? { path: '/Users/u/work', home: '/Users/u', parent: '/Users/u', dirs: [{ name: 'app', path: '/Users/u/work/app', git: true, sessions: 3 }, { name: 'notes', path: '/Users/u/work/notes', git: false, sessions: 0 }] }
      : { path: '/Users/u', home: '/Users/u', parent: null, dirs: [{ name: 'work', path: '/Users/u/work', git: false, sessions: 0 }] })),
    // submit runs the start at once, as the banner does (the dialog closes)
    status: { available: true }, start: vi.fn(async () => ({ sessionId: 'S1' })), sessions: [], history: vi.fn(async () => []), send: vi.fn(async () => new ReadableStream<Uint8Array>()), onOpen: vi.fn(), submit: vi.fn((j: NewStart) => { void j.run().catch(() => {}); }), onClose: vi.fn(), ...p,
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
    openMore(); fireEvent.change(screen.getByLabelText('Effort'), { target: { value: 'high' } });
    expect(screen.getByRole('button', { name: /^More/ }).textContent).toBe('More · High effort'); // said on the folded button, once
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(p.start).toHaveBeenCalledWith({ cwd: '/Users/u/work/app', message: 'Plan the migration', model: 'claude-haiku-5-5', mode: 'ask', effort: 'high' }));
  });

  it('a name for the new session goes with it (optional; Claude Code shows it everywhere)', async () => {
    const p = setup();
    await waitFor(() => expect(folderValue()).not.toBe(''));
    // in sight, not under More
    fireEvent.change(screen.getByLabelText('Session name (optional)'), { target: { value: '  Fix login  ' } });
    const box = screen.getByLabelText('What should Claude do?');
    fireEvent.change(box, { target: { value: 'Go' } });
    fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(p.start).toHaveBeenCalledWith(expect.objectContaining({ message: 'Go', name: 'Fix login' })));
  });
  it('Start (or Ctrl+Enter) hands the start on and the dialog closes at once; the start sends folder, message, model and mode', async () => {
    const p = setup();
    await waitFor(() => expect(folderValue()).not.toBe(''));
    const box = screen.getByLabelText('What should Claude do?');
    fireEvent.change(box, { target: { value: 'Fix the flaky test' } });
    fireEvent.change(screen.getByLabelText('Permissions'), { target: { value: 'edits' } });
    fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true });
    expect(p.submit).toHaveBeenCalledTimes(1);
    expect(p.submit).toHaveBeenCalledWith(expect.objectContaining({ cwd: '/Users/u/work/app', text: 'Fix the flaky test' }));
    await waitFor(() => expect(p.start).toHaveBeenCalledWith({ cwd: '/Users/u/work/app', message: 'Fix the flaky test', model: 'claude-haiku-5-5', mode: 'edits' }));
  });

  it('a folder of yours Claude Code never trusted: said before you press Start, with the command to trust it, or start here only', async () => {
    const p = setup({ folders: vi.fn(async () => [{ ...FOLDERS[0]!, trust: 'none' as const }, { ...FOLDERS[1]!, trust: 'claude' as const }]) });
    await waitFor(() => expect(chip()).toHaveTextContent('not trusted'));
    expect(document.querySelector('.ns-trust')).toHaveTextContent('cd /Users/u/work/app && claude');
    fireEvent.change(screen.getByLabelText('What should Claude do?'), { target: { value: 'Do it' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start here only' }));
    await waitFor(() => expect(p.start).toHaveBeenCalledWith(expect.objectContaining({ trust: true, message: 'Do it' })));
    cleanup();
    // a trusted one: nothing to say
    setup({ folders: vi.fn(async () => [{ ...FOLDERS[0]!, trust: 'claude' as const }]) });
    await waitFor(() => expect(folderValue()).not.toBe(''));
    expect(document.querySelector('.ns-trust')).toBeNull();
    expect(chip()).not.toHaveTextContent('not trusted');
  });
  it('back from the terminal (the window gets focus again): trust is read again, and the note goes once Claude Code trusts it', async () => {
    let trust: 'none' | 'claude' = 'none';
    const folders = vi.fn(async () => [{ ...FOLDERS[0]!, trust }]);
    setup({ folders });
    await waitFor(() => expect(chip()).toHaveTextContent('not trusted'));
    trust = 'claude';
    act(() => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expect(chip()).not.toHaveTextContent('not trusted'));
    expect(document.querySelector('.ns-trust')).toBeNull();
  });
  it('a folder you trusted here before: it starts the way that honours it (no question)', async () => {
    const p = setup({ folders: vi.fn(async () => [{ ...FOLDERS[0]!, trust: 'here' as const }]) });
    await waitFor(() => expect(folderValue()).not.toBe(''));
    expect(document.querySelector('.ns-trust')).toBeNull();
    const box = screen.getByLabelText('What should Claude do?');
    fireEvent.change(box, { target: { value: 'Do it' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(p.start).toHaveBeenCalledWith(expect.objectContaining({ trust: true })));
  });
  it('opened again after "folder not trusted": says what trusting means, and starts only after "Trust this folder and start"', async () => {
    const p = setup({ initialCwd: '/Users/u/new', initialText: 'Do it', retry: { untrusted: 'here' } });
    const warn = await screen.findByRole('alert');
    expect(warn).toHaveTextContent('Claude Code has not been trusted in this folder yet');
    expect(warn).toHaveTextContent('hooks and MCP servers');
    expect((screen.getByLabelText('What should Claude do?') as HTMLTextAreaElement).value).toBe('Do it');
    fireEvent.click(screen.getByRole('button', { name: 'Trust this folder and start' }));
    await waitFor(() => expect(p.start).toHaveBeenCalledWith(expect.objectContaining({ trust: true, message: 'Do it', cwd: '/Users/u/new' })));
  });
  it('opened again after "not trusted by Claude Code": how to trust it once, or start here only', async () => {
    const p = setup({ initialCwd: '/Users/u/new', initialText: 'Do it', retry: { untrusted: 'cc' } });
    const warn = await screen.findByRole('alert');
    expect(warn).toHaveTextContent(`cd /Users/u/new && claude`);
    expect(within(warn).getByRole('button', { name: /Copy/ })).toBeTruthy();
    fireEvent.click(within(warn).getByRole('button', { name: 'Start here only' }));
    await waitFor(() => expect(p.start).toHaveBeenCalledWith(expect.objectContaining({ trust: true, message: 'Do it' })));
  });
  it('the trust question belongs to one folder: picking another one takes it away', async () => {
    setup({ initialCwd: '/Users/u/new', initialText: 'Do it', retry: { untrusted: 'here' } });
    await screen.findByRole('button', { name: 'Trust this folder and start' });
    fireEvent.change(folderInput(), { target: { value: '/Users/u/other' } });
    expect(screen.queryByRole('button', { name: 'Trust this folder and start' })).toBeNull();
  });
  it('opened again after a failed start: the name and a Continue come back too', async () => {
    setup({ initialText: 'Go on', initialName: 'Fix login', initialCont: { id: 'H1', name: 'Add Stripe webhooks' }, retry: { err: 'boom' } });
    expect(screen.getByRole('note', { name: 'Continuing' })).toHaveTextContent('Add Stripe webhooks');
    cleanup();
    setup({ initialText: 'Go', initialName: 'Fix login', retry: { err: 'boom' } });
    expect(screen.getByLabelText('Session name (optional)')).toHaveValue('Fix login');
    expect(screen.getByRole('alert')).toHaveTextContent('boom');
  });
  it('the reason stays when React runs effects twice (StrictMode in dev)', () => {
    const props = { folders: vi.fn(async () => FOLDERS), recipes: vi.fn(async () => []), models: MODELS, status: { available: true }, start: vi.fn(), sessions: [], history: vi.fn(async () => []), send: vi.fn(), onOpen: vi.fn(), submit: vi.fn(), onClose: vi.fn() } as unknown as NewSessionProps;
    render(<StrictMode><NewSession {...props} initialCwd="/Users/u/new" initialText="x" retry={{ untrusted: 'here' }} /></StrictMode>);
    expect(screen.getByRole('button', { name: 'Trust this folder and start' })).toBeInTheDocument();
  });
  it('opened again after an error: the reason and the message are there', async () => {
    setup({ initialText: 'Do it', retry: { err: 'That folder is outside your home folder. Pick a project inside it.' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('That folder is outside your home folder. Pick a project inside it.');
    expect((screen.getByLabelText('What should Claude do?') as HTMLTextAreaElement).value).toBe('Do it');
  });

  it('a cloud start keeps the dialog until Claude Code made it: Esc and a click outside do nothing meanwhile', async () => {
    let done!: (c: never) => void;
    const p = setup({ status: { available: true, background: true }, startCloud: vi.fn(() => new Promise<never>(r => { done = r; })), onCloud: vi.fn() });
    await waitFor(() => expect(folderValue()).not.toBe(''));
    openMore(); fireEvent.change(screen.getByLabelText('Run on'), { target: { value: 'cloud' } });
    const box = screen.getByLabelText('What should Claude do?');
    fireEvent.change(box, { target: { value: 'Go' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await screen.findByRole('button', { name: /Starting in the cloud/ });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(p.onClose).not.toHaveBeenCalled();
    await act(async () => { done({ id: 'session_x' } as never); });
    expect(p.onCloud).toHaveBeenCalled();
  });

  it('a folder handed in (+ on a project, the open chat) is not remembered unless you start there', async () => {
    localStorage.setItem('av.newSession', JSON.stringify({ cwd: '/Users/u/site' }));
    setup({ initialCwd: '/Users/u/work/app' });
    fireEvent.change(screen.getByLabelText('What should Claude do?'), { target: { value: 'half' } });
    expect(JSON.parse(localStorage.getItem('av.newSession')!).cwd).toBe('/Users/u/site');
  });

  it('/clear: the session\'s own model, permissions and effort come along', () => {
    setup({ initialModel: 'claude-opus-5-5', initialMode: 'plan', initialEffort: 'high' });
    expect((screen.getByLabelText('Model') as HTMLSelectElement).value).toBe('claude-opus-5-5');
    expect((screen.getByLabelText('Permissions') as HTMLSelectElement).value).toBe('plan');
    expect(screen.getByRole('button', { name: /^More/ })).toHaveTextContent('High effort');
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
    openMore(); const rc = screen.getByRole('checkbox', { name: /Remote Control/ });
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
    openMore(); fireEvent.change(screen.getByLabelText('Run on'), { target: { value: 'cloud' } });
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
  it('says what the chosen permissions mean; a setup that keeps it out of Claude Code\'s lists is one short line', () => {
    const p = setup({ status: { available: true, approvals: true, background: true } });
    const help = () => document.querySelector('.ns-modehelp')!.textContent;
    const setupNote = () => document.querySelector('.ns-setup')?.textContent ?? null;
    expect(help()).toBe('Ask me: Claude asks before every file edit and command. You answer its questions in its Chat here.');
    expect(setupNote()).toBeNull();
    fireEvent.change(screen.getByLabelText('Permissions'), { target: { value: 'plan' } });
    expect(help()).toMatch(/^Plan only: Claude only reads and writes a plan; it changes nothing until you approve the plan\./);
    p.rerender({ status: { available: true } });
    expect(setupNote()).toMatch(/dashboard only.*turn on Settings → Connections → “Answer terminal prompts and questions here”/);
    p.rerender({ status: { available: true, approvals: true } });
    expect(setupNote()).toMatch(/dashboard only.*hook is older.*install command/);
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
    expect(p.submit).toHaveBeenCalledWith(expect.objectContaining({ cwd: APP, cont: 'Add Stripe webhooks' }));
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
  it('an answer without a path (an old helper) says so instead of taking the page down', async () => {
    setup({ browse: vi.fn(async () => ({ dirs: [] }) as never) });
    await waitFor(() => expect(folderValue()).not.toBe(''));
    fireEvent.click(browseBtn());
    expect(await screen.findByRole('alert')).toHaveTextContent(/cannot read/);
    expect(screen.getByRole('dialog', { name: 'New session' })).toBeInTheDocument();
  });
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

const job = (r: Awaited<ReturnType<NewStart['run']>> | Error = { id: 'S1' }, o: Partial<NewStart> = {}): NewStart => ({ cwd: '/Users/u/work/app', text: 'Do it', run: vi.fn(async () => { if (r instanceof Error) throw r; return r; }), ...o });
describe('PendingStart', () => {
  it('runs the start, says it is starting, then opens the session as soon as its card exists', async () => {
    const onReady = vi.fn();
    const attach = vi.fn(async () => null);
    const j = job();
    const { rerender } = render(<PendingStart job={j} sessions={[]} attach={attach} onReady={onReady} onDismiss={() => {}} />);
    expect(screen.getByRole('status')).toHaveTextContent('Starting Claude in app…');
    await waitFor(() => expect(j.run).toHaveBeenCalledTimes(1));
    rerender(<PendingStart job={j} sessions={[sess('S1')]} attach={attach} onReady={onReady} onDismiss={() => {}} />);
    await waitFor(() => expect(onReady).toHaveBeenCalledWith('S1'));
  });
  it('is a nudge of the bottom stack (that stack lets clicks through only to nudges: a plain banner\'s buttons could not be pressed)', async () => {
    const { rerender } = render(<PendingStart job={job()} sessions={[]} attach={vi.fn(async () => null)} onReady={() => {}} onDismiss={() => {}} />);
    expect(document.querySelector('.ns-pend')).toHaveClass('banner', 'nudge');
    rerender(<PendingStart job={job(new Error('nope'))} sessions={[]} attach={vi.fn(async () => null)} onReady={() => {}} onDismiss={() => {}} />);
    cleanup();
    render(<PendingStart job={job(new Error('nope'))} sessions={[]} attach={vi.fn(async () => null)} onReady={() => {}} onDismiss={() => {}} />);
    expect(await screen.findByRole('alert')).toHaveClass('banner', 'nudge');
  });
  it('runs the start once, also when React mounts it twice (StrictMode in dev)', async () => {
    const j = job();
    render(<StrictMode><PendingStart job={j} sessions={[]} attach={vi.fn(async () => null)} onReady={() => {}} onDismiss={() => {}} /></StrictMode>);
    await waitFor(() => expect(j.run).toHaveBeenCalled());
    await new Promise(r => setTimeout(r, 20));
    expect(j.run).toHaveBeenCalledTimes(1);
  });
  it('a continued session is listed already: opened only once its run says something, so Claude\'s error is shown, not lost', async () => {
    const onReady = vi.fn();
    const j = job({ id: 'S1', stream: stream([{ type: 'bridge_error', code: 1, stderr: 'Invalid API key · Please run /login' }]) }, { cont: 'Old chat', contId: 'S1' });
    render(<PendingStart job={j} sessions={[sess('S1')]} attach={vi.fn(async () => null)} onReady={onReady} onDismiss={() => {}} />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not continue Old chat/);
    expect(onReady).not.toHaveBeenCalled();
    cleanup();
    const ok = job({ id: 'S1', stream: stream([{ type: 'system' }]) }, { cont: 'Old chat', contId: 'S1' });
    render(<PendingStart job={ok} sessions={[sess('S1')]} attach={vi.fn(async () => null)} onReady={onReady} onDismiss={() => {}} />);
    await waitFor(() => expect(onReady).toHaveBeenCalledWith('S1'));
  });
  it('Claude Code had not listed it yet: the card is found by the start of its id', async () => {
    const onReady = vi.fn();
    const j = job({ short: 'abcdef12' });
    const { rerender } = render(<PendingStart job={j} sessions={[]} attach={vi.fn(async () => null)} onReady={onReady} onDismiss={() => {}} />);
    await waitFor(() => expect(j.run).toHaveBeenCalled());
    rerender(<PendingStart job={j} sessions={[sess('abcdef12-3456-4789-8abc-def012345678')]} attach={vi.fn(async () => null)} onReady={onReady} onDismiss={() => {}} />);
    await waitFor(() => expect(onReady).toHaveBeenCalledWith('abcdef12-3456-4789-8abc-def012345678'));
  });
  it('the start is refused: says why, and Edit and retry opens New session again with it', async () => {
    const onEdit = vi.fn();
    render(<PendingStart job={job(new Error('folder outside your home'))} sessions={[]} attach={vi.fn(async () => null)} onReady={() => {}} onDismiss={() => {}} onEdit={onEdit} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('That folder is outside your home folder');
    fireEvent.click(screen.getByRole('button', { name: 'Edit and retry' }));
    expect(onEdit).toHaveBeenCalledWith({ err: 'That folder is outside your home folder. Pick a project inside it.' });
  });
  it('a folder not trusted: Review… brings the trust question back', async () => {
    const onEdit = vi.fn();
    render(<PendingStart job={job(new Error('folder not trusted by Claude Code'))} sessions={[]} attach={vi.fn(async () => null)} onReady={() => {}} onDismiss={() => {}} onEdit={onEdit} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Review…' }));
    expect(onEdit).toHaveBeenCalledWith({ untrusted: 'cc' });
  });
  it('asked for a background session but it runs from the dashboard only: says why', async () => {
    render(<PendingStart job={job({ id: 'S1', dashboardOnly: 'answers-off' })} sessions={[]} attach={vi.fn(async () => null)} onReady={() => {}} onDismiss={() => {}} />);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/dashboard only.*Answer terminal prompts/));
  });

  it('Claude stops before it writes anything: shows why instead of "Starting…" forever', async () => {
    const attach = vi.fn(async () => stream([{ type: 'bridge_error', code: 1, stderr: 'Error: model not found' }]));
    const onDismiss = vi.fn();
    render(<PendingStart job={job()} sessions={[]} attach={attach} onReady={() => {}} onDismiss={onDismiss} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('model not found');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Dismiss' })); });
    expect(onDismiss).toHaveBeenCalled();
  });

  it('no card after a while: says where to look and can be dismissed (never "Starting…" for ever)', async () => {
    vi.useFakeTimers();
    try {
      const onDismiss = vi.fn();
      render(<PendingStart job={job()} sessions={[]} attach={vi.fn(async () => null)} onReady={() => {}} onDismiss={onDismiss} />);
      expect(screen.getByRole('status')).toHaveTextContent('Starting Claude in app…');
      expect(screen.getByRole('button', { name: 'Dismiss' })).toBeInTheDocument(); // you can always let go of it
      await act(async () => { vi.advanceTimersByTime(46_000); });
      expect(screen.getByRole('status')).toHaveTextContent(/not shown up yet.*Sessions/i);
      fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
      expect(onDismiss).toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it('a known failure gets the fix next to it', async () => {
    render(<PendingStart job={job()} sessions={[]} attach={vi.fn(async () => stream([{ type: 'bridge_error', code: 1, stderr: 'Invalid API key · Please run /login' }]))} onReady={() => {}} onDismiss={() => {}} />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/run `claude` in a terminal and \/login/);
  });
  it('a prompt handed in (Tips → Ask Claude → New session) fills the task box instead of the saved draft', () => {
    localStorage.setItem('av.newSession', JSON.stringify({ draft: 'old draft' }));
    setup({ initialText: 'Write the plan to PROGRESS.md' });
    expect(document.querySelector('textarea.ns-msg')).toHaveValue('Write the plan to PROGRESS.md');
  });
});
