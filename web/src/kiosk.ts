import { TABS as RAIL, type Tab } from './components/Header';

export const titleFor = (n: number) => (n > 0 ? `(${n}) Agent Monitor` : 'Agent Monitor');

/** 1–8: the views in the rail's order, top to bottom — the number is the place you see */
const TABS: Tab[] = RAIL.map(t => t[0]);
export const keyOf = (tab: Tab) => String(TABS.indexOf(tab) + 1);
export function shortcutFor(key: string): { tab: Tab } | { action: 'kiosk' | 'theme' | 'help' | 'search' | 'new' | 'panel' } | null {
  if (/^[1-9]$/.test(key)) return { tab: TABS[Number(key) - 1] };
  const k = key.toLowerCase();
  if (k === 'f') return { action: 'kiosk' };
  if (k === 't') return { action: 'theme' };
  if (k === 'n') return { action: 'new' };
  if (k === 'p') return { action: 'panel' };
  if (key === '?') return { action: 'help' };
  if (key === '/') return { action: 'search' };
  return null;
}

/** Dims the screen after `idleMs` with no activity (new events or input). */
export class KioskIdle {
  private t?: ReturnType<typeof setTimeout>;
  private dimmed = false;
  constructor(private onDim: (dim: boolean) => void, private idleMs = 15 * 60_000) {}
  start() { this.arm(); }
  stop() { if (this.t) clearTimeout(this.t); }
  activity() { if (this.dimmed) { this.dimmed = false; this.onDim(false); } this.arm(); }
  private arm() { if (this.t) clearTimeout(this.t); this.t = setTimeout(() => { this.dimmed = true; this.onDim(true); }, this.idleMs); }
}

/** Favicon with an orange dot when something needs the user. */
export function setFavicon(alert: boolean) {
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) return;
  if (!alert) { link.href = '/favicon.svg'; return; }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="2" y="2" width="60" height="60" rx="16" fill="#E8590C"/><path d="M20 32 C30 32 30 20 42 20 M20 32 C30 32 30 44 42 44" stroke="#fff" stroke-width="3.2" fill="none" stroke-linecap="round"/><circle cx="20" cy="32" r="6.5" fill="#fff"/><circle cx="52" cy="12" r="11" fill="#DC2626" stroke="#fff" stroke-width="3"/></svg>`;
  link.href = 'data:image/svg+xml,' + encodeURIComponent(svg);
}
