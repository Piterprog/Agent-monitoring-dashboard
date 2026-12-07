/**
 * Service worker for the installable app. Built by the `avPwa` plugin in vite.config.ts into dist/sw.js
 * (classic script, IIFE); the build id and the precache list are prepended as globals.
 *
 * Rules:
 * - /api/* and /ws are never touched (always the network, never cached);
 * - page loads go to the network first, so a rebuilt image is never hidden behind an old index.html;
 *   if the server is down, an offline page says how to start it and reloads by itself when it is back;
 * - hashed build assets and icons are cache-first (their names change with their content);
 * - a new build activates at once and drops older caches; the page shows "New version — Reload" (see pwa.ts).
 */

declare const __AV_BUILD__: string | undefined;
declare const __AV_PRECACHE__: string[] | undefined;

export const CACHE_PREFIX = 'av-shell-';
export type Route = 'network' | 'navigate' | 'cache-first';

export interface ReqLike { url: string; method: string; mode?: string }
interface CacheLike { match(r: Request): Promise<Response | undefined>; put(r: Request, res: Response): Promise<void> }
export interface SwDeps { fetch: (r: Request) => Promise<Response>; cache: () => Promise<CacheLike> }

export function routeFor(req: ReqLike, origin: string): Route {
  let u: URL;
  try { u = new URL(req.url); } catch { return 'network'; }
  if (req.method !== 'GET' || u.origin !== origin) return 'network';
  const p = u.pathname;
  if (p.startsWith('/api/') || p === '/api' || p === '/ws' || p.startsWith('/ws/')) return 'network';
  if (req.mode === 'navigate') return 'navigate';
  if (p.startsWith('/assets/') || p.startsWith('/icons/') || p === '/favicon.svg') return 'cache-first';
  return 'network';
}

export function offlineHtml(): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#20252D"><title>Agent Monitor — offline</title>
<style>html,body{height:100%;margin:0}body{display:grid;place-items:center;background:#1B1F26;color:#E8EBF0;font:15px/1.5 Inter,system-ui,sans-serif}
main{max-width:440px;padding:24px;text-align:center}h1{font-size:18px;margin:16px 0 8px}p{color:#A0A8B6;margin:6px 0}
code{font:13px ui-monospace,Menlo,monospace;background:#252A33;border:1px solid #3A414C;border-radius:6px;padding:2px 8px;color:#FFA45E}
.dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:#FF8A3D;margin-right:6px;animation:p 1.4s infinite}@keyframes p{50%{opacity:.3}}</style></head>
<body><main><img src="/favicon.svg" width="56" height="56" alt="">
<h1>Agent Monitor server is not running</h1>
<p>Start it with <code>sh start.sh</code> in the project folder, or <code>npx @piterprog/agents-view</code> if you installed it with npm.</p>
<p><span class="dot"></span>This window reconnects by itself.</p></main>
<script>setInterval(function(){fetch('/api/health',{cache:'no-store'}).then(function(r){if(r.ok)location.reload()}).catch(function(){})},3000)</script>
</body></html>`;
}

export async function respond(route: Exclude<Route, 'network'>, request: Request, deps: SwDeps): Promise<Response> {
  if (route === 'navigate') {
    try { return await deps.fetch(request); } catch {
      return new Response(offlineHtml(), { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
    }
  }
  const cache = await deps.cache();
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await deps.fetch(request);
  if (res.ok) await cache.put(request, res.clone()).catch(() => {});
  return res;
}

export const staleCaches = (keys: string[], current: string) => keys.filter(k => k.startsWith(CACHE_PREFIX) && k !== current);

// ---- bootstrap (only inside a real service worker) ----------------------------------------------------------
interface SwGlobal {
  location: Location; caches: CacheStorage; fetch: typeof fetch;
  addEventListener(type: string, fn: (e: any) => void): void;
  skipWaiting(): Promise<void>; clients: { claim(): Promise<void> };
}
if (typeof __AV_BUILD__ === 'string' && typeof (globalThis as any).ServiceWorkerGlobalScope !== 'undefined') {
  const sw = globalThis as unknown as SwGlobal;
  const CACHE = CACHE_PREFIX + __AV_BUILD__;
  const precache = typeof __AV_PRECACHE__ !== 'undefined' ? __AV_PRECACHE__ : [];
  const deps: SwDeps = { fetch: r => sw.fetch(r), cache: () => sw.caches.open(CACHE) };

  sw.addEventListener('install', e => {
    // one failed file must not block the update; it is fetched on first use instead
    e.waitUntil(sw.caches.open(CACHE).then(c => Promise.all(precache.map(u => c.add(new Request(u, { cache: 'reload' })).catch(() => {})))).then(() => sw.skipWaiting()));
  });
  sw.addEventListener('activate', e => {
    e.waitUntil(sw.caches.keys().then(keys => Promise.all(staleCaches(keys, CACHE).map(k => sw.caches.delete(k)))).then(() => sw.clients.claim()));
  });
  sw.addEventListener('fetch', e => {
    const route = routeFor(e.request, sw.location.origin);
    if (route !== 'network') e.respondWith(respond(route, e.request, deps));
  });
}
