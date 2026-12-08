import { describe, it, expect } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { Menu } from './Menu';

function Harness() {
  const [open, setOpen] = useState(false);
  const [n, setN] = useState(0);
  return <div>
    <button type="button" onClick={() => setOpen(true)}>Actions</button>
    <button type="button" onClick={() => setN(x => x + 1)}>Tick {n}</button>
    {open && <Menu label="Row" onClose={() => setOpen(false)}>
      <button type="button" role="menuitem">Rename…</button>
      <button type="button" role="menuitem">Archive</button>
    </Menu>}
  </div>;
}

describe('Menu', () => {
  it('opens with focus on its first item; a re-render while focus is elsewhere does not pull focus back', () => {
    render(<Harness />);
    const opener = screen.getByRole('button', { name: 'Actions' });
    opener.focus(); fireEvent.click(opener);
    expect(screen.getByRole('menuitem', { name: 'Rename…' })).toHaveFocus();
    const tick = screen.getByRole('button', { name: /Tick/ });
    act(() => tick.focus());
    fireEvent.click(tick); // live data re-renders the page all the time
    expect(tick).toHaveFocus();
  });
  it('Tab leaves the menu and closes it', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Actions' }));
    fireEvent.keyDown(screen.getByRole('menu', { name: 'Row' }), { key: 'Tab' });
    expect(screen.queryByRole('menu')).toBeNull();
  });
  it('Esc closes it and puts focus back on the button that opened it', () => {
    render(<Harness />);
    const opener = screen.getByRole('button', { name: 'Actions' });
    opener.focus(); fireEvent.click(opener);
    fireEvent.keyDown(screen.getByRole('menu', { name: 'Row' }), { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(opener).toHaveFocus();
  });
});
