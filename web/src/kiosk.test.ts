import { TABS } from './components/Header';
import { describe, it, expect, vi } from 'vitest';
import { titleFor, KioskIdle, shortcutFor } from './kiosk';

describe('polish helpers', () => {
  it('title shows needs-you count', () => {
    expect(titleFor(0)).toBe('Agent Monitor');
    expect(titleFor(2)).toBe('(2) Agent Monitor');
  });
  it('kiosk dims after 15 min without events and wakes on activity', () => {
    vi.useFakeTimers();
    const dim = vi.fn();
    const k = new KioskIdle(dim, 15 * 60_000);
    k.start();
    vi.advanceTimersByTime(14 * 60_000); expect(dim).not.toHaveBeenCalledWith(true);
    vi.advanceTimersByTime(2 * 60_000); expect(dim).toHaveBeenLastCalledWith(true);
    k.activity(); expect(dim).toHaveBeenLastCalledWith(false);
    k.stop(); vi.useRealTimers();
  });
  it('shortcut map', () => {
    expect(shortcutFor('n')).toEqual({ action: 'new' });
    expect(shortcutFor('N')).toEqual({ action: 'new' });
    expect(shortcutFor('p')).toEqual({ action: 'panel' });
    expect(shortcutFor('P')).toEqual({ action: 'panel' });
    // the number is the place in the rail on the left, top to bottom
    expect(['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(k => (shortcutFor(k) as { tab: string }).tab)).toEqual(TABS.map(t => t[0]));
    expect(shortcutFor('2')).toEqual({ tab: 'chats' });
    expect(shortcutFor('8')).toEqual({ tab: 'history' });
    expect(shortcutFor('9')).toEqual({ tab: 'config' });
    expect(shortcutFor('0')).toBeNull();
    expect(shortcutFor('f')).toEqual({ action: 'kiosk' });
    expect(shortcutFor('t')).toEqual({ action: 'theme' });
    expect(shortcutFor('?')).toEqual({ action: 'help' });
    expect(shortcutFor('x')).toBeNull();
  });
});
