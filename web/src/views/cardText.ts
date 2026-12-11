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

/** search programs: their pattern is what the card names (grep -n "foo bar" src → grep foo bar) */
const SEARCH = new Set(['grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'git-grep']);
/** a search's flags that take a value of their own (-A 3, -m 1, --glob '*.ts') */
const VALUE_FLAG = /^-(?:[ABCmgtT]|-(?:max-count|glob|iglob|type|type-not|after-context|before-context|context|include|exclude|exclude-dir))$/;

/** The command's first real line (continuations joined, comments left out), split into its commands at && || ; | and each into
 *  its words — quotes respected (a quoted pattern stays one word, a | inside quotes is no pipe), quote marks dropped. */
function commands(cmd: string): string[][] {
  const line = cmd.replace(/\\\r?\n/g, ' ').split('\n').map(l => l.trim()).find(l => l && !l.startsWith('#')) ?? '';
  const out: string[][] = []; let words: string[] = [], w = '', q = '', has = false;
  const word = () => { if (has) words.push(w); w = ''; has = false; };
  const cut = () => { word(); if (words.length) out.push(words); words = []; };
  for (let k = 0; k < line.length; k++) {
    const c = line[k];
    // a backslash keeps the next character (not inside single quotes); a $( inside single quotes runs nothing, so it is marked
    if (c === '\\' && q !== "'" && k + 1 < line.length) { w += line[++k]; has = true; continue; }
    if (q) { if (c === q) q = ''; else w += q === "'" && c === '$' ? '\u200b$' : c; continue; }
    if (c === '"' || c === "'") { q = c; has = true; continue; }
    if (c === '#' && !has) break; // a comment to the end of the line
    if (c === ';' || c === '|' || (c === '&' && line[k + 1] === '&')) { cut(); if (line[k + 1] === c) k++; continue; }
    if (/\s/.test(c)) { word(); continue; }
    w += c; has = true;
  }
  cut();
  return out;
}

/** The gist of a shell command: its program (+ subcommand, a search's pattern, or one short plain argument). */
export function bashGist(cmd: string): string {
  for (const words of commands(cmd)) {
    // VAR=$(cmd …): the command inside is what runs
    const sub = /^[A-Za-z_][A-Za-z0-9_]*=\$\((.+)$/.exec(words[0] ?? '');
    if (sub) { words.splice(0, 1, ...sub[1].split(/\s+/)); words[words.length - 1] = words[words.length - 1].replace(/\)$/, ''); }
    for (let i = 0; i < words.length; i++) words[i] = words[i].replace(/\u200b/g, ''); // the mark has done its job
    while (words.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]) || words[0] === 'sudo' || words[0] === 'env' || words[0] === 'time')) words.shift();
    const prog = base(words[0] ?? '');
    if (!prog || SKIP.test(prog)) continue;
    if (SEARCH.has(prog) || prog === 'find') {
      const args = words.slice(1);
      for (let k = 0; k < args.length; k++) {
        const a = args[k];
        if (a === '-e' || a === '--regexp' || a === '--') return args[k + 1] ? `${prog} ${args[k + 1]}` : prog;
        if (a === '-f' || a === '--file') return prog; // the patterns are in a file
        if (a.startsWith('-')) { if (prog !== 'find' && VALUE_FLAG.test(a)) k++; continue; }
        return `${prog} ${a}`;
      }
      return prog;
    }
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
