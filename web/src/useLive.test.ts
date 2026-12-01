import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { mergeEvents, useLive } from './useLive';
const e = (id: string, ts: number) => ({ id, ts, sessionId: 'S', agentId: 'main', kind: 'tool_call' as const });
describe('mergeEvents', () => {
  it('dedupes by id and sorts newest first', () => {
    expect(mergeEvents([e('b', 2), e('c', 3)], [e('a', 1), e('b', 2)]).map(x => x.id)).toEqual(['c', 'b', 'a']);
  });
});

class FakeWS {
  static all: FakeWS[] = [];
  onopen?: () => void; onmessage?: (m: { data: string }) => void; onclose?: () => void;
  constructor(public url: string) { FakeWS.all.push(this); }
  close() { this.onclose?.(); }
}

describe('useLive', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); FakeWS.all = []; });

  it('after a dropped connection it fetches the events it missed, and a bad message never breaks the feed', async () => {
    vi.useFakeTimers();
    const batches = [[e('a', 1)], [e('a', 1), e('missed', 5)]];
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => batches.shift() ?? [] }));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('WebSocket', FakeWS);
    const { result } = renderHook(() => useLive());
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    act(() => FakeWS.all[0].onopen!());
    expect(result.current.connected).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    act(() => FakeWS.all[0].onmessage!({ data: '{not json' }));
    expect(result.current.connected).toBe(true);
    // the connection drops and comes back
    act(() => FakeWS.all[0].onclose!());
    expect(result.current.connected).toBe(false);
    await act(async () => { vi.advanceTimersByTime(600); });
    act(() => FakeWS.all[1].onopen!());
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.current.events.map(x => x.id)).toEqual(['missed', 'a']);
  });
});
