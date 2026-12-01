import { describe, it, expect } from 'vitest';
import { swrCache } from '../src/api/swrCache.js';

/** a load that resolves only when the test says so */
function gate<V>() {
  const calls: { key: string; resolve: (v: V) => void; reject: (e: unknown) => void }[] = [];
  const load = (key: string) => new Promise<V>((resolve, reject) => { calls.push({ key, resolve, reject }); });
  return { load, calls };
}
const tick = () => new Promise(r => setImmediate(r));

describe('swrCache', () => {
  it('waits for the first load, then serves it from memory', async () => {
    let t = 0; const g = gate<string>();
    const c = swrCache({ ttlMs: 1000, now: () => t, load: g.load });
    const p = c.get('30');
    await tick(); expect(g.calls).toHaveLength(1);
    g.calls[0].resolve('A');
    expect(await p).toBe('A');
    t = 500;
    expect(await c.get('30')).toBe('A');
    expect(g.calls).toHaveLength(1);
  });

  it('runs one load for concurrent requests (single flight)', async () => {
    const g = gate<string>();
    const c = swrCache({ ttlMs: 1000, now: () => 0, load: g.load });
    const a = c.get('30'), b = c.get('30');
    await tick(); expect(g.calls).toHaveLength(1);
    g.calls[0].resolve('A');
    expect(await a).toBe('A'); expect(await b).toBe('A');
  });

  it('answers a stale entry at once and refreshes it in the background, once', async () => {
    let t = 0; const g = gate<string>();
    const c = swrCache({ ttlMs: 1000, now: () => t, load: g.load });
    const first = c.get('30'); await tick(); g.calls[0].resolve('A'); await first;
    t = 5000;
    expect(await c.get('30')).toBe('A'); // stale, but no wait
    expect(await c.get('30')).toBe('A');
    await tick(); expect(g.calls).toHaveLength(2); // one refresh, not two
    g.calls[1].resolve('B'); await tick();
    expect(await c.get('30')).toBe('B');
  });

  it('keeps the stale value when a background refresh fails, and tries again later', async () => {
    let t = 0; const g = gate<string>();
    const c = swrCache({ ttlMs: 1000, now: () => t, load: g.load });
    const first = c.get('30'); await tick(); g.calls[0].resolve('A'); await first;
    t = 5000;
    expect(await c.get('30')).toBe('A');
    await tick(); g.calls[1].reject(new Error('disk gone')); await tick();
    expect(await c.get('30')).toBe('A');
    await tick(); expect(g.calls).toHaveLength(3);
  });

  it('a failed first load rejects, and the next request tries again', async () => {
    const g = gate<string>();
    const c = swrCache({ ttlMs: 1000, now: () => 0, load: g.load });
    const p = c.get('30'); await tick(); g.calls[0].reject(new Error('boom'));
    await expect(p).rejects.toThrow('boom');
    const q = c.get('30'); await tick(); expect(g.calls).toHaveLength(2);
    g.calls[1].resolve('A'); expect(await q).toBe('A');
  });

  it('keeps each key apart', async () => {
    const g = gate<string>();
    const c = swrCache({ ttlMs: 1000, now: () => 0, load: g.load });
    const a = c.get('7'), b = c.get('30');
    await tick(); expect(g.calls.map(x => x.key)).toEqual(['7', '30']);
    g.calls[0].resolve('week'); g.calls[1].resolve('month');
    expect(await a).toBe('week'); expect(await b).toBe('month');
  });

  it('warm() loads ahead so the first request does not wait, and never throws', async () => {
    const g = gate<string>();
    const c = swrCache({ ttlMs: 1000, now: () => 0, load: g.load });
    c.warm('30');
    await tick(); expect(g.calls).toHaveLength(1);
    g.calls[0].resolve('A'); await tick();
    expect(await c.get('30')).toBe('A');
    expect(g.calls).toHaveLength(1);
    c.warm('7'); await tick(); g.calls[1].reject(new Error('no disk')); await tick(); // no unhandled rejection
  });
});
