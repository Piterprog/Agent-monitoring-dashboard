import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useTick } from './useTick';

describe('useTick', () => {
  it('pauses while the browser tab is hidden and catches up when it is shown again', () => {
    vi.useFakeTimers();
    let hidden = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    const { result } = renderHook(() => useTick(1000));
    const t0 = result.current;
    act(() => { hidden = true; document.dispatchEvent(new Event('visibilitychange')); });
    const frozen = result.current;
    act(() => { vi.advanceTimersByTime(5000); });
    expect(result.current).toBe(frozen); // no re-renders in the background
    act(() => { hidden = false; document.dispatchEvent(new Event('visibilitychange')); });
    expect(result.current).toBeGreaterThanOrEqual(t0 + 5000);
    vi.useRealTimers();
  });
});
