/** + on a project (or /clear in a chat) asks App to open New session; detail: { cwd?: string } */
export const NEW_SESSION_EVENT = 'av:new-session';
/** /fork in a chat, or Fork… in a chat's ⋯ menu, asks App to open Fork; detail: { id, name, cwd, model?, permissionMode? } */
export const FORK_SESSION_EVENT = 'av:fork-session';
export interface ForkTarget { id: string; name: string; cwd: string; model?: string; permissionMode?: string }
export const askFork = (s: ForkTarget) => window.dispatchEvent(new CustomEvent<ForkTarget>(FORK_SESSION_EVENT, { detail: { id: s.id, name: s.name, cwd: s.cwd, ...(s.model ? { model: s.model } : {}), ...(s.permissionMode ? { permissionMode: s.permissionMode } : {}) } }));
