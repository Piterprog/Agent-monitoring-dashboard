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
    expect(shortcutFor('1')).toEqual({ tab: 'graph' });
    expect(shortcutFor('8')).toEqual({ tab: 'chats' }); // a new screen takes the next free number: the others keep theirs
    expect(shortcutFor('2')).toEqual({ tab: 'usage' });
    expect(shortcutFor('3')).toEqual({ tab: 'analysis' });
    expect(shortcutFor('4')).toEqual({ tab: 'toolkit' });
    expect(shortcutFor('5')).toEqual({ tab: 'history' });
    expect(shortcutFor('6')).toEqual({ tab: 'scheduled' });
    expect(shortcutFor('7')).toEqual({ tab: 'tips' });
    expect(shortcutFor('9')).toBeNull();
    expect(shortcutFor('f')).toEqual({ action: 'kiosk' });
    expect(shortcutFor('t')).toEqual({ action: 'theme' });
    expect(shortcutFor('?')).toEqual({ action: 'help' });
    expect(shortcutFor('x')).toBeNull();
  });
});
