import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { ForkSession, type ForkSessionProps } from './ForkSession';

afterEach(cleanup);

const MODELS = [{ id: 'claude-opus-5-5', label: 'Opus 5.5' }, { id: 'claude-haiku-5-5', label: 'Haiku 5.5' }];
const S = { id: '11111111-2222-3333-4444-555555555555', name: 'Fix login', cwd: '/Users/u/app', model: 'claude-haiku-5-5', permissionMode: 'acceptEdits' };

function setup(p: Partial<ForkSessionProps> = {}) {
  const props: ForkSessionProps = { session: S, models: MODELS, status: { available: true, approvals: true, background: true }, fork: vi.fn(async () => ({ sessionId: 'NEW' })), onStarted: vi.fn(), onClose: vi.fn(), ...p };
  render(<ForkSession {...props} />);
  return props;
}
const msg = () => screen.getByLabelText('What should the fork do?') as HTMLTextAreaElement;
const go = () => screen.getByRole('button', { name: /^Fork/ });

describe('ForkSession', () => {
  it('is a labelled modal dialog that says what a fork is; Esc and Cancel close it', () => {
    const p = setup();
    expect(screen.getByRole('dialog', { name: 'Fork session' })).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByRole('dialog').textContent).toMatch(/whole conversation so far/);
    expect(screen.getByRole('dialog').textContent).toMatch(/Fix login stays as it is/);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(p.onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(p.onClose).toHaveBeenCalledTimes(2);
  });
  it('starts with the session\'s own name + "(fork)", model and mode; needs a first message; Enter forks and opens the new session', async () => {
    const p = setup();
    expect((screen.getByLabelText('Name of the fork') as HTMLInputElement).value).toBe('Fix login (fork)');
    expect((screen.getByLabelText('Model') as HTMLSelectElement).value).toBe('claude-haiku-5-5');
    expect((screen.getByLabelText('Permissions') as HTMLSelectElement).value).toBe('edits');
    expect(go()).toBeDisabled();
    fireEvent.change(msg(), { target: { value: 'Try it with a cookie instead' } });
    expect(go()).toBeEnabled();
    fireEvent.keyDown(msg(), { key: 'Enter' });
    await waitFor(() => expect(p.onStarted).toHaveBeenCalledWith('NEW', S.cwd));
    expect(p.fork).toHaveBeenCalledWith(S.id, { message: 'Try it with a cookie instead', model: 'claude-haiku-5-5', mode: 'edits', name: 'Fix login (fork)' });
  });
  it('effort and an emptied name go as you set them (no name: Claude names it)', async () => {
    const p = setup();
    fireEvent.change(screen.getByLabelText('Name of the fork'), { target: { value: '  ' } });
    fireEvent.change(screen.getByLabelText('Effort'), { target: { value: 'high' } });
    fireEvent.change(msg(), { target: { value: 'go' } });
    fireEvent.click(go());
    await waitFor(() => expect(p.fork).toHaveBeenCalled());
    expect(p.fork).toHaveBeenCalledWith(S.id, { message: 'go', model: 'claude-haiku-5-5', mode: 'edits', effort: 'high' });
  });
  it('when the dashboard cannot run it as a background session: says why and gives the terminal command (from the newest part of the conversation)', async () => {
    setup({ fork: vi.fn(async () => ({ error: 'turn on answering', terminal: { resume: '44444444-2222-3333-4444-555555555555', cwd: '/Users/u/app' } })) });
    fireEvent.change(msg(), { target: { value: 'go' } });
    fireEvent.click(go());
    const a = await screen.findByRole('alert');
    expect(a.textContent).toMatch(/turn on answering/);
    expect(a.textContent).toContain("cd '/Users/u/app' && claude --resume 44444444-2222-3333-4444-555555555555 --fork-session");
    expect(screen.getByRole('button', { name: 'Copy fork command' })).toBeInTheDocument();
  });
  it('an error is shown and you can try again; with the chat helper off it says to start it', async () => {
    const fork = vi.fn(async () => { throw new Error('Claude Code continued the session and did not fork it'); });
    setup({ fork });
    fireEvent.change(msg(), { target: { value: 'go' } });
    fireEvent.click(go());
    expect((await screen.findByRole('alert')).textContent).toMatch(/did not fork/);
    expect(go()).toBeEnabled();
    cleanup();
    setup({ status: { available: false, reason: 'not-running' } });
    fireEvent.change(msg(), { target: { value: 'go' } });
    expect(go()).toBeDisabled();
    expect(screen.getByRole('note').textContent).toMatch(/Start the chat helper/);
  });
});
