import type { ChatFolder, ChatFolderColor, ChatFolders } from '@av/shared';
import { noteBgChat } from './bgChats';
import type { HooksFile, HookChange } from './components/ClaudeHooks';
import type { AvEvent, ClaudeCodeNews, LibraryReport, LiveSnapshot, Profile, SessionSummary, Settings, LiveAgent, UpdateStatus } from '@av/shared';

/** A refused request: the message is the server's own reason (or "HTTP 502"), the status and parsed body stay on it. */
export class HttpError extends Error {
  constructor(message: string, readonly status: number, readonly body: Record<string, unknown> | null = null) { super(message); this.name = 'HttpError'; }
}
async function j<T>(url: string, init?: RequestInit): Promise<T> {
  // content-type only with a body: Fastify rejects an empty JSON body (DELETE without body)
  const r = await fetch(url, { ...init, headers: { ...(init?.body !== undefined ? { 'content-type': 'application/json' } : {}), ...(init?.headers ?? {}) } });
  if (!r.ok) {
    let o: Record<string, unknown> | null = null;
    try { o = JSON.parse(await r.text()) as Record<string, unknown>; } catch { /* not JSON: a proxy page, an empty body */ }
    throw new HttpError(typeof o?.error === 'string' && o.error ? o.error : `HTTP ${r.status}`, r.status, o);
  }
  return r.json() as Promise<T>;
}
/** like j, but a refusal rejects with the server's own reason (shown as is) */
async function cfgJ<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, headers: init?.body !== undefined ? { 'content-type': 'application/json' } : {} });
  const o = await r.json().catch(() => ({})) as T & { error?: string };
  if (!r.ok) throw new Error(o.error ?? `HTTP ${r.status}`);
  return o;
}
import type { CCFile as ClaudeSettingsFile } from './screens/ClaudeConfig';
import type { MemDoc, MemFile } from './components/ClaudeMemory';
import type { McpAdd, McpServer } from './components/ClaudeMcp';
import type { PluginActionResult, PluginData } from './components/ClaudePlugins';
import type { DefDoc, DefItem, DefType } from './components/ClaudeDefs';
const qs = (o: Record<string, unknown>) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)])).toString();

export const api = {
  getProfile: () => j<Profile | null>('/api/profile'),
  setProfile: (name: string) => j<Profile>('/api/profile', { method: 'POST', body: JSON.stringify({ name }) }),
  getSettings: () => j<Settings>('/api/settings'),
  updateSettings: (p: Partial<Settings>) => j<Settings>('/api/settings', { method: 'PATCH', body: JSON.stringify(p) }),
  live: () => j<LiveSnapshot>('/api/live'),
  events: (q: { sessionId?: string; agentId?: string; kind?: string; q?: string; before?: number; beforeId?: string; limit?: number }) => j<AvEvent[]>('/api/events?' + qs(q)),
  sessions: (q: { from?: number; to?: number; cwd?: string; branch?: string; limit?: number } = {}) => j<SessionSummary[]>('/api/sessions?' + qs(q)),
  session: (id: string) => j<{ summary: SessionSummary; agents: LiveAgent[] }>(`/api/sessions/${encodeURIComponent(id)}`),
  // smart tips: the user's choices (each POST pushes a fresh snapshot)
  /** the pop-up claim: true only for the first tab to ask (the server answers first: false to the rest) */
  tipClaim: (key: string) => j<{ ok: true; first?: boolean }>(`/api/tips/${encodeURIComponent(key)}/shown`, { method: 'POST' }).then(r => r.first === true),
  tipAct: (key: string, action: 'dismiss' | 'snooze' | 'acted' | 'shown') => j<{ ok: true }>(`/api/tips/${encodeURIComponent(key)}/${action}`, { method: 'POST' }).then(() => undefined),
  tipMute: (rule: string, on = true) => j<{ ok: true }>(`/api/tips/rules/${encodeURIComponent(rule)}/${on ? 'mute' : 'unmute'}`, { method: 'POST' }).then(() => undefined),
  tipLibrary: () => j<LibraryReport>('/api/tips/library'),
  claudeCodeNews: () => j<ClaudeCodeNews>('/api/update/claude-code'),
  tipsMuted: () => j<{ rules: { rule: string; title: string }[] }>('/api/tips/muted').then(r => r.rules),
  tipsPicked: () => j<{ picked: { rule: string; subject: string; at: number; text: string }[] }>('/api/tips/picked').then(r => r.picked),
  limitWarningShown: (key: string) => j<{ ok: true }>(`/api/limits/warnings/${encodeURIComponent(key)}/shown`, { method: 'POST' }).then(() => undefined).catch(() => undefined),
  // the Chats screen's folders (dashboard DB only)
  chatFolders: () => j<ChatFolders>('/api/chat-folders'),
  addChatFolder: (name: string, color: ChatFolderColor) => j<ChatFolder>('/api/chat-folders', { method: 'POST', body: JSON.stringify({ name, color }) }),
  updateChatFolder: (id: string, p: Partial<Pick<ChatFolder, 'name' | 'color'>>) => j<ChatFolder>(`/api/chat-folders/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(p) }),
  removeChatFolder: (id: string) => j<{ ok: true }>(`/api/chat-folders/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  /** Rename: Claude Code's own session name (the chat helper appends what /rename writes); rejects with the reason */
  renameSession: async (sessionId: string, name: string): Promise<void> => {
    const r = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/rename`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
    if (!r.ok) { const e = await r.json().catch(() => ({})) as { error?: string; fix?: string }; throw new UpdateError(e.error ?? `HTTP ${r.status}`, e.fix); }
  },
  setProjectColor: (cwd: string, color: ChatFolderColor | null) => j<{ ok: true }>('/api/chat-folders/project-color', { method: 'PUT', body: JSON.stringify({ cwd, color }) }),
  moveToChatFolder: (sessionId: string, folderId: string | null) => j<{ ok: true }>(`/api/chat-folders/items/${encodeURIComponent(sessionId)}`, { method: 'PUT', body: JSON.stringify({ folderId }) }),
  /** archived sessions (Sessions → Archived), and undoing an archive */
  archived: () => j<{ id: string; name: string; cwd: string; branch: string; lastEventAt: number; archivedAt: number }[]>('/api/sessions/archived'),
  restoreSession: (id: string) => j<{ ok: true }>(`/api/sessions/${encodeURIComponent(id)}/restore`, { method: 'POST' }).then(() => undefined),
  /** Claude Code → Settings: its own settings.json (user / project / local), through the chat helper; rejects with the reason */
  claudeSettings: (s: { scope: string; cwd?: string }) => cfgJ<ClaudeSettingsFile>(`/api/claude/settings?${qs(s)}`),
  claudeHooks: (s: { scope: string; cwd?: string }) => cfgJ<HooksFile>(`/api/claude/hooks?${qs(s)}`),
  writeClaudeHooks: (b: { scope: string; cwd?: string; hash: string; change: HookChange }) => cfgJ<HooksFile>('/api/claude/hooks', { method: 'POST', body: JSON.stringify(b) }),
  writeClaudeSettings: (b: { scope: string; cwd?: string; hash: string; set: Record<string, unknown> }) => cfgJ<ClaudeSettingsFile>('/api/claude/settings', { method: 'POST', body: JSON.stringify(b) }),
  /** Claude Code → Memory: CLAUDE.md files, rules and auto memory (yours, and one project's) */
  claudeMemory: (cwd?: string) => cfgJ<{ files: MemFile[]; ruleDirs: { user: string; project?: string } }>(`/api/claude/memory?${qs({ cwd })}`),
  claudeMemoryFile: (path: string, cwd?: string) => cfgJ<MemDoc>(`/api/claude/memory/file?${qs({ path, cwd })}`),
  writeClaudeMemoryFile: (b: { path: string; cwd?: string; hash: string; text: string }) => cfgJ<MemDoc>('/api/claude/memory/file', { method: 'POST', body: JSON.stringify(b) }),
  /** Claude Code → MCP: its servers (env / header names only); add and remove through claude mcp */
  claudeMcp: (cwd?: string) => cfgJ<{ servers: McpServer[] }>(`/api/claude/mcp?${qs({ cwd })}`).then(r => r.servers),
  addClaudeMcp: (b: McpAdd) => cfgJ<{ ok: true }>('/api/claude/mcp', { method: 'POST', body: JSON.stringify(b) }).then(() => undefined),
  claudePlugins: (cwd?: string) => cfgJ<PluginData>(`/api/claude/plugins?${qs({ cwd })}`).then(r => ({ installed: r.installed ?? [], available: r.available ?? [], marketplaces: r.marketplaces ?? [] })),
  /** a plugin that installs by running a command answers 409 needsAccept: that is a question for you, not an error */
  claudePluginAction: async (b: { action: string; id: string; scope: string; cwd?: string; acceptCommand?: string }): Promise<PluginActionResult> => {
    const r = await fetch('/api/claude/plugins', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
    const o = await r.json().catch(() => ({})) as { error?: string; needsAccept?: { command: string; sha256: string } };
    if (o.needsAccept) return { needsAccept: o.needsAccept };
    if (!r.ok) throw new Error(o.error ?? `HTTP ${r.status}`);
    return { ok: true };
  },
  claudeMarketplace: (b: { action: string; source?: string; name?: string }) => cfgJ<{ ok: true }>('/api/claude/marketplaces', { method: 'POST', body: JSON.stringify(b) }).then(() => undefined),
  claudeDefs: (cwd?: string) => cfgJ<{ items: DefItem[]; dirs: Record<DefType, { user: string; project?: string }> }>(`/api/claude/defs?${qs({ cwd })}`),
  claudeDef: (path: string, cwd?: string) => cfgJ<DefDoc>(`/api/claude/defs/file?${qs({ path, cwd })}`),
  writeClaudeDef: (b: { path: string; cwd?: string; hash: string; text: string }) => cfgJ<DefDoc>('/api/claude/defs/file', { method: 'POST', body: JSON.stringify(b) }),
  deleteClaudeDef: (b: { path: string; cwd?: string; hash: string }) => cfgJ<{ ok: true }>('/api/claude/defs/delete', { method: 'POST', body: JSON.stringify(b) }).then(() => undefined),
  removeClaudeMcp: (b: { scope: string; name: string; cwd?: string }) => cfgJ<{ ok: true }>('/api/claude/mcp/remove', { method: 'POST', body: JSON.stringify(b) }).then(() => undefined),
  removeSession: (id: string) => j<{ ok: true }>(`/api/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }).then(() => undefined),
  chatStatus: () => j<{ available: true; running?: string[]; outdated?: boolean; approvals?: boolean; /** a run would be a Claude Code background session */ background?: boolean; /** scheduled tasks can be stopped from here */ stops?: boolean } | { available: false; reason: string }>('/api/chat/status'),
  chat: async (b: { sessionId: string; message: string; model: string; mode: 'ask' | 'edits' | 'auto' | 'plan'; effort?: string; images?: { mediaType: string; data: string }[] }, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> => {
    // as Claude Code's own background session (it then shows in claude agents and /resume); pictures go the chat way
    const r = await fetch('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...b, ...(b.images?.length ? {} : { background: true }) }), signal });
    if (!r.ok || !r.body) { const e = await r.json().catch(() => ({})) as { error?: string }; throw new Error(e.error ?? `HTTP ${r.status}`); }
    return r.body;
  },
  /** start Claude Code in a folder of yours (through the chat helper); the answer is the new session's id */
  newSession: async (b: { cwd: string; message: string; model: string; mode: 'ask' | 'edits' | 'auto' | 'plan'; effort?: string; trust?: boolean; name?: string; remote?: boolean }): Promise<{ sessionId?: string; shortId?: string; dashboardOnly?: string }> => {
    // a real Claude Code background session; trusting a folder for the dashboard only (Start here only) runs it from here
    const r = await fetch('/api/sessions/new', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...b, ...(b.trust ? {} : { background: true }) }) });
    if (!r.ok) { const e = await r.json().catch(() => ({})) as { error?: string }; throw new Error(e.error ?? `HTTP ${r.status}`); }
    // shortId: Claude Code had not listed it yet (the card is found by the start of its id)
    const o = await r.json() as { sessionId?: string; shortId?: string; background?: boolean; dashboardOnly?: string };
    if (o.background && o.sessionId) noteBgChat(o.sessionId); // the Chats button counts it as running from here while it works
    return o;
  },
  /** Fork: a new Claude Code background session from the conversation so far; or, when the dashboard cannot run it as one,
   *  the reason and what to run in a terminal. Rejects with any other reason. */
  forkSession: async (id: string, b: { message: string; model: string; mode: 'ask' | 'edits' | 'auto' | 'plan'; effort?: string; name?: string }): Promise<import('./components/ForkSession').ForkResult> => {
    const r = await fetch(`/api/sessions/${encodeURIComponent(id)}/fork`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
    const o = await r.json().catch(() => ({})) as { error?: string; sessionId?: string; terminal?: boolean; resume?: string; cwd?: string };
    if (r.ok && typeof o.sessionId === 'string') { noteBgChat(o.sessionId); return { sessionId: o.sessionId }; }
    if (r.status === 409 && o.terminal && o.resume && o.cwd) return { error: o.error ?? 'The dashboard cannot fork it here.', terminal: { resume: o.resume, cwd: o.cwd } };
    throw new Error(o.error ?? `HTTP ${r.status}`);
  },
  /** Remote Control: continue the session connected to claude.ai (its link then comes with the card) */
  /** cloud sessions started here (claude --cloud) */
  cloudSessions: () => j<{ sessions: import('@av/shared').CloudSession[] }>('/api/cloud').then(r => r.sessions),
  startCloud: (b: { cwd: string; task: string; model: string }) => j<import('@av/shared').CloudSession>('/api/cloud', { method: 'POST', body: JSON.stringify(b) }),
  cloudSend: (id: string, message: string) => j<{ ok: true }>(`/api/cloud/${encodeURIComponent(id)}/message`, { method: 'POST', body: JSON.stringify({ message }) }),
  cloudRemove: (id: string) => j<{ ok: true }>(`/api/cloud/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  remoteSession: async (id: string, b: { takeOver?: boolean }): Promise<import('./components/RemoteControl').RemoteResult> => {
    const r = await fetch(`/api/sessions/${encodeURIComponent(id)}/remote`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
    const o = await r.json().catch(() => ({})) as { error?: string; sessionId?: string; already?: boolean; terminal?: boolean };
    if (r.ok && typeof o.sessionId === 'string') return { sessionId: o.sessionId, ...(o.already ? { already: true } : {}) };
    if (r.status === 409) return { error: o.error ?? 'The dashboard cannot connect it here.', ...(o.terminal ? { terminal: true } : {}) };
    throw new Error(o.error ?? `HTTP ${r.status}`);
  },
  /** New session's folder browser (through the chat helper); rejects with the helper's reason */
  browseFolders: async (path?: string) => {
    const r = await fetch('/api/folders' + (path ? `?path=${encodeURIComponent(path)}` : ''));
    const j = await r.json().catch(() => ({})) as { error?: string };
    if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
    return j as import('./components/NewSession').FolderList;
  },
  folders: () => j<{ folders: { cwd: string; name: string; lastUsed: number; sessions: number }[] }>('/api/sessions/folders').then(r => r.folders),
  /** Allow / Deny a terminal session's permission prompt (the hook holds it for the dashboard); rejects with the reason */
  answerPrompt: async (sessionId: string, id: string, allow: boolean, answers?: string[]): Promise<void> => {
    const r = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/permission`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, allow, ...(answers ? { answers } : {}) }) });
    if (!r.ok) { const e = await r.json().catch(() => ({})) as { error?: string }; throw new Error(e.error ?? `HTTP ${r.status}`); }
  },
  /** a tip's Add rule: one allow rule into ~/.claude/settings.json (the chat helper writes it); rejects with the reason */
  addAllowRule: async (rule: string): Promise<{ added: boolean }> => {
    const r = await fetch('/api/settings/allow-rule', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rule }) });
    const j = await r.json().catch(() => ({})) as { error?: string; added?: boolean };
    if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
    return { added: j.added !== false };
  },
  /** Stop session: Ctrl+C for a session open in a terminal / the background (the chat helper signals that process); rejects with the reason */
  stopSession: async (sessionId: string): Promise<void> => {
    const r = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/stop`, { method: 'POST' });
    if (!r.ok) { const e = await r.json().catch(() => ({})) as { error?: string }; throw new Error(e.error ?? `HTTP ${r.status}`); }
  },
  /** Claude Code itself, through the chat helper: its version, `claude update`, `claude respawn` (each rejects with the reason) */
  claudeVersion: async (): Promise<string> => {
    const r = await fetch('/api/claude/version', { method: 'POST' });
    const o = await r.json().catch(() => ({})) as { error?: string; version?: string };
    if (!r.ok || !o.version) throw new Error(o.error ?? `HTTP ${r.status}`);
    return o.version;
  },
  claudeUpdate: async (): Promise<{ ok: boolean; output: string; version?: string }> => {
    const r = await fetch('/api/claude/update', { method: 'POST' });
    const o = await r.json().catch(() => ({})) as { error?: string; ok?: boolean; output?: string; version?: string };
    if (!r.ok) throw new Error(o.error ?? `HTTP ${r.status}`);
    return { ok: o.ok === true, output: o.output ?? '', ...(o.version ? { version: o.version } : {}) };
  },
  respawnSession: async (sessionId: string): Promise<void> => {
    const r = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/respawn`, { method: 'POST' });
    if (!r.ok) { const e = await r.json().catch(() => ({})) as { error?: string }; throw new Error(e.error ?? `HTTP ${r.status}`); }
  },
  /** stop a scheduled task at its next run (the chat helper keeps it for the hook); rejects with the reason */
  stopSchedule: async (sessionId: string, taskId: string): Promise<void> => {
    const r = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/schedules/${encodeURIComponent(taskId)}/stop`, { method: 'POST' });
    if (!r.ok) { const e = await r.json().catch(() => ({})) as { error?: string }; throw new Error(e.error ?? `HTTP ${r.status}`); }
  },
  /** what git shows as uncommitted in a session's folder (the chat helper runs git); rejects with "<status> <body>" */
  gitChanges: (sessionId: string) => j<import('@av/shared').GitChangesResponse>(`/api/sessions/${encodeURIComponent(sessionId)}/git`, { method: 'POST' }),
  /** turn answering terminal prompts from the dashboard on or off (a file the chat helper keeps); rejects with the reason */
  setApprovals: async (on: boolean): Promise<void> => {
    const r = await fetch('/api/chat/approvals', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on }) });
    if (!r.ok) { const e = await r.json().catch(() => ({})) as { error?: string }; throw new Error(e.error ?? `HTTP ${r.status}`); }
  },
  chatStop: (sessionId: string) => j<{ stopped: boolean }>('/api/chat/stop', { method: 'POST', body: JSON.stringify({ sessionId }) }).catch(() => undefined),
  chatAnswer: (sessionId: string, requestId: string, allow: boolean, answers?: Record<string, string>) => j<{ ok: true }>('/api/chat/answer', { method: 'POST', body: JSON.stringify({ sessionId, requestId, allow, ...(answers ? { answers } : {}) }) }), // rejects with the reason: the chat shows it
  chatAttach: async (sessionId: string): Promise<ReadableStream<Uint8Array> | null> => {
    const r = await fetch(`/api/chat/attach/${encodeURIComponent(sessionId)}`);
    if (r.status === 404) return null;
    if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
    return r.body;
  },
  updateStatus: () => j<UpdateStatus>('/api/update'),
  checkUpdate: () => j<UpdateStatus>('/api/update/check', { method: 'POST' }),
  updateLog: () => j<{ lines: string[] }>('/api/update/log'),
  /** "Update now": resolves when the bridge started helper/update.sh, rejects with the reason it cannot */
  runUpdate: async (): Promise<void> => {
    const r = await fetch('/api/update/run', { method: 'POST' });
    if (!r.ok) { const e = await r.json().catch(() => ({})) as { error?: string }; throw new Error(e.error ?? `HTTP ${r.status}`); }
  },
  get: <T,>(url: string) => j<T>(url),
};
export type Api = typeof api;

/** "Update now" could not start: the reason, and the one command that fixes it on this system (a firewall rule on Linux,
 *  starting the chat helper), when there is one */
export class UpdateError extends Error {
  constructor(message: string, readonly fix?: string) { super(message); this.name = 'UpdateError'; }
}
