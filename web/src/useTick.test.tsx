import { describe, it, expect, vi } from 'vitest';
import { render, act } from '@testing-library/react';
import { useTick } from './useTick';

function Clock() { const now = useTick(1000); return <span data-testid="t">{Math.floor(now / 1000)}</span>; }

describe('useTick', () => {
  it('re-renders every interval', () => {
    vi.useFakeTimers(); vi.setSystemTime(10_000);
    const { getByTestId } = render(<Clock />);
    expect(getByTestId('t').textContent).toBe('10');
    act(() => { vi.advanceTimersByTime(3000); });
    expect(getByTestId('t').textContent).toBe('13');
    vi.useRealTimers();
  });
});
