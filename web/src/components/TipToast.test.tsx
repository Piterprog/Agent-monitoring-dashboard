import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import type { Tip } from '@av/shared';
import { TipToast } from './TipToast';

const tip = (o: Partial<Tip> = {}): Tip => ({ key: 'ctx-high:S:0', rule: 'ctx-high', level: 'urgent', topic: 'context', sessionId: 'S', subject: 'S', title: 'Compact at this breakpoint', why: 'Context 92% full', action: { kind: 'command', text: '/compact' }, docUrl: 'https://code.claude.com/docs/en/context-window', firedAt: 1, popup: true, ...o });
const won = () => vi.fn().mockResolvedValue(true);
const T = 'Compact at this breakpoint';

describe('TipToast', () => {
  it('claims the pop-up once, shows it when this tab won, and Esc closes it', async () => {
    const claim = won();
    const { rerender } = render(<TipToast tips={[tip()]} claim={claim} onAct={() => {}} onMute={() => {}} />);
    const box = await screen.findByRole('status');
    expect(box.getAttribute('aria-live')).toBe('polite');
    expect(screen.getByText(T)).toBeInTheDocument();
    rerender(<TipToast tips={[tip()]} claim={claim} onAct={() => {}} onMute={() => {}} />);
    expect(claim.mock.calls).toEqual([['ctx-high:S:0']]);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByText(T)).toBeNull();
  });
  it('nothing without a pop-up tip', () => {
    const { container } = render(<TipToast tips={[tip({ popup: false })]} claim={won()} onAct={() => {}} onMute={() => {}} />);
    expect(container.innerHTML).toBe('');
  });
  it('two tabs: only the one the server says was first shows it', async () => {
    let first = true;
    const claim = vi.fn(async () => { const r = first; first = false; return r; });
    render(<><TipToast tips={[tip()]} claim={claim} onAct={() => {}} onMute={() => {}} /><TipToast tips={[tip()]} claim={claim} onAct={() => {}} onMute={() => {}} /></>);
    await screen.findByText(T);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getAllByText(T)).toHaveLength(1);
    expect(claim).toHaveBeenCalledTimes(2);
  });
  it('a lost claim (or a failed request) shows nothing', async () => {
    const { container } = render(<TipToast tips={[tip()]} claim={vi.fn().mockRejectedValue(new Error('x'))} onAct={() => {}} onMute={() => {}} />);
    await act(async () => { await Promise.resolve(); });
    expect(container.innerHTML).toBe('');
  });
  it('stays up after the next snapshot drops popup (it was shown), until closed', async () => {
    const claim = won();
    const { rerender } = render(<TipToast tips={[tip()]} claim={claim} onAct={() => {}} onMute={() => {}} />);
    await screen.findByText(T);
    rerender(<TipToast tips={[tip({ popup: undefined })]} claim={claim} onAct={() => {}} onMute={() => {}} />);
    expect(screen.getByText(T)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close tip' }));
    expect(screen.queryByText(T)).toBeNull();
  });
  it('goes away when its tip leaves the snapshot (the session compacted)', async () => {
    const claim = won();
    const { rerender } = render(<TipToast tips={[tip()]} claim={claim} onAct={() => {}} onMute={() => {}} />);
    await screen.findByText(T);
    rerender(<TipToast tips={[]} claim={claim} onAct={() => {}} onMute={() => {}} />);
    expect(screen.queryByText(T)).toBeNull();
  });
  it('under an open dialog: no claim and nothing shown; it pops once the dialog closes', async () => {
    const claim = won();
    const dlg = document.createElement('div'); dlg.setAttribute('aria-modal', 'true'); document.body.appendChild(dlg);
    const { rerender } = render(<TipToast tips={[tip()]} claim={claim} onAct={() => {}} onMute={() => {}} />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByText(T)).toBeNull();
    expect(claim).not.toHaveBeenCalled();
    dlg.remove();
    rerender(<TipToast tips={[tip()]} claim={claim} onAct={() => {}} onMute={() => {}} />);
    expect(await screen.findByText(T)).toBeInTheDocument();
    expect(claim).toHaveBeenCalledWith('ctx-high:S:0');
  });
});
