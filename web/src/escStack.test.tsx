import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { useEscape } from './escStack';

function Layer({ fn }: { fn: () => void }) { useEscape(fn); return null; }

describe('useEscape', () => {
  it('Esc closes only the top-most layer', () => {
    const back = vi.fn(), modal = vi.fn();
    const { rerender } = render(<><Layer fn={back} /></>);
    rerender(<><Layer fn={back} /><Layer fn={modal} /></>);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(modal).toHaveBeenCalledTimes(1);
    expect(back).not.toHaveBeenCalled();
    rerender(<><Layer fn={back} /></>);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(back).toHaveBeenCalledTimes(1);
  });
});
