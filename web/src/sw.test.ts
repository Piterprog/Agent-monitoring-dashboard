import { describe, it, expect, vi } from 'vitest';
import { routeFor, respond, staleCaches, offlineHtml, CACHE_PREFIX } from './sw';

const O = 'http://localhost:7420';
const req = (path: string, init: { method?: string; mode?: string; origin?: string } = {}) =>
  ({ url: (init.origin ?? O) + path, method: init.method ?? 'GET', mode: init.mode ?? 'cors' });

describe('service worker routing', () => {
  it('never handles the API or the WebSocket: always straight to the network', () => {
    expect(routeFor(req('/api/live'), O)).toBe('network');
    expect(routeFor(req('/api/sessions/abc?x=1'), O)).toBe('network');
    expect(routeFor(req('/ws'), O)).toBe('network');
    expect(routeFor(req('/ws?x'), O)).toBe('network');
    expect(routeFor(req('/api/chat', { method: 'POST' }), O)).toBe('network');
  });
  it('page loads always try the network first (no stale index.html), with an offline page as fallback', () => {
    expect(routeFor(req('/', { mode: 'navigate' }), O)).toBe('navigate');
    expect(routeFor(req('/history/abc', { mode: 'navigate' }), O)).toBe('navigate');
  });
  it('an API URL opened as a page is still network only', () => {
    expect(routeFor(req('/api/health', { mode: 'navigate' }), O)).toBe('network');
  });
  it('serves hashed build assets and icons cache-first', () => {
    expect(routeFor(req('/assets/index-BVhLLmNd.js'), O)).toBe('cache-first');
    expect(routeFor(req('/assets/index-CIugkQ84.css'), O)).toBe('cache-first');
    expect(routeFor(req('/icons/icon-192.png'), O)).toBe('cache-first');
    expect(routeFor(req('/favicon.svg'), O)).toBe('cache-first');
  });
  it('leaves everything else alone: version check, manifest, the worker itself, other origins, non-GET', () => {
    expect(routeFor(req('/version.json'), O)).toBe('network');
    expect(routeFor(req('/manifest.webmanifest'), O)).toBe('network');
    expect(routeFor(req('/sw.js'), O)).toBe('network');
    expect(routeFor(req('/font.woff2', { origin: 'https://cdn.example.com' }), O)).toBe('network');
    expect(routeFor(req('/assets/x-12345678.js', { method: 'HEAD' }), O)).toBe('network');
  });
});

function fakeCache() {
  const m = new Map<string, Response>();
  return {
    m,
    match: vi.fn(async (r: Request) => m.get(r.url)?.clone()),
    put: vi.fn(async (r: Request, res: Response) => { m.set(r.url, res); }),
  };
}

describe('service worker responses', () => {
  it('navigate: returns the network page; when the server is down, the offline page', async () => {
    const c = fakeCache();
    const ok = await respond('navigate', new Request(O + '/'), { fetch: async () => new Response('app'), cache: async () => c });
    expect(await ok.text()).toBe('app');
    expect(c.put).not.toHaveBeenCalled();
    const off = await respond('navigate', new Request(O + '/'), { fetch: async () => { throw new TypeError('Failed to fetch'); }, cache: async () => c });
    expect(off.status).toBe(503);
    expect(off.headers.get('content-type')).toContain('text/html');
    expect(await off.text()).toContain('sh start.sh');
  });
  it('cache-first: a hit never touches the network; a miss is fetched and stored only when ok', async () => {
    const c = fakeCache();
    const f = vi.fn(async () => new Response('js', { status: 200 }));
    const r1 = await respond('cache-first', new Request(O + '/assets/a-12345678.js'), { fetch: f, cache: async () => c });
    expect(await r1.text()).toBe('js');
    expect(c.put).toHaveBeenCalledTimes(1);
    const r2 = await respond('cache-first', new Request(O + '/assets/a-12345678.js'), { fetch: f, cache: async () => c });
    expect(await r2.text()).toBe('js');
    expect(f).toHaveBeenCalledTimes(1);
    const miss = await respond('cache-first', new Request(O + '/assets/gone-12345678.js'), { fetch: async () => new Response('nf', { status: 404 }), cache: async () => c });
    expect(miss.status).toBe(404);
    expect(c.m.has(O + '/assets/gone-12345678.js')).toBe(false);
  });
  it('activate removes only older Agent Monitor caches', () => {
    expect(staleCaches([CACHE_PREFIX + 'old', CACHE_PREFIX + 'new', 'someone-else'], CACHE_PREFIX + 'new')).toEqual([CACHE_PREFIX + 'old']);
  });
  it('the offline page explains how to start the server and retries by itself', () => {
    const h = offlineHtml();
    expect(h).toContain('Agent Monitor server is not running');
    expect(h).toContain('sh start.sh');
    expect(h).toContain('/api/health');
  });
});
