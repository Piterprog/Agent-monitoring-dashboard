/** + on a project (or /clear in a chat) asks App to open New session; detail: NewSessionAsk */
export interface NewSessionAsk { cwd?: string; /** /clear: the session's own model, permissions and effort carry over */ model?: string; mode?: 'ask' | 'edits' | 'auto' | 'plan'; effort?: string }
export const NEW_SESSION_EVENT = 'av:new-session';
/** /fork in a chat, or Fork… in a chat's ⋯ menu, asks App to open Fork; detail: { id, name, cwd, model?, permissionMode? } */
export const FORK_SESSION_EVENT = 'av:fork-session';
export interface ForkTarget { id: string; name: string; cwd: string; model?: string; permissionMode?: string }
export const askFork = (s: ForkTarget) => window.dispatchEvent(new CustomEvent<ForkTarget>(FORK_SESSION_EVENT, { detail: { id: s.id, name: s.name, cwd: s.cwd, ...(s.model ? { model: s.model } : {}), ...(s.permissionMode ? { permissionMode: s.permissionMode } : {}) } }));
/** Remote Control… (a chat's ⋯ menu, the side panel): asks App to open the Remote Control dialog; detail: { id } */
export const REMOTE_CONTROL_EVENT = 'av:remote-control';
export const askRemote = (id: string) => window.dispatchEvent(new CustomEvent<{ id: string }>(REMOTE_CONTROL_EVENT, { detail: { id } }));
/** a cloud session was started (New session → Run on: Cloud): Chats lists it again and opens it */
export const CLOUD_SESSION_EVENT = 'av:cloud-session';
export const CLOUD_OPEN_KEY = 'av.chats.cloud';
export const showCloud = (id: string) => { try { sessionStorage.setItem(CLOUD_OPEN_KEY, id); } catch { /* private mode */ } window.dispatchEvent(new CustomEvent<{ id: string }>(CLOUD_SESSION_EVENT, { detail: { id } })); };
