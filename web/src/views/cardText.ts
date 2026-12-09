import type { LiveAgent, LiveSession } from '@av/shared';
import { actionLabel, plural } from '../format';
import { currentPhase } from '../workflows';

/** Short, human card text: what kind of work an agent is doing ("Bash · git diff", "Edit · Usage.tsx"), never a full
 *  path or command line — the full text stays in the tooltip and the side panel. */
/** tools whose target is a file path (reads too, unlike the edit list in @av/shared) */
const PATH_TOOLS = new Set(['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'NotebookRead']);
/** commands whose first argument is the part worth reading: git diff, npm run, docker compose … */
const SUB = new Set(['git', 'npm', 'npx', 'pnpm', 'yarn', 'bun', 'docker', 'kubectl', 'gh', 'cargo', 'go', 'pip', 'pip3', 'brew', 'make', 'helm', 'terraform', 'gcloud', 'aws', 'uv', 'deno', 'node', 'claude']);
const SKIP = /^(cd|pushd|popd|export|set|source|\.|true)$/;
const base = (p: string) => p.replace(/[/\\]+$/, '').split(/[/\\]/).pop() || p;
const clip = (t: string, n = 28) => { const ch = Array.from(t); return ch.length > n ? `${ch.slice(0, n - 1).join('')}…` : t; }; // by characters: never half an emoji

/** The gist of a shell command: its program (+ subcommand or one short plain argument). */
export function bashGist(cmd: string): string {
  const parts = cmd.split('\n')[0].split(/&&|\|\||;|\|/).map(p => p.trim()).filter(Boolean);
  for (const p of parts) {
    const words = p.split(/\s+/).map(w => w.replace(/^['"]|['"]$/g, ''));
    // VAR=$(cmd …): the command inside is what runs
    const sub = /^[A-Za-z_][A-Za-z0-9_]*=["']?\$\((.+)$/.exec(words[0] ?? '');
    if (sub) { words.splice(0, 1, ...sub[1].split(/\s+/)); words[words.length - 1] = words[words.length - 1].replace(/\)["']?$/, ''); }
    while (words.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]) || words[0] === 'sudo' || words[0] === 'env' || words[0] === 'time')) words.shift();
    const prog = base(words[0] ?? '');
    if (!prog || SKIP.test(prog)) continue;
    // for git / npm …: skip a short flag's value too (git -C dir diff, npm -w pkg run)
    const next = words.slice(1).find((w, i, r) => !w.startsWith('-') && !w.startsWith('<') && !(SUB.has(prog) && i > 0 && /^-[A-Za-z]$/.test(r[i - 1])));
    if (next && (SUB.has(prog) ? /^[a-z][\w:-]*$/.test(next) : /^[A-Za-z0-9][\w.-]{0,11}$/.test(next) && !/[/,]/.test(next))) return `${prog} ${next}`;
    return prog;
  }
  return '';
}

export function shortAction(a: { tool: string; target?: string }): string {
  if (a.tool === 'SubagentHandback' || a.tool.startsWith('mcp__')) return actionLabel(a);
  const t = (a.target ?? '').trim();
  if (!t) return a.tool;
  if (PATH_TOOLS.has(a.tool)) return `${a.tool} · ${clip(base(t), 32)}`;
  if (a.tool === 'Bash') { const g = bashGist(t); return g ? `Bash · ${clip(g)}` : 'Bash'; }
  if (a.tool === 'WebFetch') { try { return `WebFetch · ${new URL(t).host}`; } catch { /* not a URL: fall through */ } }
  const first = t.split('\n')[0].replace(/(?<=^|[\s'"=(:])(?:~|\.{1,2})?(?:\/[^\s'"/]+)+\/?/g, m => base(m)); // only a path that starts a word
  return `${a.tool} · ${clip(first, 30)}`;
}

/** Tools by which the main agent hands work to sub-agents (after one of these it is waiting for them). */
const DELEGATE = new Set(['Agent', 'Task', 'SendMessage', 'TaskOutput', 'Workflow']);
type Last = { tool: string; target?: string; ts: number };
/** The "now" line: the main agent's own state — its action, or "Waiting for N sub-agents" (or its Workflow run) when it only waits for them. */
/** The sub-agents an agent only waits for: still at work, and its own last step was handing work to them (or came before they started). */
export function waitedFor(busy: LiveAgent[], last?: Last): LiveAgent[] {
  return busy.length && (!last || DELEGATE.has(last.tool) || last.ts < Math.max(...busy.map(a => a.startedAt))) ? busy : [];
}
const atWork = (a: LiveAgent) => a.status === 'running' || a.status === 'waiting';
/** "Waiting for N sub-agents" for a sub-agent whose own sub-agents still run, else null. */
export function agentWaitText(s: LiveSession, a: LiveAgent): string | null {
  const w = waitedFor(s.agents.filter(c => c.parentId === a.id && c.id !== a.id && atWork(c)), a.last);
  return w.length ? `Waiting for ${plural(w.length, 'sub-agent')}` : null;
}
export function mainNow(s: LiveSession): { text: string; last?: Last; full?: string } {
  const main = s.agents.find(a => a.id === 'main');
  const ml = main?.last;
  const busy = waitedFor(s.agents.filter(a => a.id !== 'main' && atWork(a)), ml);
  if (busy.length) {
    const at = ml?.ts ?? Math.max(...busy.map(a => a.startedAt));
    // a Workflow run's agents are not on the graph (the run's chip and panel show them): the card names the run instead
    const plain = busy.filter(a => !a.workflowRun);
    if (plain.length) return { text: `Waiting for ${plural(plain.length, 'sub-agent')}`, last: { tool: 'Agent', ts: at } };
    const run = s.workflows?.find(r => r.id === busy[0].workflowRun);
    const phase = run && currentPhase(run);
    return { text: `Workflow ${run?.name ?? 'run'}${phase ? ` · ${phase.title}` : ''}`, last: { tool: 'Workflow', ts: at } };
  }
  const last = ml ?? nowAgent(s)?.last;
  return last ? { text: shortAction(last), last, full: actionLabel(last) } : { text: '' };
}

type Acted = LiveAgent & { last: NonNullable<LiveAgent['last']> };
const byNewest = (a: Acted, b: Acted) => b.last.ts - a.last.ts;
/** Whose action the card's "now" line falls back to (when the main agent has none of its own): the newest of the agents still at work (main counts always);
 *  a finished sub-agent's last step (its hand-back) only when nothing else ever acted. */
export function nowAgent(s: LiveSession): Acted | undefined {
  const acted = s.agents.filter((a): a is Acted => !!a.last);
  const open = acted.filter(a => a.id === 'main' || a.status !== 'done');
  return (open.length ? open : acted).sort(byNewest)[0];
}
