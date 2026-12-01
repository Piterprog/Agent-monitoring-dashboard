import { describe, it, expect } from 'vitest';
import { broadcastable } from '../src/index.js';

const ev = (i: number) => ({ id: String(i), ts: i, sessionId: 'S', agentId: 'main', kind: 'tool_call' as const });
describe('broadcastable', () => {
  it('sends nothing during the initial backfill', () => { expect(broadcastable([ev(1)], false)).toEqual([]); });
  it('caps a burst to the newest 500', () => {
    const out = broadcastable(Array.from({ length: 2000 }, (_, i) => ev(i)), true);
    expect(out).toHaveLength(500);
    expect(out[0].id).toBe('1500');
  });
});
