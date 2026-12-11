import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import type { LiveSession } from '@av/shared';
import { helperCanAnswer, PromptAnswer, ARM_MS } from './PromptAnswer';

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
  it('an older chat helper still answers Allow / Deny (no reason to hide the buttons); a question needs a current one', () => {
    expect(helperCanAnswer({ available: true, approvals: true, outdated: true }, false)).toBe(true);
    expect(helperCanAnswer({ available: true, approvals: true, outdated: true }, true)).toBe(false);
    expect(helperCanAnswer({ available: true, approvals: true }, true)).toBe(true);
    expect(helperCanAnswer({ available: true }, false)).toBe(false);
    expect(helperCanAnswer({ available: false, approvals: true }, false)).toBe(false);
    expect(helperCanAnswer(null, false)).toBe(false);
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
  it('a prompt from a chat copy of this card is answered by the copy id', () => {
    const answer = vi.fn().mockResolvedValue(undefined);
    render(<PromptAnswer ready session={s({ sessionId: 'COPY1', tool: 'Bash', target: 'ls', id: ID, until: NOW + 60_000 })} now={NOW} answer={answer} />);
    arm();
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    expect(answer).toHaveBeenCalledWith('COPY1', ID, true);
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
  it('a question (AskUserQuestion): pick per question, Answer sends the picks in order; Skip sends none', async () => {
    const answer = vi.fn().mockResolvedValue(undefined);
    const questions = [{ question: 'Which color?', header: 'Color', multiSelect: false, options: [{ label: 'Blue', description: '' }, { label: 'Red', description: '' }] },
      { question: 'Sizes?', header: '', multiSelect: true, options: [{ label: 'S', description: '' }, { label: 'L', description: '' }] }];
    const { unmount } = render(<PromptAnswer ready session={s({ tool: 'AskUserQuestion', target: 'Which color?', id: ID, until: NOW + 60_000, questions })} now={NOW} answer={answer} />);
    arm();
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
    const send = screen.getByRole('button', { name: 'Answer' });
    expect(send).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/Blue/));
    fireEvent.click(screen.getByLabelText(/^S$/));
    fireEvent.click(screen.getByLabelText(/^L$/));
    fireEvent.click(send);
    expect(answer).toHaveBeenCalledWith('S1', ID, true, ['Blue', 'S, L']);
    await act(async () => {});
    expect(screen.getByText(/Answered/)).toBeTruthy();
    unmount();
    const skip = vi.fn().mockResolvedValue(undefined);
    render(<PromptAnswer ready session={s({ tool: 'AskUserQuestion', target: 'Which color?', id: ID, until: NOW + 60_000, questions })} now={NOW} answer={skip} />);
    arm();
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(skip).toHaveBeenCalledWith('S1', ID, false);
  });
  it('a question in the compact list (attention panel) points to the session instead of a form', () => {
    const questions = [{ question: 'Which color?', header: '', multiSelect: false, options: [{ label: 'Blue', description: '' }] }];
    render(<PromptAnswer ready compact session={s({ tool: 'AskUserQuestion', target: 'Which color?', id: ID, until: NOW + 60_000, questions })} now={NOW} />);
    expect(screen.queryByRole('button', { name: 'Answer' })).toBeNull();
    expect(screen.getByText(/open it to answer/i)).toBeTruthy();
  });
  it('a click does not reach the row under it', () => {
    const outer = vi.fn();
    render(<div onClick={outer}><PromptAnswer ready session={s({ tool: 'Bash', target: 'ls', id: ID, until: NOW + 60_000 })} now={NOW} answer={vi.fn().mockResolvedValue(undefined)} /></div>);
    arm();
    fireEvent.click(screen.getByRole('button', { name: 'Deny' }));
    expect(outer).not.toHaveBeenCalled();
  });
});
