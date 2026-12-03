import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import type { LiveSession } from '@av/shared';
import { NewSession, PendingStart, type NewSessionProps } from './NewSession';

afterEach(cleanup);

const FOLDERS = [{ cwd: '/Users/u/work/app', name: 'app', lastUsed: 2, sessions: 3 }, { cwd: '/Users/u/site', name: 'site', lastUsed: 1, sessions: 1 }];
const MODELS = [{ id: 'claude-opus-5-5', label: 'Opus 5.5' }, { id: 'claude-haiku-5-5', label: 'Haiku 5.5' }];
const RECIPES = [{ title: 'Plan first', text: 'Make a plan before you change anything.' }];

function setup(p: Partial<NewSessionProps> = {}) {
  const props: NewSessionProps = {
    folders: vi.fn(async () => FOLDERS), recipes: vi.fn(async () => RECIPES), models: MODELS, defaultModel: 'claude-haiku-5-5',
    status: { available: true }, start: vi.fn(async () => ({ sessionId: 'S1' })), onStarted: vi.fn(), onClose: vi.fn(), ...p,
  };
  render(<NewSession {...props} />);
  return props;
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

  it('the folder starts at the most recently used one; the recent folders are offered, a typed path works', async () => {
    setup();
    const f = screen.getByLabelText('Folder') as HTMLInputElement;
    await waitFor(() => expect(f.value).toBe('/Users/u/work/app'));
    const opts = [...document.querySelectorAll(`#${f.getAttribute('list')} option`)].map(o => (o as HTMLOptionElement).value);
    expect(opts).toEqual(['/Users/u/work/app', '/Users/u/site']);
    fireEvent.change(f, { target: { value: '/Users/u/new' } });
    expect(f.value).toBe('/Users/u/new');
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
    fireEvent.change(screen.getByLabelText('Folder'), { target: { value: '' } });
    expect(go).toBeDisabled();
  });

  it('Start (or Ctrl+Enter) sends folder, message, model and mode, then hands the new id on', async () => {
    const p = setup();
    await waitFor(() => expect((screen.getByLabelText('Folder') as HTMLInputElement).value).not.toBe(''));
    const box = screen.getByLabelText('What should Claude do?');
    fireEvent.change(box, { target: { value: 'Fix the flaky test' } });
    fireEvent.change(screen.getByLabelText('Permissions'), { target: { value: 'edits' } });
    fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(p.start).toHaveBeenCalledWith({ cwd: '/Users/u/work/app', message: 'Fix the flaky test', model: 'claude-haiku-5-5', mode: 'edits' }));
    await waitFor(() => expect(p.onStarted).toHaveBeenCalledWith('S1', '/Users/u/work/app'));
  });

  it('an error is shown and the message stays', async () => {
    setup({ start: vi.fn(async () => { throw new Error('folder outside your home'); }) });
    await waitFor(() => expect((screen.getByLabelText('Folder') as HTMLInputElement).value).not.toBe(''));
    fireEvent.change(screen.getByLabelText('What should Claude do?'), { target: { value: 'Do it' } });
    fireEvent.click(screen.getByRole('button', { name: /Start/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That folder is outside your home folder. Pick a project inside it.');
    expect((screen.getByLabelText('What should Claude do?') as HTMLTextAreaElement).value).toBe('Do it');
  });

  it('the chat helper is off: says how to start it, and Start stays off', async () => {
    setup({ status: { available: false, reason: 'not-running' } });
    expect(screen.getByText('sh helper/bridge.sh')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('What should Claude do?'), { target: { value: 'Do it' } });
    await waitFor(() => expect((screen.getByLabelText('Folder') as HTMLInputElement).value).not.toBe(''));
    expect(screen.getByRole('button', { name: /Start/ })).toBeDisabled();
  });
});

const sess = (id: string) => ({ id, name: 'x', cwd: '/w', status: 'running', agents: [] }) as unknown as LiveSession;
const stream = (lines: object[]) => new ReadableStream<Uint8Array>({ start(c) { for (const l of lines) c.enqueue(new TextEncoder().encode(JSON.stringify(l) + '\n')); c.close(); } });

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
});
