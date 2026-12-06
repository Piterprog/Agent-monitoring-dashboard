import type { TipContext, TipHit } from '../context.js';

/** Claude Code's own skills (not the user's to remove). */
const BUILTIN = new Set(['init', 'review', 'security-review', 'simplify', 'loop', 'schedule', 'claude-api', 'update-config', 'keybindings-help',
  'fewer-permission-prompts', 'statusline', 'code-review', 'run', 'debug', 'compact', 'context', 'usage', 'skill-doctor', 'plugin-authoring', 'workflow-authoring']);
const pluginOf = (name: string) => name.split('@')[0]!;

/** Rules over the toolkit scan (MCP, hooks, skills, plugins). */
export function toolkitRules(c: TipContext): TipHit[] {
  const tk = c.toolkit;
  if (!tk) return [];
  const out: TipHit[] = [];
  for (const m of tk.mcp) {
    if (m.status !== 'failed' && m.status !== 'needs auth') continue;
    out.push({ rule: 'mcp-failing', subject: m.name, episode: m.status,
      why: m.status === 'failed' ? `The MCP server ${m.name} failed to connect${m.calls ? ` (it was used ${m.calls} times lately)` : ''}` : `The MCP server ${m.name} needs you to sign in again` });
  }
  const idle = tk.mcp.filter(m => m.status === 'connected' && m.calls === 0);
  if (idle.length >= 3) out.push({ rule: 'ctx-mcp-weight', subject: '*', episode: String(idle.length),
    why: `${idle.length} connected MCP servers were never used in 30 days (${idle.slice(0, 4).map(m => m.name).join(', ')}${idle.length > 4 ? '…' : ''}). Disable the ones you don't need in /mcp` });
  for (const h of tk.hooks) {
    if (h.fail >= 3 && h.fail / Math.max(1, h.n) >= 0.2) out.push({ rule: 'hook-failing', subject: h.name, episode: String(h.fail),
      why: hookWhy(h) });
  }
  const used = new Set(tk.skillsUsed.map(s => s.name));
  if (c.sessionCount >= 1 && !tk.plugins.length && !tk.skillsUsed.length) out.push({ rule: 'skills-none', subject: '*', episode: '0',
    why: 'No plugins installed and no skills used in 30 days. The official marketplace has ready-made skills, agents and language servers' });
  const own = tk.skillsAvailable.filter(n => !n.includes(':') && !BUILTIN.has(n) && !used.has(n));
  if (own.length >= 5) out.push({ rule: 'skills-unused', subject: '*', episode: String(own.length),
    why: `${own.length} of your skills were never used in 30 days (${own.slice(0, 4).join(', ')}${own.length > 4 ? '…' : ''}). Each description sits in every session's context; remove the ones you don't need, or give them a clearer when-to-use` });
  for (const p of tk.plugins) {
    if (!p.enabled || !p.installedAt || c.now - p.installedAt < 7 * 86_400_000) continue;
    const name = pluginOf(p.name), skills = tk.skillsAvailable.filter(n => n.startsWith(`${name}:`));
    if (skills.length && !skills.some(n => used.has(n))) out.push({ rule: 'skill-adopt', subject: name, episode: '0',
      why: `${name} is installed but none of its ${skills.length} skills were used in 30 days. Try /${skills[0]}, or ask Claude for the job it does` });
  }
  return out;
}

/** what waits for a hook of this event (hook names are "Event" or "Event:matcher") */
function waitsFor(name: string): string | null {
  const [ev, m] = name.split(':');
  if (ev === 'UserPromptSubmit') return 'every prompt';
  if (ev === 'PreToolUse' || ev === 'PostToolUse') return m && /^[\w-]+$/.test(m) ? `every ${m} call` : 'every tool call';
  if (ev === 'Stop' || ev === 'SubagentStop') return 'every turn end';
  if (ev === 'SessionStart') return 'every session start';
  return null;
}
function hookWhy(h: { name: string; n: number; fail: number; timedOut?: number; timeoutMs?: number; exitCode?: number; command?: string }): string {
  const who = `The ${h.name} hook${h.command ? ` ${h.command}` : ''}`;
  const timedOut = (h.timedOut ?? 0) * 2 >= h.fail;
  const how = timedOut ? `timed out${h.timeoutMs ? ` (${Math.round(h.timeoutMs / 1000)} s)` : ''}` : `failed${h.exitCode !== undefined ? ` (exit ${h.exitCode})` : ''}`;
  const w = waitsFor(h.name);
  return `${who} ${how} on ${h.fail} of ${h.n} runs lately${w ? `: ${w} waits for it` : ''}`;
}
