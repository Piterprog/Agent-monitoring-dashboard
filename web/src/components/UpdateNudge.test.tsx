import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { UpdateStatus } from '@av/shared';
import { UpdateNudge } from './UpdateNudge';

const st = (over: Partial<UpdateStatus> = {}) => ({ installed: '0.5.4', enabled: true, checkedAt: 1, error: null, available: true, command: 'x',
  latest: { version: '0.5.5', notes: '', url: 'u', publishedAt: '' }, ...over }) as UpdateStatus;

describe('UpdateNudge: the dashboard says by itself that a new release is out', () => {
  beforeEach(() => { try { localStorage.clear(); } catch { /* none */ } });
  it('shows the new version with a button that opens the update window', () => {
    const onOpen = vi.fn();
    render(<UpdateNudge status={st()} onOpen={onOpen} />);
    expect(screen.getByRole('status').textContent).toMatch(/Agent Monitor v0\.5\.5 is available/);
    fireEvent.click(screen.getByRole('button', { name: 'See what’s new' }));
    expect(onOpen).toHaveBeenCalled();
  });
  it('Later hides it for this version only; the next version is announced again', () => {
    const { rerender } = render(<UpdateNudge status={st()} onOpen={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    expect(screen.queryByRole('status')).toBeNull();
    rerender(<UpdateNudge status={st()} onOpen={() => {}} />);
    expect(screen.queryByRole('status')).toBeNull();
    rerender(<UpdateNudge status={st({ latest: { version: '0.5.6', notes: '', url: 'u', publishedAt: '' } })} onOpen={() => {}} />);
    expect(screen.getByRole('status').textContent).toMatch(/v0\.5\.6/);
  });
  it('"Later" in the update window put this version off: the banner stays away too (a newer one shows again)', () => {
    const { rerender } = render(<UpdateNudge status={st()} skipped="0.5.5" onOpen={() => {}} />);
    expect(screen.queryByRole('status')).toBeNull();
    rerender(<UpdateNudge status={st({ latest: { version: '0.5.6', notes: '', url: 'u', publishedAt: '' } })} skipped="0.5.5" onOpen={() => {}} />);
    expect(screen.getByRole('status').textContent).toMatch(/v0\.5\.6/);
  });
  it('nothing newer, the check off, or no answer yet: nothing shown', () => {
    for (const s of [st({ available: false }), st({ enabled: false, available: false }), null]) {
      const { container, unmount } = render(<UpdateNudge status={s} onOpen={() => {}} />);
      expect(container.textContent).toBe('');
      unmount();
    }
  });
});
