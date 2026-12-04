import { api } from './api';

/** One entry of the message box's / list: a Claude Code command or a skill. */
export interface SlashItem { name: string; desc: string; kind: 'command' | 'skill' }

/** Claude Code's own commands that make sense in a chat, with a short line each (the list Claude Code reports wins) */
const BUILTIN: [string, string][] = [
  ['compact', 'Summarize the conversation to free context'],
  ['context', 'Show what fills the context window'],
  ['cost', 'Token use and cost of this session'],
  ['init', 'Write a CLAUDE.md for this project'],
  ['review', 'Review a pull request'],
  ['security-review', 'Security review of the pending changes'],
  ['pr-comments', 'Get the comments of a pull request'],
  ['release-notes', 'What changed in Claude Code'],
  ['todos', 'List the current to-do items'],
];
const DESC = new Map(BUILTIN);

const item = (name: string, skills: Set<string>): SlashItem => {
  const skill = name.includes(':') || skills.has(name);
  return { name, desc: DESC.get(name) ?? (skill ? 'Skill' : 'Command'), kind: skill && !DESC.has(name) ? 'skill' : 'command' };
};

/** what / offers: the names Claude Code reported at the start of a chat, or (none yet) the built-ins and your skills */
export function slashItems(cli: string[], skills: string[]): SlashItem[] {
  const sk = new Set(skills);
  if (cli.length) return cli.map(n => item(n, sk));
  const names = [...BUILTIN.map(b => b[0]), ...skills.filter(s => !DESC.has(s))];
  return names.map(n => item(n, sk));
}

/** the entries for what is typed: null unless the message is a bare /word; names starting with it first,
 *  then a skill whose own name (after plugin:) starts with it, then the rest that contain it */
export function slashMatch(text: string, items: SlashItem[]): SlashItem[] | null {
  const m = /^\/(\S*)$/.exec(text);
  if (!m) return null;
  const q = m[1].toLowerCase();
  const rank = (i: SlashItem) => { const n = i.name.toLowerCase(); return n.startsWith(q) ? 0 : (n.split(':').pop() ?? '').startsWith(q) ? 1 : n.includes(q) ? 2 : 3; };
  return items.map(i => [rank(i), i] as const).filter(([r]) => r < 3).sort((a, b) => a[0] - b[0]).map(([, i]) => i);
}

/** the list for the message box: Claude Code's names (from the last chat's start) and your skills */
export async function loadSlashCommands(): Promise<SlashItem[]> {
  const [c, tk] = await Promise.all([
    api.get<{ names?: string[] }>('/api/chat/commands').catch(() => ({ names: [] as string[] })),
    api.get<{ skillsAvailable?: string[] }>('/api/toolkit?days=30').catch(() => ({ skillsAvailable: [] as string[] })),
  ]);
  return slashItems(c.names ?? [], tk.skillsAvailable ?? []);
}
