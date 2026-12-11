import { describe, it, expect } from 'vitest';
import type { LiveAgent, LiveSession } from '@av/shared';
import { bashGist, shortAction, mainNow, nowAgent } from './cardText';

describe('shortAction — a card says what kind of work, never a full path or command', () => {
  it('a slash inside a word is no path: a cron step and "and/or" stay as they are; a real path still shrinks', () => {
    expect(shortAction({ tool: 'CronCreate', target: '*/10 * * * *' })).toBe('CronCreate · */10 * * * *');
    expect(shortAction({ tool: 'Note', target: 'this and/or that' })).toBe('Note · this and/or that');
    expect(shortAction({ tool: 'Note', target: 'see /Users/me/proj/file.ts' })).toBe('Note · see file.ts');
  });
  it('a cut line never ends in half an emoji', () => {
    const t = shortAction({ tool: 'WebSearch', target: 'x'.repeat(28) + '😀😀 more words here' });
    expect(/[\uD800-\uDBFF]…$/.test(t)).toBe(false);
  });
  it('file tools show the file name only', () => {
    expect(shortAction({ tool: 'Edit', target: '/Users/me/repo/web/src/screens/Usage.tsx' })).toBe('Edit · Usage.tsx');
    expect(shortAction({ tool: 'Read', target: 'notes.md' })).toBe('Read · notes.md');
  });
  it('Bash shows the command (and its subcommand for git / npm / docker …), not cd, env or paths', () => {
    expect(shortAction({ tool: 'Bash', target: 'cd /Users/alex/repo && git diff --stat web/src/App.tsx' })).toBe('Bash · git diff');
    expect(shortAction({ tool: 'Bash', target: 'FOO=1 npm -w shared run build' })).toBe('Bash · npm run');
    expect(shortAction({ tool: 'Bash', target: '/usr/bin/python3 - <<\'EOF\'\nprint(1)\nEOF' })).toBe('Bash · python3');
    expect(shortAction({ tool: 'Bash', target: 'sleep 20; echo after' })).toBe('Bash · sleep 20');
    expect(shortAction({ tool: 'Bash' })).toBe('Bash');
  });
  it('MCP tools and hand-backs read as words, other tools keep a short first line with paths cut to names', () => {
    expect(shortAction({ tool: 'mcp__plugin_atlassian_atlassian__getJiraIssue', target: 'DS-1' })).toBe('Atlassian · Get Jira issue');
    expect(shortAction({ tool: 'SubagentHandback', target: '## report' })).toBe('handed back');
    expect(shortAction({ tool: 'Grep', target: 'alertWait in /Users/me/repo/web/src' })).toBe('Grep · alertWait in src');
    expect(shortAction({ tool: 'WebFetch', target: 'https://docs.example.com/a/b?c=1' })).toBe('WebFetch · docs.example.com');
    expect(shortAction({ tool: 'Agent', target: 'a really long description of a task that goes on and on' }).length).toBeLessThanOrEqual(40);
  });
  it('a search names what it looks for (quoted, with spaces), cut on the card', () => {
    expect(bashGist('cd ~/repo/backend && grep -n "at: new Date(l.created)" src/k8s/deploys.ts; grep -n x y')).toBe('grep at: new Date(l.created)');
    expect(bashGist("rg -n 'siblingsOf\\b' src")).toBe('rg siblingsOf\\b');
    expect(bashGist('grep -rn TODO src')).toBe('grep TODO');
    expect(bashGist('find . -name "*.ts"')).toBe('find .');
  });
  it('escaped quotes, flags that take a value, -- and a quoted $( are read like the shell does', () => {
    expect(bashGist('grep "foo\\"bar" src && npm test')).toBe('grep foo"bar');
    expect(bashGist('grep -rn --include "*.ts" useEffect src')).toBe('grep useEffect');
    expect(bashGist('grep -- -v file')).toBe('grep -v');
    expect(bashGist('grep -f pats.txt f')).toBe('grep');
    expect(bashGist("X='$(git status)' && npm run build")).toBe('npm run');
    expect(bashGist("rg '$HOME' src")).toBe('rg $HOME');
  });
  it('a comment line or a line continuation never hides the command', () => {
    expect(bashGist('# list the routes\nnpm run routes')).toBe('npm run');
    expect(bashGist('cd /x && \\\n  sort calls.log | uniq -c')).toBe('sort calls.log');
  });
  it('bashGist skips sudo and leading env assignments', () => {
    expect(bashGist('sudo docker compose up -d')).toBe('docker compose');
    expect(bashGist('A=1 B=2 make test')).toBe('make test');
  });
});

const NOW = Date.now();
const ag = (id: string, p: Partial<LiveAgent> = {}): LiveAgent => ({ id, parentId: id === 'main' ? null : 'main', type: 'general-purpose', description: id, task: '', status: 'running', startedAt: NOW - 60_000, tokens: 0, toolCalls: 0, children: 0, ...p });
const ses = (agents: LiveAgent[]): LiveSession => ({ id: 'S', name: 'S', cwd: '/w', branch: '', source: 'cli', status: 'running', startedAt: NOW - 600_000, lastEventAt: NOW, tokens: 0, costUsd: 0, agents });

describe('mainNow — the "now" line is the main agent\'s own state', () => {
  it('main handed work to sub-agents and waits: says so instead of copying a sub-agent\'s action', () => {
    const s = ses([ag('main', { last: { tool: 'Agent', target: 'QA', ts: NOW - 30_000 } }), ag('A', { last: { tool: 'Bash', target: 'ls', ts: NOW } }), ag('B'), ag('C', { status: 'done' })]);
    expect(mainNow(s).text).toBe('Waiting for 2 sub-agents');
  });
  it('main waits for its Workflow run: names the run and its phase (its agents are not on the graph); other sub-agents are counted alone', () => {
    const run = { id: 'wf_1', name: 'release-audit', status: 'running' as const, startedAt: NOW - 600_000, agents: 3, agentsDone: 1, tokens: 0, toolCalls: 0,
      phases: [{ title: 'Find', total: 1, done: 1, running: 0 }, { title: 'Verify', total: 2, done: 0, running: 2 }] };
    const wf = (id: string) => ag(id, { type: 'workflow', workflowRun: 'wf_1', workflowPhase: 'Verify' });
    const s = { ...ses([ag('main', { last: { tool: 'Workflow', target: 'release-audit', ts: NOW - 500_000 } }), wf('v1'), wf('v2')]), workflows: [run] };
    expect(mainNow(s).text).toBe('Workflow release-audit · Verify');
    const mixed = { ...s, agents: [...s.agents, ag('X', { startedAt: NOW - 30_000 })] };
    expect(mainNow(mixed).text).toBe('Waiting for 1 sub-agent');
  });
  it('main acting itself: its own action, short', () => {
    const s = ses([ag('main', { last: { tool: 'Edit', target: '/a/b/Usage.tsx', ts: NOW } }), ag('A', { startedAt: NOW - 90_000, last: { tool: 'Bash', target: 'ls', ts: NOW } })]);
    expect(mainNow(s).text).toBe('Edit · Usage.tsx');
    expect(mainNow(s).last?.tool).toBe('Edit');
  });
});

describe('nowAgent — whose action a card falls back to', () => {
  it('the newest of the agents still at work, not a finished sub-agent\'s newer hand-back', () => {
    const s = ses([ag('main'), ag('Busy', { last: { tool: 'Read', target: 'a.ts', ts: NOW - 5000 } }), ag('Done', { status: 'done', last: { tool: 'SubagentHandback', target: 'report', ts: NOW } })]);
    expect(nowAgent(s)?.id).toBe('Busy');
  });
  it('a hand-back only when nothing else ever acted: it reads "handed back", not the report', () => {
    const s = { ...ses([ag('main'), ag('Reviewer', { status: 'done', endedAt: NOW - 1000, last: { tool: 'SubagentHandback', target: '## Final report: all good', ts: NOW - 1000 } })]), status: 'idle' as const };
    expect(nowAgent(s)?.id).toBe('Reviewer');
    expect(mainNow(s).text).toBe('handed back');
  });
});

describe('bashGist: a command in an assignment or $(…)', () => {
  it('TOK=$(curl -s …) reads as curl, not its flag', async () => {
    const { bashGist } = await import('./cardText');
    expect(bashGist('cd /x && TOK=$(curl -s -H "a: b" http://h/api) && echo $TOK')).toBe('curl');
    expect(bashGist('X=$(git rev-parse HEAD)')).toBe('git rev-parse');
    expect(bashGist('echo "$(date)"')).toBe('echo');
  });
});
