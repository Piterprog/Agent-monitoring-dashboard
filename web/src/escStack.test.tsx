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
  it('an open list in the field you type in (aria-controls names it while open) takes Esc first; the layers under it stay', () => {
    const layer = vi.fn(), own = vi.fn();
    render(<><Layer fn={layer} /><textarea data-esc-own aria-autocomplete="list" aria-controls="x" onKeyDown={e => { if (e.key === 'Escape') own(); }} /></>);
    const box = document.querySelector('textarea')!;
    box.focus();
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(own).toHaveBeenCalledTimes(1);
    expect(layer).not.toHaveBeenCalled();
    box.removeAttribute('aria-controls');
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(layer).toHaveBeenCalledTimes(1);
  });
});
