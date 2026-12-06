import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import type { LiveSession } from '@av/shared';
import { StopSession } from './StopSession';

const s = (o: Partial<LiveSession> = {}) => ({ id: 'S1', name: 'fix login', status: 'running', pid: 4242, kind: 'interactive', ...o } as unknown as LiveSession);

describe('StopSession (Ctrl+C for a session open in a terminal, from its panel)', () => {
  it('offered only for an open terminal / background process', () => {
    const { container, rerender } = render(<StopSession session={s({ status: 'ended' })} />);
    expect(container.textContent).toBe('');
    rerender(<StopSession session={s({ pid: undefined })} />);
    expect(container.textContent).toBe('');
    rerender(<StopSession session={s({ kind: 'sdk' })} />);
    expect(container.textContent).toBe('');
    rerender(<StopSession session={s()} />);
    expect(screen.getByRole('button', { name: 'Stop session' })).toBeTruthy();
    rerender(<StopSession session={s({ kind: 'bg' })} />);
    expect(screen.getByRole('button', { name: 'Stop session' })).toBeTruthy();
  });
  it('the original open in a terminal, its background copy at work: Stop names and stops the copy', async () => {
    const stop = vi.fn().mockResolvedValue(undefined);
    render(<StopSession session={s({ kind: 'interactive', stopId: 'COPY1', stopKind: 'bg' })} stop={stop} />);
    fireEvent.click(screen.getByRole('button', { name: 'Stop session' }));
    expect(screen.getByRole('alertdialog').textContent).toMatch(/background process/);
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: /^Stop/ }).at(-1)!); });
    expect(stop).toHaveBeenCalledWith('COPY1');
  });
  it('stops the background copy the card says (stopId) when the original is closed', async () => {
    const stop = vi.fn().mockResolvedValue(undefined);
    render(<StopSession session={s({ kind: 'bg', stopId: 'COPY1' })} stop={stop} />);
    fireEvent.click(screen.getByRole('button', { name: 'Stop session' }));
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: /^Stop/ }).at(-1)!); });
    expect(stop).toHaveBeenCalledWith('COPY1');
  });
  it('asks first, saying what happens; Cancel sends nothing', () => {
    const stop = vi.fn().mockResolvedValue(undefined);
    render(<StopSession session={s()} stop={stop} />);
    fireEvent.click(screen.getByRole('button', { name: 'Stop session' }));
    const d = screen.getByRole('alertdialog', { name: /Stop fix login/ });
    expect(d).toHaveTextContent(/Ctrl\+C/);
    expect(d).toHaveTextContent(/conversation is kept/);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(stop).not.toHaveBeenCalled();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
  it('Stop sends it once and says so; a refusal is shown in words', async () => {
    const stop = vi.fn().mockResolvedValue(undefined);
    const { unmount } = render(<StopSession session={s()} stop={stop} />);
    fireEvent.click(screen.getByRole('button', { name: 'Stop session' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stop it' }));
    expect(stop).toHaveBeenCalledWith('S1');
    await act(async () => {});
    expect(screen.getByRole('status')).toHaveTextContent(/Stopping/);
    unmount();
    const bad = vi.fn().mockRejectedValue(new Error('that session has already ended'));
    render(<StopSession session={s()} stop={bad} />);
    fireEvent.click(screen.getByRole('button', { name: 'Stop session' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stop it' }));
    await act(async () => {});
    expect(screen.getByRole('alert')).toHaveTextContent(/already ended/);
  });
});
