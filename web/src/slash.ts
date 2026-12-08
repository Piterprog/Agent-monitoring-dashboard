import { api } from './api';

/** One entry of the message box's / list: a Claude Code command or a skill. */
export interface SlashItem { name: string; desc: string; kind: 'command' | 'skill' }

/** Claude Code's own commands that run in a chat (not terminal-only ones), with a short line each; the list Claude Code reports wins */
const BUILTIN: [string, string][] = [
  ['compact', 'Summarize the conversation to free context'],
  ['context', 'Show what fills the context window'],
  ['usage', 'Plan limits, token use and cost (also /cost)'],
  ['model', 'Switch the model of this session'],
  ['effort', 'Set how hard Claude thinks'],
  ['init', 'Write a CLAUDE.md for this project'],
  ['security-review', 'Security review of the pending changes'],
  ['mcp', 'MCP servers and their status'],
  ['rename', 'Rename this session'],
  ['recap', 'Sum up what happened in this session'],
  ['insights', 'A report on how you use Claude Code'],
  ['clear', 'Start a new conversation in this folder (opens New session)'],
  ['export', 'Save this conversation as a text file'],
  ['fork', 'Copy this conversation into a new session (a terminal command)'],
]
const DESC = new Map(BUILTIN);
const LOCAL = ['clear', 'export', 'fork'];

/** the first sentence of a skill's description, short enough for one line */
const first = (d: string) => { const t = d.trim(); const m = /^(.+?[.!?])(\s|$)/.exec(t); return (m ? m[1] : t).slice(0, 160); };

const own = (n: string) => n.slice(n.lastIndexOf(':') + 1);

const item = (name: string, isSkill: (n: string) => boolean, info: Record<string, string>): SlashItem => {
  const mine = DESC.get(name);
  return { name, desc: mine ?? (info[name] ? first(info[name]) : ''), kind: !mine && isSkill(name) ? 'skill' : 'command' };
};

/** what / offers: the names Claude Code reported at the start of a chat, or (none yet) the built-ins and your skills.
 *  Claude Code's own commands come first, in a useful order; then skills (and your commands) by their own name */
export function slashItems(cli: string[], skills: string[], info: Record<string, string> = {}): SlashItem[] {
  // /clear, /export and /fork are done by the dashboard itself (localCommands.ts): offered even when Claude Code's list leaves them out
  const names = new Set(cli.length ? [...cli, ...LOCAL] : [...BUILTIN.map(b => b[0]), ...skills]);
  // a skill is plugin:name or one of your skills; any other name Claude Code reports is one of its commands (/config)
  const sk = new Set(skills), isSkill = (n: string) => n.includes(':') || sk.has(n) || n in info;
  const byName = (a: string, b: string) => own(a).localeCompare(own(b)) || a.localeCompare(b);
  const known = BUILTIN.map(b => b[0]).filter(n => names.has(n));
  const rest = [...names].filter(n => !DESC.has(n));
  return [...known, ...rest.filter(n => !isSkill(n)).sort(byName), ...rest.filter(isSkill).sort(byName)].map(n => item(n, isSkill, info));
}

/** the entries for what is typed: null unless the message is a bare /word. Like Claude Code, a letter narrows it:
 *  names that start with it first, then a skill whose own name (after plugin:) does; only when nothing starts with it,
 *  names that contain it (from 3 letters) */
export function slashMatch(text: string, items: SlashItem[]): SlashItem[] | null {
  const m = /^\/(\S*)$/.exec(text);
  if (!m) return null;
  const q = m[1].toLowerCase();
  const lower = items.map(i => [i.name.toLowerCase(), i] as const);
  const starts = [...lower.filter(([n]) => n.startsWith(q)), ...lower.filter(([n]) => !n.startsWith(q) && own(n).startsWith(q))].map(([, i]) => i);
  const found = starts.length || q.length < 3 ? starts : lower.filter(([n]) => n.includes(q)).map(([, i]) => i);
  // the groups stay: commands, then skills
  return [...found.filter(i => i.kind === 'command'), ...found.filter(i => i.kind === 'skill')];
}

/** the list for the message box: Claude Code's names (from the last chat's start) and your skills */
export async function loadSlashCommands(): Promise<SlashItem[]> {
  const [c, tk] = await Promise.all([
    api.get<{ names?: string[] }>('/api/chat/commands').catch(() => ({ names: [] as string[] })),
    api.get<{ skillsAvailable?: string[]; skillInfo?: Record<string, string> }>('/api/toolkit?days=30').catch(() => ({ skillsAvailable: [] as string[], skillInfo: {} })),
  ]);
  return slashItems(c.names ?? [], tk.skillsAvailable ?? [], tk.skillInfo ?? {});
}
