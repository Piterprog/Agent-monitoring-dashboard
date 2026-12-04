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
 *  names that start with it first, then a part of a name (after : - _) that does; from 3 letters also a name that contains it */
export function slashMatch(text: string, items: SlashItem[]): SlashItem[] | null {
  const m = /^\/(\S*)$/.exec(text);
  if (!m) return null;
  const q = m[1].toLowerCase();
  const rank = (i: SlashItem) => {
    const n = i.name.toLowerCase();
    if (n.startsWith(q)) return 0;
    for (let k = 0; k < n.length; k++) if (/[:\-_]/.test(n[k]) && n.startsWith(q, k + 1)) return 1;
    return q.length >= 3 && n.includes(q) ? 2 : 3;
  };
  return items.map(i => [rank(i), i] as const).filter(([r]) => r < 3).sort((a, b) => a[0] - b[0]).map(([, i]) => i);
}

/** the list for the message box: Claude Code's names (from the last chat's start) and your skills */
export async function loadSlashCommands(): Promise<SlashItem[]> {
  const [c, tk] = await Promise.all([
    api.get<{ names?: string[] }>('/api/chat/commands').catch(() => ({ names: [] as string[] })),
    api.get<{ skillsAvailable?: string[]; skillInfo?: Record<string, string> }>('/api/toolkit?days=30').catch(() => ({ skillsAvailable: [] as string[], skillInfo: {} })),
  ]);
  return slashItems(c.names ?? [], tk.skillsAvailable ?? [], tk.skillInfo ?? {});
}
