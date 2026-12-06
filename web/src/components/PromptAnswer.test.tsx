import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import type { LiveSession } from '@av/shared';
import { PromptAnswer, ARM_MS } from './PromptAnswer';

const NOW = 1_800_000_000_000;
const ID = 'e'.repeat(32);
const s = (ask: LiveSession['permissionAsk']) => ({ id: 'S1', name: 'n', permissionAsk: ask } as unknown as LiveSession);
const arm = () => act(() => { vi.advanceTimersByTime(ARM_MS + 1); });

describe('PromptAnswer (Allow / Deny a terminal prompt from the dashboard)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  it('shows nothing unless the hook holds this prompt for the dashboard, still in time, and the chat helper can pass it on', () => {
    const { container, rerender } = render(<PromptAnswer ready session={s({ tool: 'Bash' })} now={NOW} />);
    expect(container.textContent).toBe('');
    rerender(<PromptAnswer ready session={s({ tool: 'Bash', target: 'ls', id: ID, until: NOW - 1 })} now={NOW} />);
    expect(container.textContent).toBe('');
    rerender(<PromptAnswer ready={false} session={s({ tool: 'Bash', target: 'ls', id: ID, until: NOW + 60_000 })} now={NOW} />);
    expect(container.textContent).toBe('');
  });
  it('shows the whole action it answers, visibly', () => {
    render(<PromptAnswer ready session={s({ tool: 'Bash', target: 'rm -rf build && make', id: ID, until: NOW + 60_000 })} now={NOW} />);
    expect(screen.getByText('Bash: rm -rf build && make')).toBeTruthy();
  });
  it('a new prompt\'s buttons wake up only after a moment (a click meant for the one before cannot answer it)', () => {
    const answer = vi.fn().mockResolvedValue(undefined);
    render(<PromptAnswer ready session={s({ tool: 'Bash', target: 'ls', id: ID, until: NOW + 60_000 })} now={NOW} answer={answer} />);
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    expect(answer).not.toHaveBeenCalled();
    arm();
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    expect(answer).toHaveBeenCalledWith('S1', ID, true);
  });
  it('Allow sends one answer for this prompt and says so; the terminal stays an option', async () => {
    const answer = vi.fn().mockResolvedValue(undefined);
    render(<PromptAnswer ready session={s({ tool: 'Bash', target: 'rm x', id: ID, until: NOW + 60_000 })} now={NOW} answer={answer} />);
    arm();
    expect(screen.getByRole('group', { name: 'Answer the permission prompt' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    expect(answer).toHaveBeenCalledWith('S1', ID, true);
    await act(async () => {});
    expect(screen.getByText(/Allowed/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
  });
  it('Deny; a refusal (answered in the terminal already) is shown in words', async () => {
    const answer = vi.fn().mockRejectedValue(new Error('that prompt is no longer waiting - answer it in the terminal'));
    render(<PromptAnswer ready session={s({ tool: 'Bash', target: 'ls', id: ID, until: NOW + 60_000 })} now={NOW} answer={answer} />);
    arm();
    fireEvent.click(screen.getByRole('button', { name: 'Deny' }));
    expect(answer).toHaveBeenCalledWith('S1', ID, false);
    await act(async () => {});
    expect(screen.getByRole('alert')).toHaveTextContent(/no longer waiting/);
  });
  it('a click does not reach the row under it', () => {
    const outer = vi.fn();
    render(<div onClick={outer}><PromptAnswer ready session={s({ tool: 'Bash', target: 'ls', id: ID, until: NOW + 60_000 })} now={NOW} answer={vi.fn().mockResolvedValue(undefined)} /></div>);
    arm();
    fireEvent.click(screen.getByRole('button', { name: 'Deny' }));
    expect(outer).not.toHaveBeenCalled();
  });
});
