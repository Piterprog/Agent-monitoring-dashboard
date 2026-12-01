import { describe, it, expect, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { closeChat, fitChats, loadChats, openChat, toggleMin, useChatWindows, openChatWindow, closeChatWindow, chatStore, CHATS_KEY } from './chatDock';

describe('chat windows (pure)', () => {
  it('opening puts the window first (rightmost); opening it again brings it back open and first', () => {
    let l = openChat([], 'a');
    l = openChat(l, 'b');
    expect(l.map(w => w.id)).toEqual(['b', 'a']);
    l = toggleMin(l, 'a');
    expect(l.find(w => w.id === 'a')!.min).toBe(true);
    l = openChat(l, 'a');
    expect(l).toEqual([{ id: 'a', min: false }, { id: 'b', min: false }]);
  });
  it('closing removes only that window', () => {
    expect(closeChat([{ id: 'a', min: false }, { id: 'b', min: true }], 'a')).toEqual([{ id: 'b', min: true }]);
  });
  it('fits as many windows as the width allows (minimized ones are narrower), at least one', () => {
    const l = [{ id: 'a', min: false }, { id: 'b', min: false }, { id: 'c', min: true }, { id: 'd', min: false }];
    const size = { open: 360, min: 240, gap: 10, chip: 90 };
    expect(fitChats(l, 2000, size)).toBe(4);
    expect(fitChats(l, 730, size)).toBe(1); // two fit (360+10+360) but the +N chip needs room too
    expect(fitChats(l, 830, size)).toBe(2);
    expect(fitChats(l, 1100, size)).toBe(3); // 360+360+240 + gaps + chip
    expect(fitChats(l, 200, size)).toBe(1);
    expect(fitChats([], 200, size)).toBe(0);
  });
});

describe('chat windows store', () => {
  beforeEach(() => { localStorage.clear(); chatStore.set([]); });
  it('persists the open windows and their minimized state (per viewer)', () => {
    openChatWindow('s1');
    openChatWindow('s2');
    chatStore.set(toggleMin(chatStore.get(), 's1'));
    expect(JSON.parse(localStorage.getItem(CHATS_KEY)!)).toEqual([{ id: 's2', min: false }, { id: 's1', min: true }]);
    expect(loadChats()).toEqual([{ id: 's2', min: false }, { id: 's1', min: true }]);
  });
  it('a broken saved value reads as no windows', () => {
    localStorage.setItem(CHATS_KEY, '{nope');
    expect(loadChats()).toEqual([]);
    localStorage.setItem(CHATS_KEY, JSON.stringify([{ id: 5 }, { id: 'ok', min: 1 }, 'x']));
    expect(loadChats()).toEqual([{ id: 'ok', min: true }]);
  });
  it('the hook follows opens and closes, and names the window to focus', () => {
    const { result } = renderHook(() => useChatWindows());
    act(() => openChatWindow('s1'));
    expect(result.current.map(w => w.id)).toEqual(['s1']);
    expect(chatStore.focus()).toBe('s1');
    act(() => closeChatWindow('s1'));
    expect(result.current).toEqual([]);
  });
  it('another dashboard tab changing the windows is picked up here (no stale list written back)', () => {
    const { result } = renderHook(() => useChatWindows());
    act(() => openChatWindow('s1'));
    localStorage.setItem(CHATS_KEY, JSON.stringify([{ id: 'other', min: true }]));
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: CHATS_KEY })); });
    expect(result.current).toEqual([{ id: 'other', min: true }]);
  });
});
