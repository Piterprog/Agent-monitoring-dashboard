/** The front matter of Claude Code's Markdown definitions (agents, skills, commands, output styles): read and set simple
 *  `key: value` lines, keeping every other line as it is. Anything fancier (a block, a list) is edited as text. */
const OPEN = /^---\r?\n/;
const KEY = /^([A-Za-z][\w-]*):(.*)$/;

export function splitDoc(text: string): { fm: string[] | null; body: string; broken: boolean } {
  if (!OPEN.test(text)) return { fm: null, body: text, broken: false };
  const rest = text.replace(OPEN, '');
  const m = /(^|\n)---[ \t]*(\r?\n|$)/.exec(rest);
  if (!m) return { fm: null, body: text, broken: true };
  const head = rest.slice(0, m.index);
  return { fm: head ? head.split(/\r?\n/) : [], body: rest.slice(m.index + m[0].length), broken: false };
}
const unquote = (v: string) => {
  const t = v.trim();
  if (/^"(.*)"$/.test(t)) { try { return JSON.parse(t) as string; } catch { return t.slice(1, -1); } }
  if (/^'(.*)'$/.test(t)) return t.slice(1, -1).replace(/''/g, "'");
  return t;
};
export function fieldOf(text: string, key: string): string | undefined {
  const { fm } = splitDoc(text);
  for (const l of fm ?? []) { const m = KEY.exec(l); if (m && m[1] === key) return unquote(m[2]!); }
  return undefined;
}
/** plain YAML when it would read back as the same string; else a double-quoted (JSON) string */
const yaml = (v: string) => (/^[^\s"'#&*!|>%@`[{\-?:,][^#]*$/.test(v) && !/:\s|:$/.test(v) && v === v.trim() ? v : JSON.stringify(v));
const join = (fm: string[], body: string) => (fm.length ? `---\n${fm.join('\n')}\n---\n${body}` : body);

export function withField(text: string, key: string, value: string): string {
  const { fm, body } = splitDoc(text);
  const lines = [...(fm ?? [])];
  const i = lines.findIndex(l => KEY.exec(l)?.[1] === key);
  if (!value.trim()) { if (i >= 0) lines.splice(i, 1); }
  else if (i >= 0) lines[i] = `${key}: ${yaml(value)}`; // not trimmed: the form writes on every key, spaces included
  else lines.push(`${key}: ${yaml(value)}`);
  return join(lines, body);
}
export function withBody(text: string, body: string): string {
  const { fm } = splitDoc(text);
  return fm ? join(fm, body) : body;
}
/** true when each of these keys is absent or one plain line (so the form can edit it without losing anything) */
export function simpleFields(text: string, keys: string[]): boolean {
  const { fm, broken } = splitDoc(text);
  if (broken) return false;
  const l = fm ?? [];
  for (let i = 0; i < l.length; i++) {
    const m = KEY.exec(l[i]!);
    if (!m || !keys.includes(m[1]!)) continue;
    const v = m[2]!.trim();
    const list = m[1] === 'argument-hint' ? false : /^[[{]/.test(v); // argument-hint: [message] is a hint
    if (!v || /^[|>]/.test(v) || list || /^\s/.test(l[i + 1] ?? '')) return false;
  }
  return true;
}
