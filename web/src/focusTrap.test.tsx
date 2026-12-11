import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { trapTab } from './focusTrap';
import { ShortcutHelp } from './components/ShortcutHelp';

describe('trapTab', () => {
  const Box = () => <div role="dialog" aria-label="d" onKeyDown={e => trapTab(e, e.currentTarget)}>
    <button type="button">first</button><a href="#x">link</a><button type="button" disabled>off</button><input aria-label="last" />
  </div>;
  it('Tab on the last control goes to the first; Shift+Tab on the first goes to the last', () => {
    render(<><button type="button">outside</button><Box /></>);
    const last = screen.getByLabelText('last'), first = screen.getByRole('button', { name: 'first' });
    last.focus(); fireEvent.keyDown(last, { key: 'Tab' });
    expect(first).toHaveFocus();
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(last).toHaveFocus();
  });
  it('controls of a pane that is not shown (display: none) are skipped: Shift+Tab on the first reaches the last one you can see', () => {
    // jsdom lays nothing out: stand in for the browser's own visibility check
    const proto = HTMLElement.prototype as unknown as { checkVisibility?: () => boolean };
    const had = proto.checkVisibility;
    proto.checkVisibility = function (this: HTMLElement) { return !this.closest('[data-pane-off]'); };
    try {
      render(<div role="dialog" aria-label="d" onKeyDown={e => trapTab(e, e.currentTarget)}>
        <button type="button">first</button><input aria-label="seen" /><div data-pane-off=""><button type="button">in a hidden pane</button></div>
      </div>);
      const first = screen.getByRole('button', { name: 'first' });
      first.focus(); fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
      expect(screen.getByLabelText('seen')).toHaveFocus();
      fireEvent.keyDown(screen.getByLabelText('seen'), { key: 'Tab' });
      expect(first).toHaveFocus();
    } finally { if (had) proto.checkVisibility = had; else delete proto.checkVisibility; }
  });
  it('Tab in the middle is left to the browser', () => {
    render(<Box />);
    const first = screen.getByRole('button', { name: 'first' });
    first.focus();
    expect(fireEvent.keyDown(first, { key: 'Tab' })).toBe(true); // not prevented
  });
});

describe('ShortcutHelp', () => {
  it('keeps Tab inside the dialog (its only control is Close)', () => {
    render(<><button type="button">behind</button><ShortcutHelp onClose={() => {}} /></>);
    const close = screen.getByRole('button', { name: 'Close' });
    expect(close).toHaveFocus();
    fireEvent.keyDown(close, { key: 'Tab' });
    expect(close).toHaveFocus();
  });
});
