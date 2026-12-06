import { describe, it, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

let status: { available: true; running: string[] } = { available: true, running: [] };
vi.mock('./components/SessionChat', () => ({ useChatStatus: () => status }));
const { useChatBadge } = await import('./chatBadge');

describe('useChatBadge', () => {
  it('a chat that finishes while you are on another tab leaves a "finished" mark until you open Chats', () => {
    status = { available: true, running: ['A'] };
    const { result, rerender } = renderHook(({ on }) => useChatBadge(on, []), { initialProps: { on: false } });
    expect(result.current).toEqual({ running: 1, needs: 0, done: 0 });
    status = { available: true, running: [] };
    rerender({ on: false });
    expect(result.current).toEqual({ running: 0, needs: 0, done: 1 });
    rerender({ on: true });
    expect(result.current.done).toBe(0);
  });
});
