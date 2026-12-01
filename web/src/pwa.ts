/// <reference types="vite/client" />
/**
 * Installable app (PWA) glue: registers the service worker (src/sw.ts → /sw.js), shows a small
 * "New version — Reload" banner when the server has a newer build, and keeps the window's title-bar colour
 * (theme-color) in step with the app theme.
 *
 * Service workers need a secure context: http://localhost and http://<name>.localhost are secure;
 * .test / .local / .internal / .lan / .home.arpa names over plain http are not, so there the app runs
 * without a worker (no offline page), but the update banner still works (it only polls /version.json).
 */

export const THEME_COLORS = { light: '#ECEEF2', dim: '#20252D' } as const; // --hdr of each theme in styles.css
const VERSION_POLL_MS = 60_000;

type SwWin = { navigator: Navigator; isSecureContext: boolean };
export type SwSupport = 'ok' | 'unsupported' | 'insecure' | 'dev';

export function swSupport(win: SwWin, dev: boolean): SwSupport {
  if (!('serviceWorker' in win.navigator) || !win.navigator.serviceWorker) return 'unsupported';
  if (!win.isSecureContext) return 'insecure';
  if (dev) return 'dev'; // the Vite dev server has no built sw.js
  return 'ok';
}

export async function registerSW(win: SwWin, dev: boolean): Promise<ServiceWorkerRegistration | null> {
  if (swSupport(win, dev) !== 'ok') return null;
  try { return await win.navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }); } catch { return null; }
}

/** The build id the page was served with (a meta tag added at build time; absent in dev). */
export const pageBuild = (doc: Document): string | null => doc.querySelector('meta[name="av-build"]')?.getAttribute('content') || null;

/** true when the server now serves a different build than the one this page runs. */
export async function checkVersion(current: string | null, f: (url: string, init: RequestInit) => Promise<Response> = (u, i) => fetch(u, i)): Promise<boolean> {
  if (!current) return false;
  try {
    const r = await f('/version.json', { cache: 'no-store' });
    if (!r.ok) return false;
    const v = await r.json() as { build?: unknown };
    return typeof v?.build === 'string' && v.build !== current;
  } catch { return false; }
}

export function showUpdateBanner(doc: Document, onReload: () => void, onDismiss?: () => void): HTMLElement {
  const existing = doc.querySelector<HTMLElement>('.av-update');
  if (existing) return existing;
  const b = doc.createElement('div');
  b.className = 'av-update';
  b.setAttribute('role', 'status');
  b.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:10000;display:flex;align-items:center;gap:10px;padding:8px 8px 8px 14px;'
    + 'background:var(--panel,#252A33);color:var(--txt,#E8EBF0);border:1px solid var(--line,#3A414C);border-radius:10px;'
    + 'box-shadow:0 6px 24px var(--shadow,rgba(0,0,0,.3));font:500 13px Inter,system-ui,sans-serif';
  const label = doc.createElement('span');
  label.textContent = 'New version of Agent Monitor';
  const reload = doc.createElement('button');
  reload.className = 'av-update-reload';
  reload.type = 'button';
  reload.textContent = 'Reload';
  reload.style.cssText = 'border:0;border-radius:7px;padding:5px 12px;cursor:pointer;font:600 13px Inter,system-ui,sans-serif;background:var(--brand,#C2410C);color:var(--onbrand,#fff)';
  reload.addEventListener('click', () => onReload());
  const close = doc.createElement('button');
  close.className = 'av-update-close';
  close.type = 'button';
  close.setAttribute('aria-label', 'Dismiss');
  close.textContent = '×';
  close.style.cssText = 'border:0;background:none;color:var(--mut,#A0A8B6);cursor:pointer;font-size:18px;line-height:1;padding:0 6px';
  close.addEventListener('click', () => { b.remove(); onDismiss?.(); });
  b.append(label, reload, close);
  doc.body.appendChild(b);
  return b;
}

/** Points every theme-color meta at the header colour of the app's current theme (data-theme on <html>). */
export function syncThemeColor(doc: Document): () => void {
  const apply = () => {
    const t = doc.documentElement.dataset.theme === 'dim' ? 'dim' : 'light';
    doc.querySelectorAll('meta[name="theme-color"]').forEach(m => m.setAttribute('content', THEME_COLORS[t]));
  };
  apply();
  const mo = new MutationObserver(apply);
  mo.observe(doc.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => mo.disconnect();
}

export function initPwa(win: Window = window, dev: boolean = import.meta.env.DEV): () => Promise<void> {
  syncThemeColor(win.document);
  const build = pageBuild(win.document);
  let dismissed = false; // until the next page load
  const check = async () => {
    if (dismissed || win.document.querySelector('.av-update')) return;
    if (await checkVersion(build)) showUpdateBanner(win.document, () => win.location.reload(), () => { dismissed = true; });
  };
  void registerSW(win, dev).then(reg => {
    if (!reg) return;
    // a new worker takes over by itself (it does not wait); that is also a good moment to compare builds
    win.navigator.serviceWorker.addEventListener('controllerchange', () => void check());
    win.addEventListener('focus', () => void reg.update().catch(() => {}));
    win.setInterval(() => void reg.update().catch(() => {}), 30 * 60_000);
  });
  if (!build) return check;
  win.addEventListener('focus', () => void check());
  win.addEventListener('online', () => void check());
  win.document.addEventListener('visibilitychange', () => { if (win.document.visibilityState === 'visible') void check(); });
  win.setInterval(() => void check(), VERSION_POLL_MS);
  return check;
}
