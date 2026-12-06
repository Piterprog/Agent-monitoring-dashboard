import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { LiveSession } from '@av/shared';
import { SessionPicker } from './SessionPicker';

const s = (id: string, name: string, o: Partial<LiveSession> = {}) => ({ id, name, cwd: '/w/' + id, status: 'idle', startedAt: 0, lastEventAt: 1000, agents: [], ...o }) as unknown as LiveSession;

describe('SessionPicker', () => {
  it('lists open sessions newest first and picks one', () => {
    const onPick = vi.fn();
    render(<SessionPicker sessions={[s('a', 'Older', { lastEventAt: 1 }), s('b', 'Newer', { lastEventAt: 5 }), s('c', 'Closed', { status: 'ended' })]} title="Save progress" onPick={onPick} onClose={() => {}} now={10} />);
    const names = screen.getAllByRole('button').map(b => b.textContent);
    expect(names[0]).toMatch(/^Newer/);
    expect(names.some(n => /Closed/.test(n ?? ''))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: /Older/ }));
    expect(onPick).toHaveBeenCalledWith('a');
  });
  it('takes keyboard focus on open (the first session) and gives it back on close', () => {
    const opener = document.createElement('button'); document.body.appendChild(opener); opener.focus();
    const { unmount } = render(<SessionPicker sessions={[s('a', 'Only')]} title="t" onPick={() => {}} onClose={() => {}} />);
    expect(document.activeElement?.textContent).toMatch(/^Only/);
    unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });
  it('with no open session the dialog itself takes focus; Esc closes', () => {
    const onClose = vi.fn();
    render(<SessionPicker sessions={[]} title="t" onPick={() => {}} onClose={onClose} />);
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });
  it('Tab stays inside the dialog', () => {
    render(<SessionPicker sessions={[s('a', 'Only')]} title="t" onPick={() => {}} onClose={() => {}} />);
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    cancel.focus();
    fireEvent.keyDown(cancel, { key: 'Tab' });
    expect(document.activeElement?.textContent).toMatch(/^Only/);
    fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(cancel);
  });
  it('offers a new session too (with no open session as well): the prompt goes into New session', () => {
    const onNew = vi.fn();
    render(<SessionPicker sessions={[]} title="t" onPick={() => {}} onNew={onNew} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /New session with this prompt/ }));
    expect(onNew).toHaveBeenCalled();
  });
});
