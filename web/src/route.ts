import type { Tab } from './components/Header';

const TABS: Tab[] = ['graph', 'chats', 'scheduled', 'tips', 'usage', 'analysis', 'toolkit', 'history', 'config'];

/** The tab named in the address (#/usage …), so a refresh or a bookmark opens the same tab.
 *  `#/wall` (the Wall view was removed) opens the graph, so old bookmarks keep working. */
export function tabFromHash(hash: string): Tab | null {
  const t = hash.replace(/^#\/?/, '');
  if (t.startsWith('tips/')) return 'tips';
  if (/^(claude-code|config)\//.test(t)) return 'config'; // #/claude-code/<section>[/<kind>]: one section of the Claude Code screen
  if (t === 'wall') return 'graph';
  const alias = ALIAS[t];
  if (alias) return alias;
  return TABS.includes(t as Tab) ? (t as Tab) : null;
}

/** Shown names: Toolkit is "Extensions", History is "Sessions" (their old addresses still work). */
const NAME: Partial<Record<Tab, string>> = { toolkit: 'extensions', history: 'sessions' };
const ALIAS: Record<string, Tab> = { extensions: 'toolkit', sessions: 'history', 'claude-code': 'config' };

/** `#/tips/<entry>`: the Tips screen with one Library entry open (a tip's "Learn how"). */
export function learnFromHash(hash: string): string | null {
  const m = /^#\/tips\/([a-z0-9-]+)$/.exec(hash);
  return m ? m[1]! : null;
}

export const hashForTab = (t: Tab) => `#/${NAME[t] ?? t}`;

/** `#/chat/<sessionId>`: one session's chat on its own (opened in a separate browser window). */
export function chatFromHash(hash: string): string | null {
  const m = /^#\/chat\/(.+)$/.exec(hash);
  if (!m) return null;
  try { return decodeURIComponent(m[1]) || null; } catch { return null; }
}

export const hashForChat = (sessionId: string) => `#/chat/${encodeURIComponent(sessionId)}`;

/** The address already shows this tab: its own hash, or (Tips) one Library entry, which must not be rewritten to #/tips. */
export const hashFitsTab = (hash: string, tab: Tab): boolean => hash === hashForTab(tab) || (tab === 'tips' && learnFromHash(hash) !== null);
