/**
 * Stale-while-revalidate cache for slow reports (the toolkit scan reads every transcript of the last 30 days).
 * - the first request for a key waits for the load; concurrent requests share it (single flight)
 * - a stale entry is answered at once and refreshed in the background; a failed refresh keeps the old value
 * - warm(key) loads ahead (at start-up), so the first visitor does not wait either
 */
export function swrCache<V>(o: { ttlMs: number; now: () => number; load: (key: string) => Promise<V> }) {
  const entries = new Map<string, { at: number; value: V }>();
  const inflight = new Map<string, Promise<V>>();

  const refresh = (key: string): Promise<V> => {
    const running = inflight.get(key);
    if (running) return running;
    const p = o.load(key)
      .then(value => { entries.set(key, { at: o.now(), value }); return value; })
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  };

  return {
    async get(key: string): Promise<V> {
      const e = entries.get(key);
      if (!e) return refresh(key);
      if (o.now() - e.at > o.ttlMs) refresh(key).catch(() => { /* keep serving the old value; the next request tries again */ });
      return e.value;
    },
    /** the last loaded value, without loading or waiting (undefined before the first load) */
    peek(key: string): V | undefined { return entries.get(key)?.value; },
    warm(key: string): void {
      refresh(key).catch(() => { /* a failed warm-up just means the first request loads */ });
    },
  };
}
