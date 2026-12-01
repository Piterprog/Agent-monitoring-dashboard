import { Icon } from './icons';
import { ago, humanizeTool } from '../format';
import { prettyMcp, prettySkill } from './ToolChips';

export interface Current { kind: 'tool' | 'mcp' | 'skill' | 'agent' | 'idle'; name: string; detail?: string }

export function currentOf(tool: string | undefined, target?: string): Current {
  if (!tool) return { kind: 'idle', name: 'Idle' };
  if (tool.startsWith('mcp__')) { const [, server, t] = tool.split('__'); return { kind: 'mcp', name: server, detail: t }; }
  if (tool === 'Skill') return { kind: 'skill', name: target ?? 'skill' };
  if (tool === 'Agent' || tool === 'Task') return { kind: 'agent', name: target ?? 'sub-agent' };
  if (tool === 'SubagentHandback') return { kind: 'tool', name: 'Handed back' }; // its target is the whole report: never shown here
  return { kind: 'tool', name: tool, ...(target ? { detail: target } : {}) };
}

const ICON: Record<string, string> = { Bash: 'term', Read: 'file', Glob: 'file', Edit: 'edit', Write: 'edit', NotebookEdit: 'edit', Grep: 'search', WebFetch: 'globe', WebSearch: 'globe' };
export function iconFor(c: Current): string {
  if (c.kind === 'mcp') return 'plug';
  if (c.kind === 'skill') return 'spark';
  if (c.kind === 'agent') return 'branch';
  if (c.kind === 'idle') return 'dot';
  return ICON[c.name] ?? 'dot';
}
export function describe(c: Current, ts?: number): string {
  const when = ts ? ` · ${ago(Date.now() - ts)} ago` : '';
  if (c.kind === 'mcp') return `MCP · ${prettyMcp(c.name)}${c.detail ? ' · ' + humanizeTool(c.detail) : ''}${when}`;
  if (c.kind === 'skill') return `Skill · ${prettySkill(c.name)}${when}`;
  if (c.kind === 'agent') return `Spawning agent · ${c.name}${when}`;
  if (c.kind === 'idle') return 'Idle';
  return `${c.name}${c.detail ? ' · ' + c.detail : ''}${when}`;
}

/** `focusable={false}` inside a card that is itself the button: one tab stop per card, the tooltip still shows on hover. */
export function ToolIcon({ tool, target, ts, live, focusable = true }: { tool?: string; target?: string; ts?: number; live?: boolean; focusable?: boolean }) {
  const c = currentOf(tool, target);
  const label = describe(c, ts);
  return <span className="toolico" tabIndex={focusable ? 0 : undefined} aria-label={label} data-tip={label}><Icon name={iconFor(c)} className={`tico ${live ? 'live' : ''}`} /></span>;
}
