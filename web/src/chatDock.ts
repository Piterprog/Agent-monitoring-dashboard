import { useSyncExternalStore } from 'react';

/**
 * Floating chat windows, one per session, docked bottom-right like a messenger.
 * The list is newest first: the first window sits rightmost. Only the session ids and the
 * minimized state are kept in localStorage — a per-viewer convenience, nothing else.
 */
export interface ChatWin { id: string; min: boolean }
export const CHATS_KEY = 'av-chat-windows';

export function openChat(list: ChatWin[], id: string): ChatWin[] {
  return [{ id, min: false }, ...list.filter(w => w.id !== id)];
}
export const closeChat = (list: ChatWin[], id: string): ChatWin[] => list.filter(w => w.id !== id);
export const toggleMin = (list: ChatWin[], id: string): ChatWin[] => list.map(w => (w.id === id ? { ...w, min: !w.min } : w));

/** How many windows fit in `avail` px; when some do not, the "+N chats" chip takes room too. Always at least one. */
export function fitChats(list: ChatWin[], avail: number, size: { open: number; min: number; gap: number; chip: number }): number {
  if (!list.length) return 0;
  const widths = list.map(w => (w.min ? size.min : size.open));
  const upTo = (k: number) => widths.slice(0, k).reduce((a, b) => a + b, 0) + size.gap * Math.max(0, k - 1);
  if (upTo(list.length) <= avail) return list.length;
  let k = list.length - 1;
  while (k > 1 && upTo(k) + size.gap + size.chip > avail) k--;
  return Math.max(1, k);
}

export function loadChats(): ChatWin[] {
  try {
    const raw = JSON.parse(localStorage.getItem(CHATS_KEY) ?? '[]');
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    return raw.filter((w): w is { id: string; min?: unknown } => !!w && typeof w === 'object' && typeof w.id === 'string' && w.id !== '' && !seen.has(w.id) && !!seen.add(w.id))
      .map(w => ({ id: w.id, min: !!w.min }));
  } catch { return []; }
}
function saveChats(list: ChatWin[]) {
  try { localStorage.setItem(CHATS_KEY, JSON.stringify(list)); } catch { /* private window: windows just are not remembered */ }
}

let current: ChatWin[] | null = null;
let focusId: string | null = null;
const subs = new Set<() => void>();
export const chatStore = {
  get: (): ChatWin[] => (current ??= loadChats()),
  set(list: ChatWin[]) { current = list; saveChats(list); subs.forEach(f => f()); },
  /** the window that was just asked for — it takes the keyboard focus once */
  focus: () => focusId,
  takeFocus(id: string) { if (focusId === id) { focusId = null; return true; } return false; },
  subscribe(f: () => void) { subs.add(f); return () => { subs.delete(f); }; },
};

// every dashboard tab shares the saved windows: a change made in another tab replaces this tab's list
if (typeof window !== 'undefined') window.addEventListener('storage', e => {
  if (e.key !== CHATS_KEY && e.key !== null) return;
  current = loadChats(); subs.forEach(f => f());
});

export function openChatWindow(id: string) { focusId = id; chatStore.set(openChat(chatStore.get(), id)); }
export function closeChatWindow(id: string) { chatStore.set(closeChat(chatStore.get(), id)); }
export function toggleChatWindow(id: string) { chatStore.set(toggleMin(chatStore.get(), id)); }

export const useChatWindows = () => useSyncExternalStore(chatStore.subscribe, chatStore.get, chatStore.get);
