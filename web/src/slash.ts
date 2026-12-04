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
  ['clear', 'Start over with an empty context'],
]
const DESC = new Map(BUILTIN);

/** the first sentence of a skill's description, short enough for one line */
const first = (d: string) => { const t = d.trim(); const m = /^(.+?[.!?])(\s|$)/.exec(t); return (m ? m[1] : t).slice(0, 160); };

const item = (name: string, skills: Set<string>, info: Record<string, string>): SlashItem => {
  const skill = name.includes(':') || skills.has(name) || name in info;
  const own = DESC.get(name);
  return { name, desc: own ?? (info[name] ? first(info[name]) : skill ? 'Skill' : 'Command'), kind: skill && !own ? 'skill' : 'command' };
};

/** what / offers: the names Claude Code reported at the start of a chat, or (none yet) the built-ins and your skills */
export function slashItems(cli: string[], skills: string[], info: Record<string, string> = {}): SlashItem[] {
  const sk = new Set(skills);
  if (cli.length) return cli.map(n => item(n, sk, info));
  const names = [...BUILTIN.map(b => b[0]), ...skills.filter(s => !DESC.has(s))];
  return names.map(n => item(n, sk, info));
}

/** the entries for what is typed: null unless the message is a bare /word. Like Claude Code, a letter narrows it:
 *  names that start with it first, then a skill whose own name (after plugin:) does; only when nothing starts with it,
 *  names that contain it (from 3 letters) */
export function slashMatch(text: string, items: SlashItem[]): SlashItem[] | null {
  const m = /^\/(\S*)$/.exec(text);
  if (!m) return null;
  const q = m[1].toLowerCase();
  const own = (n: string) => n.slice(n.lastIndexOf(':') + 1);
  const lower = items.map(i => [i.name.toLowerCase(), i] as const);
  const starts = [...lower.filter(([n]) => n.startsWith(q)), ...lower.filter(([n]) => !n.startsWith(q) && own(n).startsWith(q))].map(([, i]) => i);
  if (starts.length || q.length < 3) return starts;
  return lower.filter(([n]) => n.includes(q)).map(([, i]) => i);
}

/** the list for the message box: Claude Code's names (from the last chat's start) and your skills */
export async function loadSlashCommands(): Promise<SlashItem[]> {
  const [c, tk] = await Promise.all([
    api.get<{ names?: string[] }>('/api/chat/commands').catch(() => ({ names: [] as string[] })),
    api.get<{ skillsAvailable?: string[]; skillInfo?: Record<string, string> }>('/api/toolkit?days=30').catch(() => ({ skillsAvailable: [] as string[], skillInfo: {} })),
  ]);
  return slashItems(c.names ?? [], tk.skillsAvailable ?? [], tk.skillInfo ?? {});
}
