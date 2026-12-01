import { useEffect, useState } from 'react';

type Get = <T>(url: string) => Promise<T>;
/** name by session id; null = the dashboard no longer has it (removed, or past the history kept) */
const cache = new Map<string, string | null>();
const inflight = new Map<string, Promise<void>>();

function lookup(id: string, get: Get): Promise<void> {
  if (cache.has(id)) return Promise.resolve();
  let p = inflight.get(id);
  if (!p) {
    p = get<{ summary?: { name?: string } }>(`/api/sessions/${encodeURIComponent(id)}`)
      .then(r => { cache.set(id, r?.summary?.name || null); })
      .catch((e: unknown) => { if (/^404\b/.test(e instanceof Error ? e.message : '')) cache.set(id, null); }) // other errors: unknown, the caller keeps the id
      .finally(() => inflight.delete(id));
    inflight.set(id, p);
  }
  return p;
}

/**
 * Names of other sessions (the original of a copy, the conversation a session continues), looked up once each.
 * Ids already known (`known`) are not fetched. A missing entry = not known yet; null = no longer in the dashboard.
 */
export function useSessionNames(ids: (string | undefined)[], get: Get | undefined, known?: (id: string) => string | undefined): Map<string, string | null> {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  const key = want.join(',');
  const [, bump] = useState(0);
  useEffect(() => {
    if (!get) return;
    let on = true;
    const todo = want.filter(id => !known?.(id) && !cache.has(id));
    if (todo.length) void Promise.all(todo.map(id => lookup(id, get))).then(() => { if (on) bump(n => n + 1); });
    return () => { on = false; };
  }, [key, get]); // eslint-disable-line react-hooks/exhaustive-deps
  const out = new Map<string, string | null>();
  for (const id of want) { const k = known?.(id); if (k) out.set(id, k); else if (cache.has(id)) out.set(id, cache.get(id)!); }
  return out;
}
