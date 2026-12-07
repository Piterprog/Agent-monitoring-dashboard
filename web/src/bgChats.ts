/** Chats handed to Claude Code background sessions from this tab (no imports: api, ChatBox and the rail badge share it). */
const BG_KEY = 'av.bgChats';
/** the sessions this tab handed a message to as Claude Code background sessions (newest 50; survives a reload) */
export function bgChats(): Set<string> {
  try { const v = JSON.parse(sessionStorage.getItem(BG_KEY) ?? '[]'); return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []); } catch { return new Set(); }
}
export function noteBgChat(id: string): void {
  const all = [...bgChats()].filter(x => x !== id); all.push(id);
  try { sessionStorage.setItem(BG_KEY, JSON.stringify(all.slice(-50))); } catch { /* private mode */ }
}
