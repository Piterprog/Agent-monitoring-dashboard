import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { LiveSession } from '@av/shared';
import { PromptAnswer } from './PromptAnswer';

const NOW = 1_800_000_000_000;
const ID = 'e'.repeat(32);
const s = (ask: LiveSession['permissionAsk']) => ({ id: 'S1', name: 'n', permissionAsk: ask } as unknown as LiveSession);

describe('PromptAnswer (Allow / Deny a terminal prompt from the dashboard)', () => {
  it('shows nothing unless the hook holds this prompt for the dashboard, and still in time', () => {
    const { container, rerender } = render(<PromptAnswer session={s({ tool: 'Bash' })} now={NOW} />);
    expect(container.textContent).toBe('');
    rerender(<PromptAnswer session={s({ tool: 'Bash', id: ID, until: NOW - 1 })} now={NOW} />);
    expect(container.textContent).toBe('');
  });
  it('Allow sends one answer for this prompt and says so; the terminal stays an option', async () => {
    const answer = vi.fn().mockResolvedValue(undefined);
    render(<PromptAnswer session={s({ tool: 'Bash', target: 'rm x', id: ID, until: NOW + 60_000 })} now={NOW} answer={answer} />);
    expect(screen.getByRole('group', { name: 'Answer the permission prompt' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    expect(answer).toHaveBeenCalledWith('S1', ID, true);
    expect(await screen.findByText(/Allowed/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
  });
  it('Deny; a refusal (answered in the terminal already) is shown in words', async () => {
    const answer = vi.fn().mockRejectedValue(new Error('that prompt is no longer waiting - answer it in the terminal'));
    render(<PromptAnswer session={s({ tool: 'Bash', id: ID, until: NOW + 60_000 })} now={NOW} answer={answer} />);
    fireEvent.click(screen.getByRole('button', { name: 'Deny' }));
    expect(answer).toHaveBeenCalledWith('S1', ID, false);
    expect(await screen.findByRole('alert')).toHaveTextContent(/no longer waiting/);
  });
  it('a click does not reach the card under it (the card opens the panel)', () => {
    const outer = vi.fn();
    render(<div onClick={outer}><PromptAnswer session={s({ tool: 'Bash', id: ID, until: NOW + 60_000 })} now={NOW} answer={vi.fn().mockResolvedValue(undefined)} /></div>);
    fireEvent.click(screen.getByRole('button', { name: 'Deny' }));
    expect(outer).not.toHaveBeenCalled();
  });
});
