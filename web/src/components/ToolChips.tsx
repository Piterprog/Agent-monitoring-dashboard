const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
/** MCP server ids → names people recognise: plugin_atlassian_atlassian → Atlassian, claude_ai_Google_Drive → Google Drive (claude.ai). */
export const prettyMcp = (n: string): string => {
  let m = /^claude_ai_(.+)$/.exec(n);
  if (m) return `${m[1].replace(/_/g, ' ')} (claude.ai)`;
  m = /^plugin_([^_]+)_(.+)$/.exec(n);
  if (m) return m[1] === m[2] || m[1].replace(/-mcp$/, '') === m[2] ? cap(m[2].replace(/_/g, ' ')) : `${cap(m[2].replace(/_/g, ' '))} (${m[1]})`; // chrome-devtools-mcp / chrome-devtools: one name
  return n;
};

/** Skill ids → one display name everywhere: 'frontend-design:frontend-design' → 'frontend-design', 'superpowers:brainstorming' → 'superpowers · brainstorming'. */
export const prettySkill = (n: string): string => {
  const i = n.indexOf(':');
  if (i < 0) return n;
  const plugin = n.slice(0, i), skill = n.slice(i + 1);
  return plugin === skill ? skill : `${plugin} · ${skill}`;
};

export function ToolChips({ skills = [], mcp = [], max = 3, full = false }: { skills?: string[]; mcp?: string[]; max?: number; full?: boolean }) {
  // a skill named like an MCP server (claude-in-chrome) is one tool to people: show the MCP chip only, mention the skill
  const same = (sk: string) => { const n = sk.split(':').pop()!; return mcp.some(m => m === n || prettyMcp(m) === n); };
  const both = new Set(skills.filter(same).map(sk => sk.split(':').pop()!));
  const all = [...skills.filter(sk => !same(sk)).map(n => ({ k: 'skill' as const, n })), ...mcp.map(n => ({ k: 'mcp' as const, n }))];
  if (!all.length) return null;
  const shown = all.slice(0, max), rest = all.slice(max);
  const label = (c: { k: 'skill' | 'mcp'; n: string }) => c.k === 'skill' ? `Skill ${prettySkill(c.n)}` : `MCP ${prettyMcp(c.n)}`;
  // the tooltip also keeps the raw server id when the readable name differs (that is what settings and logs show)
  const tip = (c: { k: 'skill' | 'mcp'; n: string }) => (c.k === 'mcp' && prettyMcp(c.n) !== c.n ? `${label(c)} — ${c.n}` : label(c))
    + (c.k === 'mcp' && (both.has(c.n) || both.has(prettyMcp(c.n))) ? ' · also used as a skill' : '');
  // the short skill name, unless two plugins' skills share it (design:x and design-skills:x): then plugin · skill
  const short = (n: string) => n.split(':').pop()!;
  const clash = (n: string) => skills.filter(o => short(o) === short(n)).length > 1;
  const text = (c: { k: 'skill' | 'mcp'; n: string }) => (c.k === 'mcp' ? prettyMcp(c.n) : full || clash(c.n) ? prettySkill(c.n) : short(c.n));
  return (
    <span className={`tchips ${full ? 'full' : ''}`}>
      {shown.map(c => <span key={c.k + c.n} className={`tchip ${c.k}`} aria-label={label(c)} title={tip(c)}>{c.k === 'skill' ? '✦' : '⏚'} {text(c)}</span>)}
      {rest.length > 0 && <span className="tchip more" title={rest.map(tip).join('\n')} aria-label={`${rest.length} more: ${rest.map(label).join(', ')}`}>+{rest.length}</span>}
    </span>
  );
}
