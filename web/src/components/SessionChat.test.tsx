import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const chatStatus = vi.fn().mockResolvedValue({ available: true, running: [] });
vi.mock('../api', () => ({ api: { chatStatus } }));
const { useChatStatus, chatStarted } = await import('./SessionChat');

describe('useChatStatus', () => {
  it('a run started from the dashboard is asked about at once, not at the next 5 s poll (its first approval shows as Allow / Deny)', async () => {
    vi.useFakeTimers();
    try {
      const { result } = renderHook(() => useChatStatus(true));
      await act(async () => { await Promise.resolve(); });
      expect(chatStatus).toHaveBeenCalledTimes(1);
      chatStatus.mockResolvedValue({ available: true, running: ['S'] });
      await act(async () => { chatStarted(); await Promise.resolve(); await Promise.resolve(); });
      expect(chatStatus).toHaveBeenCalledTimes(2);
      expect(result.current).toEqual({ available: true, running: ['S'] });
    } finally { vi.useRealTimers(); }
  });
});
