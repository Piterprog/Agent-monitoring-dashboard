import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { swSupport, registerSW, checkVersion, showUpdateBanner, pageBuild, syncThemeColor, initPwa, THEME_COLORS } from './pwa';

const nav = (sw: object | undefined) => (sw ? { serviceWorker: sw } : {}) as unknown as Navigator;

describe('swSupport / registerSW', () => {
  it('needs a service worker API, a secure context and a production build', () => {
    const sw = { register: vi.fn() };
    expect(swSupport({ navigator: nav(sw), isSecureContext: true }, false)).toBe('ok');
    expect(swSupport({ navigator: nav(undefined), isSecureContext: true }, false)).toBe('unsupported');
    // e.g. http://agents.test — not a secure context, browsers refuse service workers there
    expect(swSupport({ navigator: nav(sw), isSecureContext: false }, false)).toBe('insecure');
    expect(swSupport({ navigator: nav(sw), isSecureContext: true }, true)).toBe('dev');
  });
  it('registers /sw.js for the whole app, bypassing the HTTP cache for the worker', async () => {
    const reg = { update: vi.fn() };
    const sw = { register: vi.fn(async () => reg) };
    expect(await registerSW({ navigator: nav(sw), isSecureContext: true }, false)).toBe(reg);
    expect(sw.register).toHaveBeenCalledWith('/sw.js', { scope: '/', updateViaCache: 'none' });
  });
  it('skips quietly when unsupported or insecure, and survives a failing registration', async () => {
    const sw = { register: vi.fn(async () => { throw new Error('SecurityError'); }) };
    expect(await registerSW({ navigator: nav(sw), isSecureContext: false }, false)).toBeNull();
    expect(sw.register).not.toHaveBeenCalled();
    expect(await registerSW({ navigator: nav(undefined), isSecureContext: true }, false)).toBeNull();
    expect(await registerSW({ navigator: nav(sw), isSecureContext: true }, false)).toBeNull();
  });
});

describe('update check', () => {
  const res = (body: unknown, ok = true) => ({ ok, json: async () => body }) as Response;
  it('reports an update only when the server has a different build', async () => {
    const f = vi.fn(async () => res({ build: 'b2' }));
    expect(await checkVersion('b1', f)).toBe(true);
    expect(f).toHaveBeenCalledWith('/version.json', { cache: 'no-store' });
    expect(await checkVersion('b2', async () => res({ build: 'b2' }))).toBe(false);
  });
  it('is quiet when the server is down, the file is missing or the page has no build id (dev)', async () => {
    expect(await checkVersion('b1', async () => { throw new TypeError('down'); })).toBe(false);
    expect(await checkVersion('b1', async () => res({}, false))).toBe(false);
    expect(await checkVersion('b1', async () => res({ nope: 1 }))).toBe(false);
    expect(await checkVersion(null, async () => res({ build: 'b2' }))).toBe(false);
  });
  it('reads the page build id from the meta tag the build adds', () => {
    document.head.innerHTML = '<meta name="av-build" content="abc123">';
    expect(pageBuild(document)).toBe('abc123');
    document.head.innerHTML = '';
    expect(pageBuild(document)).toBeNull();
  });
});

describe('update banner', () => {
  beforeEach(() => { document.body.innerHTML = ''; });
  it('shows once, reloads on click, and can be dismissed', () => {
    const reload = vi.fn();
    const b = showUpdateBanner(document, reload);
    expect(showUpdateBanner(document, reload)).toBe(b);
    expect(document.querySelectorAll('.av-update')).toHaveLength(1);
    expect(b.getAttribute('role')).toBe('status');
    expect(b.textContent).toContain('New version');
    (b.querySelector('button.av-update-reload') as HTMLButtonElement).click();
    expect(reload).toHaveBeenCalledTimes(1);
    (b.querySelector('button.av-update-close') as HTMLButtonElement).click();
    expect(document.querySelector('.av-update')).toBeNull();
  });
});

describe('title bar colour follows the app theme', () => {
  afterEach(() => { document.head.innerHTML = ''; document.documentElement.removeAttribute('data-theme'); });
  it('sets every theme-color meta to the header colour of the current theme, also on change', async () => {
    document.head.innerHTML = `<meta name="theme-color" media="(prefers-color-scheme: light)" content="#000"><meta name="theme-color" media="(prefers-color-scheme: dark)" content="#000">`;
    document.documentElement.dataset.theme = 'dim';
    const stop = syncThemeColor(document);
    const metas = () => [...document.querySelectorAll('meta[name=theme-color]')].map(m => m.getAttribute('content'));
    expect(metas()).toEqual([THEME_COLORS.dim, THEME_COLORS.dim]);
    document.documentElement.dataset.theme = 'light';
    await new Promise(r => setTimeout(r, 0));
    expect(metas()).toEqual([THEME_COLORS.light, THEME_COLORS.light]);
    stop();
  });
});

describe('initPwa', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.head.innerHTML = ''; document.body.innerHTML = ''; });
  it('after a rebuild (server build differs) shows the banner once; dismissing keeps it away until reload', async () => {
    document.head.innerHTML = '<meta name="av-build" content="old">';
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ build: 'new' }) })));
    const check = initPwa(window, true);
    await check();
    expect(document.querySelectorAll('.av-update')).toHaveLength(1);
    (document.querySelector('button.av-update-close') as HTMLButtonElement).click();
    await check();
    expect(document.querySelector('.av-update')).toBeNull();
  });
  it('no banner while the server runs the same build', async () => {
    document.head.innerHTML = '<meta name="av-build" content="same">';
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ build: 'same' }) })));
    await initPwa(window, true)();
    expect(document.querySelector('.av-update')).toBeNull();
  });
});
