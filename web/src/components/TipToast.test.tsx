import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { Tip } from '@av/shared';
import { TipToast } from './TipToast';

const tip = (o: Partial<Tip> = {}): Tip => ({ key: 'ctx-high:S:0', rule: 'ctx-high', level: 'urgent', topic: 'context', sessionId: 'S', subject: 'S', title: 'Compact at this breakpoint', why: 'Context 92% full', action: { kind: 'command', text: '/compact' }, docUrl: 'https://code.claude.com/docs/en/context-window', firedAt: 1, popup: true, ...o });

describe('TipToast', () => {
  it('pops one urgent tip, says so once (shown), and Esc closes it', () => {
    const onAct = vi.fn();
    const { rerender } = render(<TipToast tips={[tip()]} onAct={onAct} onMute={() => {}} />);
    const box = screen.getByRole('status');
    expect(box.getAttribute('aria-live')).toBe('polite');
    expect(screen.getByText('Compact at this breakpoint')).toBeInTheDocument();
    rerender(<TipToast tips={[tip()]} onAct={onAct} onMute={() => {}} />);
    expect(onAct.mock.calls.filter(c => c[1] === 'shown')).toEqual([['ctx-high:S:0', 'shown']]);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByText('Compact at this breakpoint')).toBeNull();
  });
  it('nothing without a pop-up tip', () => {
    const { container } = render(<TipToast tips={[tip({ popup: false })]} onAct={() => {}} onMute={() => {}} />);
    expect(container.innerHTML).toBe('');
  });
});
