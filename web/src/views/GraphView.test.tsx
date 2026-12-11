import { ringOffset } from '../motion/CtxRing';
import { NEW_SESSION_EVENT } from '../components/NewSession';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import type { LiveAgent, LiveSession } from '@av/shared';
import { GraphView, statusLine } from './GraphView';

const NOW = Date.now();
// the clock stands still at NOW: the cards read the real Date.now(), and a slow run drifted "50s" into "51s"
beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ['Date'] }); });
afterEach(() => { vi.useRealTimers(); });
const ag = (id: string, p: Partial<LiveAgent> = {}): LiveAgent => ({ id, parentId: id === 'main' ? null : 'main', type: 'general-purpose', description: id, task: '', status: 'running', startedAt: NOW - 11_000, tokens: 44_800, toolCalls: 2, children: 0, ...p });
const s: LiveSession = { id: 'S', name: 'S', cwd: '/w', branch: '', source: 'cli', status: 'running', startedAt: NOW - 60_000, lastEventAt: NOW, tokens: 1, costUsd: 0, agents: [ag('main', { type: 'main' }), ag('QA probe', { last: { tool: 'Bash', target: 'sleep 15', ts: NOW } })] };

describe('GraphView Workflow run tile', () => {
  const run = { id: 'wf_1', name: 'agent-monitor-full-qa', status: 'running' as const, startedAt: NOW - 50_000, phases: [{ title: 'Audit', total: 8, done: 3, running: 5 }, { title: 'Report', total: 0, done: 0, running: 0 }], agents: 8, agentsDone: 3, tokens: 863_783, toolCalls: 261 };
  const wf = (i: number) => ag(`w${i}`, { type: 'workflow', workflowRun: 'wf_1', workflowPhase: 'Audit', status: i < 3 ? 'done' : 'running' });
  const ses: LiveSession = { ...s, agents: [ag('main', { type: 'main' }), ...Array.from({ length: 8 }, (_, i) => wf(i))], workflows: [run] };
  it('a running run is one tile: its name, phase, progress and who runs; the status row has no chip for it', () => {
    const onSelect = vi.fn();
    const { container } = render(<GraphView sessions={[ses]} selected={null} onSelect={onSelect} events={[]} />);
    const tile = container.querySelector('.node.wftile')!;
    expect(tile.querySelector('.tnm')!.textContent).toBe('agent-monitor-full-qa');
    expect(tile.querySelector('.tl1 .ago')!.textContent).toBe('50s');
    expect(tile.querySelector('.tl2')!.textContent).toBe('1/2 Audit3/8 done · 5 running');
    expect(tile.querySelector('.wfbar i:not(.run)')!.getAttribute('style')).toContain('width: 37.5%');
    expect(tile.querySelector('.wfbar i.run')!.getAttribute('style')).toContain('width: 100%');
    expect(tile.getAttribute('aria-label')).toBe('Workflow agent-monitor-full-qa — phase 1 of 2 (Audit), 3 of 8 agents done, 5 running');
    expect(container.querySelector('.node.root .rwf')).toBeNull();
    fireEvent.click(tile);
    expect(onSelect).toHaveBeenCalledWith('S', 'main');
  });
  it('a finished run keeps its ✓ chip on the card and has no tile', () => {
    const { container } = render(<GraphView sessions={[{ ...ses, workflows: [{ ...run, status: 'completed', endedAt: NOW - 1000, agentsDone: 8 }] }]} selected={null} onSelect={() => {}} events={[]} />);
    expect(container.querySelector('.node.wftile')).toBeNull();
    expect(container.querySelector('.node.root .rwf')!.textContent).toBe('◇ agent-monitor-full-qa ✓');
  });
});

describe('GraphView sub-agent card', () => {
  it('time sits next to the current action; the bottom row has room for the full type', () => {
    const { container } = render(<GraphView sessions={[s]} selected={null} onSelect={() => {}} events={[]} />);
    const card = [...container.querySelectorAll('.node:not(.root)')].find(n => n.textContent!.includes('QA probe'))!;
    // every leaf sub-agent is a tile: time next to its task, its full type on the second line
    expect(card.classList.contains('agtile')).toBe(true);
    expect(card.querySelector('.tl1 .ago')!.textContent).toBe('11s');
    // the default type says nothing: the tile leaves it out (its tooltip still names it)
    expect(card.querySelector('.tl2 .tg')).toBeNull();
    expect(card.querySelector('.tl1')!.getAttribute('title')).toMatch(/^general-purpose · /);
  });
  it('a silent sub-agent: how long it is silent sits on the top line, the bottom one says only "no response" (the long line was cut to "no response · n…")', () => {
    const quiet: LiveSession = { ...s, agents: [ag('main', { type: 'main' }), ag('Q', { description: 'Map every route', status: 'stale', last: { tool: 'Grep', target: 'router', ts: NOW - 720_000 } })] };
    const { container } = render(<GraphView sessions={[quiet]} selected={null} onSelect={() => {}} events={[]} />);
    const tile = [...container.querySelectorAll('.node.agtile')].find(n => n.textContent!.includes('Map every route'))!;
    expect(tile.querySelector('.tl1 .ago')!.textContent).toBe('12m');
    expect(tile.querySelector('.tl1 .ago')!.getAttribute('title')).toBe('No events for 12m 0s');
    expect(tile.querySelector('.tl2 .prose')!.textContent).toBe('no response');
    expect(tile.getAttribute('aria-label')).toContain('no response · 12m');
  });
  it('a session card\'s badges sit in one group after the name, so they wrap together', () => {
    const { container } = render(<GraphView sessions={[{ ...s, name: 'Per-tenant rate limits', model: 'claude-opus-5-5', remoteUrl: 'https://claude.ai/code/session_01TestRemoteSession0000' }]} selected={null} onSelect={() => {}} events={[]} />);
    const t = container.querySelector('.node.root .t')!;
    expect([...t.children].map(e => e.className)).toEqual(['tnm', 'tbadges']);
    expect(t.querySelector('.tbadges .mbadge')).not.toBeNull();
  });
  it('a card with no badges has no empty badge group (an empty flex item after a wrapped title added a 6px row gap)', () => {
    const { container } = render(<GraphView sessions={[{ ...s, name: 'Per-tenant rate limits', model: undefined, agents: s.agents.map(a => ({ ...a, model: undefined })) }]} selected={null} onSelect={() => {}} events={[]} />);
    expect(container.querySelector('.node.root .t .tbadges')).toBeNull();
  });
  it('the session name has a tooltip only when the card cuts it (a full name needs none: Chrome drew it over the next card)', () => {
    const long = 'x'.repeat(80);
    const { container } = render(<GraphView sessions={[{ ...s, name: 'Short name' }, { ...s, id: 'L', name: long }]} selected={null} onSelect={() => {}} events={[]} />);
    const names = [...container.querySelectorAll('.node.root .t .tnm')];
    expect(names.find(n => n.textContent === 'Short name')!.hasAttribute('title')).toBe(false);
    expect(names.find(n => n.textContent!.endsWith('…'))!.getAttribute('title')).toBe(long);
  });
  it("a sub-agent tile names its own model (it may differ from the session's)", () => {
    const mixed: LiveSession = { ...s, model: 'claude-opus-5-5', agents: [ag('main', { type: 'main', model: 'claude-opus-5-5' }), ag('Scout', { type: 'Explore', model: 'claude-haiku-5-5' }), ag('NoModelYet')] };
    const { container } = render(<GraphView sessions={[mixed]} selected={null} onSelect={() => {}} events={[]} />);
    const tile = (name: string) => [...container.querySelectorAll('.node:not(.root)')].find(n => n.textContent!.includes(name))!;
    const b = tile('Scout').querySelector('.tl2 .mbadge')!;
    // the full name with its version, like every other model badge
    expect(b.textContent).toBe('Haiku 5.5');
    expect(b.getAttribute('title')).toMatch(/claude-haiku-5-5/);
    expect(b.classList.contains('m-haiku')).toBe(true);
    // before its first request a sub-agent has no model yet: no badge, not a guess
    expect(tile('NoModelYet').querySelector('.mbadge')).toBeNull();
  });
  it("a tile names its model even when it is the session's own (every level, every tile)", () => {
    const same: LiveSession = { ...s, model: 'claude-opus-5-5', agents: [ag('main', { type: 'main', model: 'claude-opus-5-5' }), ag('Twin', { model: 'claude-opus-5-5', last: { tool: 'Bash', target: 'npm test', ts: NOW } }), ag('Deep', { model: 'claude-opus-5-5', effort: 'high' })] };
    const { container } = render(<GraphView sessions={[same]} selected={null} onSelect={() => {}} events={[]} />);
    const tile = (name: string) => [...container.querySelectorAll('.node:not(.root)')].find(n => n.textContent!.includes(name))!;
    expect(tile('Twin').querySelector('.tl2 .mbadge')!.textContent).toBe('Opus 5.5');
    expect(tile('Twin').querySelector('.tl2 .prose')!.textContent).toMatch(/npm test/);
    // the same model with a different effort still says so
    expect(tile('Deep').querySelector('.tl2 .mbadge')!.textContent).toBe('Opus 5.5 · high');
  });
  it("the tile's model badge adds the effort when it is not the usual medium", () => {
    const mixed: LiveSession = { ...s, agents: [ag('main', { type: 'main' }), ag('Quick', { model: 'claude-haiku-5-5', effort: 'low' }), ag('Usual', { model: 'claude-opus-5-5', effort: 'medium' })] };
    const { container } = render(<GraphView sessions={[mixed]} selected={null} onSelect={() => {}} events={[]} />);
    const badge = (name: string) => [...container.querySelectorAll('.node:not(.root)')].find(n => n.textContent!.includes(name))!.querySelector('.tl2 .mbadge')!;
    expect(badge('Quick').textContent).toBe('Haiku 5.5 · low');
    expect(badge('Quick').getAttribute('title')).toMatch(/effort low/);
    expect(badge('Usual').textContent).toBe('Opus 5.5');
  });
  it('collapsing a session hides its running sub-agent but leaves a +1 button that brings it back', async () => {
    vi.useRealTimers(); // the leave animation counts real time
    const { container } = render(<GraphView sessions={[s]} selected={null} onSelect={() => {}} events={[]} />);
    fireEvent.click(container.querySelector('.collapse')!);
    await waitFor(() => expect(container.textContent).not.toContain('QA probe'), { timeout: process.env.CI ? 10_000 : 2000 });
    const btn = container.querySelector('.collapse')!;
    expect(btn.textContent).toContain('+1');
    fireEvent.click(btn);
    expect(container.textContent).toContain('QA probe');
  });
});


describe('GraphView cost', () => {
  it('the session cost says it is for the whole session, since its start', () => {
    const { container } = render(<GraphView sessions={[{ ...s, costUsd: 247.84, startedAt: Date.parse('2026-11-23T08:10:00') }]} selected={null} onSelect={() => {}} events={[]} />);
    const cost = [...container.querySelectorAll('.node.root .rk span')].find(x => x.textContent!.includes('$247.84'))!;
    expect(cost.textContent).toContain('Total');
    expect(cost.getAttribute('title')).toMatch(/since Nov 23( 2026)? .*not today/s);
  });
});

describe('GraphView session counts', () => {
  it('RUNNING counts what really runs (a quiet one is named in the tooltip); DONE counts every depth', () => {
    const tree: LiveSession = { ...s, agents: [
      ag('main', { type: 'main' }),
      ag('A', { status: 'running', children: 1 }),
      ag('B', { parentId: 'A', status: 'done' }),
      ag('C', { status: 'stale' }),
      ag('D', { status: 'done' }),
    ] };
    const { container } = render(<GraphView sessions={[tree]} selected={null} onSelect={() => {}} events={[]} />);
    const spans = [...container.querySelectorAll('.node.root .rk span')];
    const run = spans.find(x => x.querySelector('i')?.textContent === 'Running')!;
    const done = spans.find(x => x.querySelector('i')?.textContent === 'Done')!;
    expect(run.querySelector('b')!.textContent).toBe('1');
    expect(done.querySelector('b')!.textContent).toBe('2');
    expect(run.getAttribute('title')).toContain('1 running · 1 no response');
  });
});

describe('GraphView closed session counts', () => {
  it('a closed session never says its unfinished sub-agents are "running"', () => {
    const closed: LiveSession = { ...s, status: 'ended', agents: [ag('main', { type: 'main', status: 'ended' }), ag('A', { status: 'ended' }), ag('B', { status: 'done' })] };
    const { container } = render(<GraphView sessions={[closed]} selected={null} onSelect={() => {}} events={[]} />);
    const labels = [...container.querySelectorAll('.node.root .rk span i')].map(x => x.textContent);
    expect(labels).not.toContain('Running');
    const open = [...container.querySelectorAll('.node.root .rk span')].find(x => x.querySelector('i')?.textContent === 'Unfinished')!;
    expect(open.querySelector('b')!.textContent).toBe('1');
  });
});

describe('GraphView tile action', () => {
  it("a tile's current action has a tooltip with the whole line, and the type tag can shrink", () => {
    const t: LiveSession = { ...s, agents: [ag('main', { type: 'main' }), ag('Long', { model: 'claude-haiku-5-5', effort: 'high', last: { tool: 'Read', target: '/w/src/components/AgentDrawer.tsx', ts: NOW } })] };
    const { container } = render(<GraphView sessions={[t]} selected={null} onSelect={() => {}} events={[]} />);
    const tile = [...container.querySelectorAll('.node:not(.root)')].find(n => n.textContent!.includes('Long'))!;
    const prose = tile.querySelector('.tl2 .prose')!;
    // the tool's icon stands right before it: the line keeps only what it acts on; the tooltip has the whole line
    expect(prose.textContent).toBe('AgentDrawer.tsx');
    expect(prose.getAttribute('title')).toBe('Read · AgentDrawer.tsx');
    expect(tile.querySelector('.tl2 .tg')).toBeNull();
  });
});

describe('GraphView tile text', () => {
  it('a plugin agent type is named without its plugin; whole minutes after the first, like the card', () => {
    const t: LiveSession = { ...s, agents: [ag('main', { type: 'main' }), ag('Rev', { type: 'feature-dev:code-reviewer', startedAt: NOW - 241_000 })] };
    const { container } = render(<GraphView sessions={[t]} selected={null} onSelect={() => {}} events={[]} />);
    const tile = [...container.querySelectorAll('.node.agtile')].find(n => n.textContent!.includes('Rev'))!;
    expect(tile.querySelector('.tl2 .tg')!.textContent).toBe('code-reviewer');
    expect(tile.querySelector('.tl2 .tg')!.getAttribute('title')).toBe('Agent type: feature-dev:code-reviewer');
    expect(tile.querySelector('.tl1 .ago')!.textContent).toBe('4m');
  });
});

describe('GraphView running count', () => {
  it('"Running" counts only the sub-agents that really run; quiet ones stay in the tooltip', () => {
    const mixed: LiveSession = { ...s, agents: [ag('main', { type: 'main' }), ag('R'), ag('Q1', { status: 'stale' }), ag('Q2', { status: 'stale' })] };
    const { container } = render(<GraphView sessions={[mixed]} selected={null} onSelect={() => {}} events={[]} />);
    const run = [...container.querySelectorAll('.node.root .rk span')].find(x => x.querySelector('i')?.textContent === 'Running')!;
    expect(run.querySelector('b')!.textContent).toBe('1');
    expect(run.getAttribute('title')).toMatch(/2 no response/);
  });
});

describe('GraphView closed card statusline', () => {
  it("a Closed card does not keep the statusline's live chips (cache, effort) from when it ran", () => {
    const closed: LiveSession = { ...s, status: 'ended', statusline: { ts: NOW - 60_000, effort: 'high', cache: { warm: false, expiresAt: null, hitRatio: null } }, agents: [ag('main', { type: 'main', status: 'ended' })] };
    const { container } = render(<GraphView sessions={[closed]} selected={null} onSelect={() => {}} events={[]} />);
    expect(container.querySelector('.node.root .slb')).toBeNull();
    const open: LiveSession = { ...closed, status: 'running', agents: [ag('main', { type: 'main' })] };
    const { container: c2 } = render(<GraphView sessions={[open]} selected={null} onSelect={() => {}} events={[]} />);
    expect(c2.querySelector('.node.root .slb')).not.toBeNull();
  });
});

describe('GraphView folder label', () => {
  it('shows the folder with ~ for the home folder', () => {
    const { container } = render(<GraphView sessions={[{ ...s, cwd: '/Users/alex/work/platform-ops/web-app' }]} selected={null} onSelect={() => {}} events={[]} />);
    expect(container.querySelector('.sesslabel bdi')!.textContent).toBe('~/work/platform-ops/web-app');
  });
  it('+ starts a new session in that folder', () => {
    const got: string[] = [];
    const h = (e: Event) => got.push((e as CustomEvent<{ cwd: string }>).detail.cwd);
    window.addEventListener(NEW_SESSION_EVENT, h);
    render(<GraphView sessions={[{ ...s, cwd: '/Users/alex/work/web-app' }]} selected={null} onSelect={() => {}} events={[]} />);
    fireEvent.click(screen.getByRole('button', { name: 'New session in ~/work/web-app' }));
    window.removeEventListener(NEW_SESSION_EVENT, h);
    expect(got).toEqual(['/Users/alex/work/web-app']);
  });
});

describe('statusLine (sub-agent cards)', () => {
  const node = (a: LiveAgent) => ({ id: 'x', kind: 'agent' as const, sessionId: 'S', agent: a, root: false, x: 0, y: 0, w: 0, h: 0 });
  it('uses the same words as the session card: "no response", and "unfinished" once the session closed', () => {
    expect(statusLine({ ...s, lastEventAt: NOW - 720_000 }, node(ag('A', { status: 'stale', last: { tool: 'Bash', ts: NOW - 720_000 } })), NOW)).toBe('no response · 12m');
    expect(statusLine({ ...s, status: 'ended', lastEventAt: NOW - 300_000 }, node(ag('A', { status: 'ended' })), NOW)).toBe('unfinished · session closed 5m 0s ago');
  });
  it('an agent that only waits for its own sub-agents says so, like the session card', () => {
    const parent = ag('P', { status: 'running', last: { tool: 'Agent', target: 'Nested probe', ts: NOW - 10_000 } });
    const kid = ag('C', { parentId: 'P', status: 'running', startedAt: NOW - 10_000, last: { tool: 'Bash', target: 'wc -l', ts: NOW } });
    const withKid = { ...s, agents: [ag('main', { type: 'main' }), parent, kid] };
    expect(statusLine(withKid, node(parent), NOW)).toBe('Waiting for 1 sub-agent');
    // once the child is done, the parent's own last step shows again
    const doneKid = { ...withKid, agents: [withKid.agents[0], parent, { ...kid, status: 'done' as const }] };
    expect(statusLine(doneKid, node(parent), NOW)).not.toMatch(/Waiting/);
  });
  it('a done agent keeps the minutes of an hour-long run', () => {
    expect(statusLine(s, node(ag('A', { status: 'done', startedAt: NOW - 119 * 60_000, endedAt: NOW })), NOW)).toBe('✓ done in 1h 59m');
  });
  it('a running agent names an MCP tool in words, and a hand-back as "handed back"', () => {
    expect(statusLine(s, node(ag('A', { status: 'running', last: { tool: 'mcp__plugin_atlassian_atlassian__getJiraIssue', target: 'DS-1', ts: NOW } })), NOW)).toBe('Atlassian · Get Jira issue');
    expect(statusLine(s, node(ag('A', { status: 'running', last: { tool: 'SubagentHandback', target: '## report', ts: NOW } })), NOW)).toBe('handed back');
  });
});

describe('GraphView sub-agent of a closed session', () => {
  it('has no ticking "running for" timer', () => {
    const closed: LiveSession = { ...s, status: 'ended', agents: [ag('main', { type: 'main', status: 'ended' }), ag('A', { status: 'ended' })] };
    const { container } = render(<GraphView sessions={[closed]} selected={null} onSelect={() => {}} events={[]} />);
    // a closed session starts folded (+1); unfolded, its unfinished sub-agent has no timer
    expect(container.querySelectorAll('.node:not(.root)')).toHaveLength(0);
    fireEvent.click(container.querySelector('.collapse')!);
    const card = [...container.querySelectorAll('.node:not(.root)')].find(n => n.textContent!.includes('unfinished'))!;
    expect(card.querySelector('.s .ago')).toBeNull();
  });
});

describe('GraphView context', () => {
  const ctxCell = (c: HTMLElement) => c.querySelector('.node.root .rctx')!;
  it('a full context is red and says so under the bar; the tooltip says /compact', () => {
    const { container } = render(<GraphView sessions={[{ ...s, contextPct: 97.4, contextLevel: 'full', contextLeftPct: 0 }]} selected={null} onSelect={() => {}} events={[]} />);
    expect(ctxCell(container).textContent).toBe('97%Ctx full');
    expect(ctxCell(container).classList.contains('full')).toBe(true);
    expect(ctxCell(container).getAttribute('title')).toMatch(/Context full · \/compact/);
  });
  it('a low context is amber', () => {
    const { container } = render(<GraphView sessions={[{ ...s, contextPct: 88, contextLevel: 'low', contextLeftPct: 8 }]} selected={null} onSelect={() => {}} events={[]} />);
    expect(ctxCell(container).textContent).toBe('8%Context left'); // Claude Code's own number: % until auto-compact
    expect(ctxCell(container).classList.contains('low')).toBe(true);
  });
  it('right after a compaction: "compacted · 2m ago" instead of the old %', () => {
    const { container } = render(<GraphView sessions={[{ ...s, status: 'idle', compaction: { at: Date.now() - 125_000, trigger: 'manual', pending: true } }]} selected={null} onSelect={() => {}} events={[]} />);
    expect(ctxCell(container).textContent).toBe('2m agoCompacted');
    expect(ctxCell(container).getAttribute('title')).toMatch(/compacted with \/compact/i);
    expect(ctxCell(container).querySelector('.rc')).toBeNull(); // no spinning ring any more
    expect(ctxCell(container).querySelector('.cload:not(.run)')).not.toBeNull(); // done: a still, full bar
  });
  it('while compacting (or busy right after it, before the new size is known) the context cell is a running loading bar', () => {
    const { container } = render(<GraphView sessions={[{ ...s, compacting: true, contextPct: 90, contextLeftPct: 2 } as never]} selected={null} onSelect={() => {}} events={[]} />);
    expect(ctxCell(container).textContent).toBe('Compacting');
    expect(ctxCell(container).querySelector('.cload.run')).not.toBeNull();
    const { container: c2 } = render(<GraphView sessions={[{ ...s, status: 'running', compaction: { at: Date.now(), trigger: 'auto', pending: true } } as never]} selected={null} onSelect={() => {}} events={[]} />);
    expect(ctxCell(c2).querySelector('.cload.run')).not.toBeNull();
  });
});

import { CostVisibleContext, PerTokenContext } from '../plan';
describe('GraphView $ follows the plan', () => {
  const cost = (c: HTMLElement) => [...c.querySelectorAll('.node.root .rk span')].find(x => x.textContent!.includes('$247.84'))!;
  it('on a plan the tooltip says API-equivalent', () => {
    const { container } = render(<GraphView sessions={[{ ...s, costUsd: 247.84 }]} selected={null} onSelect={() => {}} events={[]} />);
    expect(cost(container).getAttribute('title')).toMatch(/API-equivalent/);
  });
  it('with an API key the tooltip says real spend, not API-equivalent', () => {
    const { container } = render(<PerTokenContext.Provider value={true}><GraphView sessions={[{ ...s, costUsd: 247.84 }]} selected={null} onSelect={() => {}} events={[]} /></PerTokenContext.Provider>);
    expect(cost(container).getAttribute('title')).toMatch(/real spend/);
    expect(cost(container).getAttribute('title')).not.toMatch(/API-equivalent/);
    expect(cost(container).textContent).toContain('Total');
  });
  it('$ hidden (a plan without showCost): no $ stat, tokens stay', () => {
    const { container } = render(<CostVisibleContext.Provider value={false}><GraphView sessions={[{ ...s, costUsd: 247.84 }]} selected={null} onSelect={() => {}} events={[]} /></CostVisibleContext.Provider>);
    expect(container.querySelector('.node.root .rk')!.textContent).not.toContain('$');
    expect(container.querySelector('.node.root .rk')!.textContent).not.toContain('Total');
    expect(container.querySelector('.node.root .rk')!.textContent).toContain('Tokens');
  });
});

describe('GraphView — keyboard and screen readers', () => {
  const tree: LiveSession = { ...s, name: 'Fix login', agents: [ag('main', { type: 'main' }), ag('A', { description: 'Explore auth' })] };
  it('Enter on the fold button folds the card; it does not open the panel', () => {
    let opened = 0;
    const { container } = render(<GraphView sessions={[tree]} selected={null} onSelect={() => { opened++; }} events={[]} />);
    const btn = container.querySelector<HTMLButtonElement>('.collapse')!;
    btn.focus();
    fireEvent.keyDown(btn, { key: 'Enter' });
    expect(opened).toBe(0);
    // Enter on the card itself opens the panel
    fireEvent.keyDown(container.querySelector('.node.root')!, { key: 'Enter' });
    expect(opened).toBe(1);
  });
  it('the fold button names the card it folds and how many sub-agents', () => {
    const { container } = render(<GraphView sessions={[tree]} selected={null} onSelect={() => {}} events={[]} />);
    expect(container.querySelector('.collapse')!.getAttribute('aria-label')).toBe('Hide 1 sub-agent of Fix login');
  });
  it('the fold button\'s name starts with the words it shows (voice control: "click Hide")', () => {
    const { container } = render(<GraphView sessions={[tree]} selected={null} onSelect={() => {}} events={[]} />);
    const b = container.querySelector('.collapse')!;
    const shown = (b.firstChild?.textContent ?? '').trim();
    expect(b.getAttribute('aria-label')!.startsWith(shown)).toBe(true);
  });
  it('a card reads its human state, not the raw status', () => {
    const idle: LiveSession = { ...tree, status: 'idle', statusSince: NOW - 60_000, agents: [ag('main', { type: 'main', status: 'idle' })] };
    const { container } = render(<GraphView sessions={[idle]} selected={null} onSelect={() => {}} events={[]} />);
    expect(container.querySelector('.node.root')!.getAttribute('aria-label')).toMatch(/^Fix login — Completed · 1m/);
  });
  it('focus goes back to the card when its panel closes', () => {
    const { container, rerender } = render(<GraphView sessions={[tree]} selected="S/main" onSelect={() => {}} events={[]} />);
    (document.activeElement as HTMLElement | null)?.blur();
    rerender(<GraphView sessions={[tree]} selected={null} onSelect={() => {}} events={[]} />);
    expect(document.activeElement).toBe(container.querySelector('.node.root'));
  });
});

describe('GraphView — honest sub-agent counts', () => {
  it('open sub-agents that are not running (no response) are "unfinished", not "running"', () => {
    const quiet: LiveSession = { ...s, status: 'idle', statusSince: NOW - 60_000, agents: [ag('main', { type: 'main', status: 'idle' }), ag('A', { status: 'stale' })] };
    const { container } = render(<GraphView sessions={[quiet]} selected={null} onSelect={() => {}} events={[]} />);
    const labels = [...container.querySelectorAll('.node.root .rk span i')].map(x => x.textContent);
    expect(labels).toContain('Unfinished');
    expect(labels).not.toContain('Running');
  });
  it('a sub-agent held by a permission prompt says so, timed from when the session started waiting', () => {
    const node = (a: LiveAgent) => ({ id: 'x', kind: 'agent' as const, sessionId: 'S', agent: a, root: false, x: 0, y: 0, w: 0, h: 0 });
    const w: LiveSession = { ...s, status: 'waiting', statusSince: NOW - 90_000, lastEventAt: NOW - 30 * 60_000 };
    expect(statusLine(w, node(ag('A', { status: 'waiting' })), NOW)).toBe('⏸ Approval needed · 1m');
  });
});

describe('GraphView motion', () => {
  it('a session card has the live trace across its top, its state, and the context ring', () => {
    const { container } = render(<GraphView sessions={[{ ...s, contextPct: 40 }]} selected={null} onSelect={() => {}} events={[{ id: 'e', ts: Date.now() - 1000, sessionId: 'S', agentId: 'main', kind: 'tool_call' }]} />);
    const card = container.querySelector('.node.root')!;
    expect(card.querySelector('.trace')!.getAttribute('aria-label')).toBe('1 action in the last 3 min');
    expect(card.querySelector('.trace')!.classList.contains('m-live')).toBe(true);
    expect(card.getAttribute('data-state')).toBe('working');
    expect(card.classList.contains('m-card')).toBe(true);
    expect(card.querySelector('.rctx .ring svg')).toBeTruthy();
    expect(card.querySelector('.cbar2')).toBeNull();
    expect(container.querySelector('.node:not(.root) .trace')).toBeNull(); // sub-agent cards stay compact
  });
  it('switching into Needs input marks the card as entered once; first sight does not', () => {
    const { container, rerender } = render(<GraphView sessions={[s]} selected={null} onSelect={() => {}} events={[]} />);
    expect(container.querySelector('.node.root')!.hasAttribute('data-enter')).toBe(false);
    rerender(<GraphView sessions={[{ ...s, status: 'waiting' }]} selected={null} onSelect={() => {}} events={[]} />);
    expect(container.querySelector('.node.root')!.getAttribute('data-enter')).toBe('approval');
  });
  it('a sub-agent that starts later spawns in and its connector draws itself; the first ones do not', () => {
    const { container, rerender } = render(<GraphView sessions={[s]} selected={null} onSelect={() => {}} events={[]} />);
    expect(container.querySelector('.edge.draw')).toBeNull();
    rerender(<GraphView sessions={[{ ...s, agents: [...s.agents, ag('Second')] }]} selected={null} onSelect={() => {}} events={[]} />);
    const drawn = container.querySelectorAll('.edge.draw');
    expect(drawn).toHaveLength(1);
    expect(drawn[0].getAttribute('pathLength')).toBe('1');
    expect([...container.querySelectorAll('.node.new')].map(n => n.textContent)).toEqual([expect.stringContaining('Second')]);
  });
  it('a sub-agent that finishes leaves quietly (done-exit: soft ✓ in its mark, no corner badge); its cord fades with it', () => {
    const { container, rerender } = render(<GraphView sessions={[s]} selected={null} onSelect={() => {}} events={[]} />);
    rerender(<GraphView sessions={[{ ...s, agents: [s.agents[0], { ...s.agents[1], status: 'done', endedAt: Date.now() }] }]} selected={null} onSelect={() => {}} events={[]} />);
    const out = container.querySelector('.node.leaving')!;
    expect(out.classList.contains('done-exit')).toBe(true);
    expect(out.querySelector('.doneok')).toBeNull();
    expect(container.querySelector('.edgeg.leaving.done-exit')).toBeTruthy();
  });
  it('switching the session filter drops the hidden sessions’ connectors at once (no stale arrows fading over the new layout)', () => {
    const t: LiveSession = { ...s, id: 'T', name: 'T', agents: [ag('main', { type: 'main' }), ag('Other')] };
    const { container, rerender } = render(<GraphView sessions={[s, t]} selected={null} onSelect={() => {}} events={[]} />);
    expect(container.querySelectorAll('.edgeg')).toHaveLength(2);
    rerender(<GraphView sessions={[s]} selected={null} onSelect={() => {}} events={[]} />);
    expect(container.querySelectorAll('.edgeg')).toHaveLength(1);
    expect(container.querySelector('.edgeg.leaving')).toBeNull();
  });
  it('a folded sub-agent’s connector goes at once too; only a finished one fades out', () => {
    const { container } = render(<GraphView sessions={[s]} selected={null} onSelect={() => {}} events={[]} />);
    fireEvent.click(container.querySelector('.collapse')!);
    expect(container.querySelector('.edgeg.leaving')).toBeNull();
  });
  it('every card, group header and folder label is a FLIP target; positions are never transitioned with left/top', async () => {
    const { container } = render(<GraphView sessions={[s]} selected={null} onSelect={() => {}} events={[]} />);
    expect([...container.querySelectorAll('.node')].every(n => n.hasAttribute('data-flip'))).toBe(true);
    expect(container.querySelector('.ggroup')!.getAttribute('data-flip')).toMatch(/^g:/);
    expect(container.querySelector('.sesslabel')!.getAttribute('data-flip')).toBe('l:S');
    const fs = await import('node:fs'); const path = await import('node:path');
    const css = fs.readFileSync(path.resolve(process.cwd(), 'src/styles.css'), 'utf8');
    const rules = [...css.matchAll(/^\.node\{[^}]*transition:([^;}]*)/gm)];
    expect(rules.length).toBeGreaterThan(0);
    for (const m of rules) expect(m[1]).not.toMatch(/\b(left|top)\b/);
  });
  it('the current action is a ticker', () => {
    const { container } = render(<GraphView sessions={[{ ...s, agents: [ag('main', { type: 'main', last: { tool: 'Bash', target: 'make', ts: NOW } })] }]} selected={null} onSelect={() => {}} events={[]} />);
    expect(container.querySelector('.rnow .lastact .mtk-c')!.textContent).toBe('Bash · make');
  });
});

describe('GraphView state markers', () => {
  it('a working session card has no dots at all: none before the title, none inside the state pill, no green head on the trace', () => {
    const { container } = render(<GraphView sessions={[s]} selected={null} onSelect={() => {}} events={[]} />);
    const root = container.querySelector('.node.root')!;
    expect(root.querySelector('.t .sd')).toBeNull();
    expect(root.querySelector('.spill i')).toBeNull();
    expect(root.querySelector('.spill')!.textContent).toMatch(/^Working/);
    expect(root.querySelectorAll('.trace-h').length).toBe(0);
  });
  it('a sub-agent card shows its state by its border colour only (no dot)', () => {
    const { container } = render(<GraphView sessions={[s]} selected={null} onSelect={() => {}} events={[]} />);
    const card = [...container.querySelectorAll('.node:not(.root)')].find(n => n.textContent!.includes('QA probe'))!;
    expect(card.querySelectorAll('.sd, .spill i, .trace-h').length).toBe(0);
    expect(card.classList.contains('running')).toBe(true);
  });
});

describe('GraphView keeps the open session in view', () => {
  it('when the selected card moves to another group (Closed → Working), it is scrolled into view again', async () => {
    const { vi } = await import('vitest');
    const spy = vi.fn(); const orig = Element.prototype.scrollIntoView; Element.prototype.scrollIntoView = spy;
    try {
      const other: LiveSession = { ...s, id: 'O', name: 'Other', agents: [ag('main', { type: 'main' })] };
      const closed: LiveSession = { ...s, status: 'ended', agents: [ag('main', { type: 'main', status: 'ended' })] };
      const { rerender } = render(<GraphView sessions={[other, closed]} selected="S/main" onSelect={() => {}} events={[]} />);
      await waitFor(() => expect(spy).toHaveBeenCalledTimes(1), { timeout: process.env.CI ? 10_000 : 1000 });
      rerender(<GraphView sessions={[other, { ...s, agents: [ag('main', { type: 'main' })] }]} selected="S/main" onSelect={() => {}} events={[]} />);
      await waitFor(() => expect(spy).toHaveBeenCalledTimes(2), { timeout: process.env.CI ? 10_000 : 1000 });
    } finally { Element.prototype.scrollIntoView = orig; }
  });
});

describe('GraphView sections', () => {
  it('sessions sit under their status headers', () => {
    const { container } = render(<GraphView sessions={[s]} selected={null} onSelect={() => {}} events={[]} />);
    expect(container.querySelector('.ggroup')!.className).toContain('g-work');
  });
});

describe('GraphView chat', () => {
  it('cards carry no chat button: chat opens from the side panel only', () => {
    const { container } = render(<GraphView sessions={[s]} selected={null} onSelect={() => {}} events={[]} />);
    expect(container.querySelector('.cardchat')).toBeNull();
    expect(container.querySelector('.node.root .rmeta')!.textContent).not.toContain('Chat');
  });
});

describe('job question on the card', () => {
  it('shows the suggested reply after the question, on the same line', () => {
    const j = { ...s, kind: 'bg', status: 'waiting' as const, job: { state: 'blocked', needs: 'Proceed?', suggestedReply: 'yes' } };
    const { container } = render(<GraphView sessions={[j as never]} selected={null} onSelect={() => {}} events={[]} />);
    const line = container.querySelector('.rjob')!;
    expect(line.textContent).toContain('Proceed?');
    expect(line.querySelector('.rsug')!.textContent).toBe('suggested: yes');
  });
});

describe('sub-agent card', () => {
  it('room to breathe: no status dot before the title, the skill chip inside the card (not on its border), muted model badge row', () => {
    const sub = { ...s, agents: [ag('main', { type: 'main' }), ag('QA probe', { skills: ['dataviz'], last: { tool: 'Bash', target: 'ls', ts: NOW } })] };
    const { container } = render(<GraphView sessions={[sub as never]} selected={null} onSelect={() => {}} events={[]} />);
    const card = [...container.querySelectorAll('.node:not(.root)')].find(n => n.textContent!.includes('QA probe'))!;
    expect(card.querySelector('.sdot, .dot')).toBeNull();
    expect(card.querySelector('.tmark .cspin')).not.toBeNull();
  });
});

describe('context on the card', () => {
  it('like Claude Code: how much is left until auto-compact, warned from 20% left', () => {
    const a = { ...s, contextPct: 70, contextLeftPct: 27 };
    const { container, rerender } = render(<GraphView sessions={[a as never]} selected={null} onSelect={() => {}} events={[]} />);
    const ctx = () => container.querySelector('.node.root .rctx')!;
    expect(ctx().textContent).toBe('27%Context left');
    // the ring shows the same thing as the number beside it: what is left (like a battery)
    expect((ctx().querySelector('.ring-fg') as HTMLElement).style.strokeDashoffset).toBe(ringOffset(27).toFixed(2));
    expect(ctx().getAttribute('title')).toMatch(/27% free before auto-compact/);
    expect(ctx().className).not.toMatch(/low/);
    rerender(<GraphView sessions={[{ ...a, contextLeftPct: 15 } as never]} selected={null} onSelect={() => {}} events={[]} />);
    expect(ctx().className).toMatch(/low/);
  });
});

describe('the "now" line of a quiet card', () => {
  it('a finished session shows Claude Code\'s recap instead of its last command, and no second clock', () => {
    const done = { ...s, status: 'idle' as const, statusSince: NOW - 5 * 60_000, recap: { text: 'Goal: ship the dashboard. Next: reload the tab.', ts: NOW - 60_000 }, agents: [ag('main', { type: 'main', status: 'idle', last: { tool: 'Bash', target: 'sed -i x', ts: NOW - 6 * 60_000 } })] };
    const { container } = render(<GraphView sessions={[done as never]} selected={null} onSelect={() => {}} events={[]} />);
    const line = container.querySelector('.node.root .rnow')!;
    expect(line.textContent).toContain('Goal: ship the dashboard.');
    expect(line.querySelector('.ago')?.textContent ?? '').toBe('');
  });
  it('a working session keeps its live action and age', () => {
    const { container } = render(<GraphView sessions={[{ ...s, agents: [ag('main', { type: 'main', last: { tool: 'Bash', target: 'npm test', ts: NOW - 3000 } })] } as never]} selected={null} onSelect={() => {}} events={[]} />);
    expect(container.querySelector('.node.root .rnow .ago')!.textContent).not.toBe('');
  });
});

describe('collapse button', () => {
  it('always visible and says what it does: "Hide 1" while open, "+1" when folded; it sits above the arrow, not on it', () => {
    const { container } = render(<GraphView sessions={[s]} selected={null} onSelect={() => {}} events={[]} />);
    const btn = container.querySelector('.node.root .collapse')!;
    expect(btn.textContent).toMatch(/^Hide 1/);
    const css = (require('node:fs') as typeof import('node:fs')).readFileSync(require('node:path').join(__dirname, '../styles/graph.css'), 'utf8');
    expect(css).toMatch(/\.canvas \.collapse\{[^}]*opacity:1[^}]*top:10px[^}]*transform:none/);
  });
});

describe('stuck', () => {
  it('a working session with no new output past the Settings threshold says so on its pill ("No output · 12m"); a stuck sub-agent too', () => {
    const alerts = [{ key: 'k1', kind: 'stuck' as const, sessionId: 'S', since: NOW - 12 * 60_000 }, { key: 'k2', kind: 'stuck' as const, sessionId: 'S', agentId: 'QA probe', since: NOW - 15 * 60_000 }];
    const { container } = render(<GraphView sessions={[s]} selected={null} onSelect={() => {}} events={[]} alerts={alerts as never} />);
    const pill = container.querySelector('.node.root .spill')!;
    expect(pill.textContent).toMatch(/^No output ?· 1[23]m/);
    expect(pill.classList.contains('stuck')).toBe(true);
    const sub = [...container.querySelectorAll('.node:not(.root)')].find(n => n.textContent!.includes('QA probe'))!;
    expect(sub.querySelector('.tl2')!.textContent).toMatch(/No output · 1[56]m/);
  });
});

describe('statusline on the card', () => {
  it('unusual settings show as quiet chips in the badge row', () => {
    const x = { ...s, statusline: { ts: 1, effort: 'max', pr: { number: 7, url: 'https://x/7' } } };
    const { container } = render(<GraphView sessions={[x as never]} selected={null} onSelect={() => {}} events={[]} />);
    expect([...container.querySelectorAll('.node.root .rmeta .slb')].map(e => e.textContent)).toEqual(['PR #7']);
  });
  it("the effort joins the card's model badge, as on a tile, instead of a chip of its own", () => {
    const x: LiveSession = { ...s, model: 'claude-opus-5-5', statusline: { ts: 1, effort: 'high' } };
    const { container } = render(<GraphView sessions={[x]} selected={null} onSelect={() => {}} events={[]} />);
    expect(container.querySelector('.node.root .t .mbadge')!.textContent).toBe('Opus 5.5 · high');
    expect([...container.querySelectorAll('.node.root .slb')].map(e => e.textContent)).toEqual([]);
    // a Closed card names the model it ran, without the statusline's live effort
    const { container: c2 } = render(<GraphView sessions={[{ ...x, status: 'ended', agents: [ag('main', { type: 'main', status: 'ended' })] }]} selected={null} onSelect={() => {}} events={[]} />);
    expect(c2.querySelector('.node.root .t .mbadge')!.textContent).toBe('Opus 5.5');
  });
});

describe('hook signals on the card', () => {
  it('waiting: says what the permission prompt asks, in Claude Code\'s words', () => {
    const w = { ...s, status: 'waiting' as const, permissionAsk: { tool: 'Bash', target: 'git push origin main' } };
    const { container } = render(<GraphView sessions={[w as never]} selected={null} onSelect={() => {}} events={[]} />);
    const line = container.querySelector('.node.root .rnow.ask')!;
    // the command first: the sentence around it left the command two characters (the pill already says "Approval needed")
    expect(line.querySelector('.lastact')!.textContent).toBe('Bash: git push origin main');
    expect(line.querySelector('.lastact .mono')!.textContent).toBe('git push origin main');
    expect(line.getAttribute('title')).toBe('Claude needs your permission to use Bash — git push origin main');
  });
  it('a failed turn reads as the reason, in words; compacting shows on the pill', () => {
    const f = { ...s, status: 'idle' as const, failure: { error: 'rate_limit', details: 'You hit your limit', ts: NOW } };
    const { container, rerender } = render(<GraphView sessions={[f as never]} selected={null} onSelect={() => {}} events={[]} />);
    expect(container.querySelector('.node.root .rnow.fail')!.textContent).toMatch(/Rate limit/);
    rerender(<GraphView sessions={[{ ...s, compacting: true } as never]} selected={null} onSelect={() => {}} events={[]} />);
    expect(container.querySelector('.node.root .spill')!.textContent).toMatch(/^Compacting/);
  });
});

describe('file conflicts', () => {
  it('a card names the other open session that edited the same file, the files in its tooltip', () => {
    const a = { ...s, id: 'A', name: 'Fix login', conflicts: [{ file: '/w/src/app.ts', with: ['B'] }] };
    const b = { ...s, id: 'B', name: 'Refactor app', conflicts: [{ file: '/w/src/app.ts', with: ['A'] }] };
    const { container } = render(<GraphView sessions={[a as never, b as never]} selected={null} onSelect={() => {}} events={[]} />);
    const chips = [...container.querySelectorAll('.node.root .conflict')];
    expect(chips.map(c => c.textContent)).toEqual(['⚠ same file as Refactor app', '⚠ same file as Fix login']);
    expect(chips[0].getAttribute('title')).toMatch(/app\.ts/);
  });
});

describe('compacting', () => {
  it('the card\'s "now" line says it compacts, with a running progress bar until it is done', () => {
    const { container } = render(<GraphView sessions={[{ ...s, compacting: true } as never]} selected={null} onSelect={() => {}} events={[]} />);
    const line = container.querySelector('.node.root .rnow.compacting')!;
    expect(line.textContent).toMatch(/Compacting conversation/);
    expect(line.querySelector('.cbar')).not.toBeNull();
  });
});

describe('sub-agent tiles', () => {
  it('4+ parallel sub-agents are small tiles: an agent mark, the task, its type and what it does now — each joined by its own cord', () => {
    const kids = Array.from({ length: 5 }, (_, i) => ({ id: `T${i}`, parentId: 'main', type: 'Explore', description: `Check thing ${i}`, task: '', status: 'running', startedAt: Date.now() - 30_000, tokens: 10, toolCalls: 1, children: 0, last: { tool: 'Bash', target: 'grep x', ts: Date.now() } }));
    const ses = { ...s, agents: [s.agents[0], ...kids] } as never;
    const { container } = render(<GraphView sessions={[ses]} selected={null} onSelect={() => {}} events={[]} />);
    const tiles = [...container.querySelectorAll('.node.agtile')];
    expect(tiles).toHaveLength(5);
    expect(tiles[0].querySelector('.tmark')).not.toBeNull();
    expect(tiles[0].querySelector('.tnm')!.textContent).toBe('Check thing 0');
    expect(tiles[0].querySelector('.tg')!.textContent).toBe('Explore');
    expect(tiles[0].getAttribute('aria-label')).toMatch(/^Agent · Check thing 0/);
    expect((tiles[1] as HTMLElement).style.getPropertyValue('--ti')).toBe('1'); // staggered entrance
    expect(container.querySelectorAll('.edgeg')).toHaveLength(5);
  });
});

describe('tile agent mark', () => {
  it('is Claude Code\'s own spinner glyph (✻), turning while the agent works — not a generic icon', () => {
    const kids = Array.from({ length: 4 }, (_, i) => ({ id: `T${i}`, parentId: 'main', type: 'Explore', description: `Job ${i}`, task: '', status: 'running', startedAt: Date.now(), tokens: 1, toolCalls: 1, children: 0 }));
    const { container } = render(<GraphView sessions={[{ ...s, agents: [s.agents[0], ...kids] } as never]} selected={null} onSelect={() => {}} events={[]} />);
    const mark = container.querySelector('.node.agtile .tmark')!;
    expect(mark.querySelector('svg')).toBeNull();
    expect(mark.querySelector('.cspin')).not.toBeNull();
    const css = fs.readFileSync(path.join(__dirname, '../styles/graph.css'), 'utf8');
    expect(css).toMatch(/@keyframes cspin\{[^@]*content:"✻"/);
    expect(css).toMatch(/\.node\.agtile\.running \.cspin::before\{[^}]*animation:cspin/);
  });
});

describe('GraphView approval card', () => {
  // seen 2026-12-02: "Approval needed · approve Bash · 53s" left no room for the mode, and the line below says it again
  it('the status pill does not repeat what the permission line under it already says (the tooltip keeps it all)', () => {
    const ask: LiveSession = { ...s, status: 'waiting', waitingFor: 'approve Bash', permissionAsk: { tool: 'Bash', target: 'git push' }, agents: [ag('main', { type: 'main', status: 'waiting' })] };
    const { container } = render(<GraphView sessions={[ask]} selected={null} onSelect={() => {}} events={[]} />);
    expect(container.querySelector('.node.root .spill .lbl')!.textContent).toBe('Approval needed');
    expect(container.querySelector('.node.root .spill')!.getAttribute('title')).toMatch(/^Approval needed · approve Bash · /);
    expect(container.querySelector('.node.root .rnow.ask .lastact')!.textContent).toBe('Bash: git push');
  });
  it('Claude asking you something (AskUserQuestion) reads as a question, not a permission', () => {
    const ask: LiveSession = { ...s, status: 'waiting', permissionAsk: { tool: 'AskUserQuestion', target: 'Which color?' }, agents: [ag('main', { type: 'main', status: 'waiting' })] };
    const { container } = render(<GraphView sessions={[ask]} selected={null} onSelect={() => {}} events={[]} />);
    expect(container.querySelector('.node.root .spill .lbl')!.textContent).toBe('Needs you');
    expect(container.querySelector('.node.root .rnow.ask .lastact')!.textContent).toBe('Asks: Which color?');
    expect(container.querySelector('.node.root .rnow.ask')!.getAttribute('title')).toBe('Claude asks you: Which color?');
  });
  it('a permission prompt without a target asks in words', () => {
    const ask: LiveSession = { ...s, status: 'waiting', permissionAsk: { tool: 'WebFetch' }, agents: [ag('main', { type: 'main', status: 'waiting' })] };
    const { container } = render(<GraphView sessions={[ask]} selected={null} onSelect={() => {}} events={[]} />);
    expect(container.querySelector('.node.root .rnow.ask .lastact')!.textContent).toBe('Allow WebFetch?');
  });
  it('without a permission line under it, the pill still says what it waits for', () => {
    const ask: LiveSession = { ...s, status: 'waiting', waitingFor: 'approve Bash', agents: [ag('main', { type: 'main', status: 'waiting' })] };
    const { container } = render(<GraphView sessions={[ask]} selected={null} onSelect={() => {}} events={[]} />);
    expect(container.querySelector('.node.root .spill .lbl')!.textContent).toBe('Approval needed · approve Bash');
  });
});

describe('GraphView card noise', () => {
  it('the source badge shows only when it is not the usual CLI', () => {
    const { container } = render(<GraphView sessions={[s]} selected={null} onSelect={() => {}} events={[]} />);
    expect(container.querySelector('.node.root .tsrc')).toBeNull();
    const { container: c2 } = render(<GraphView sessions={[{ ...s, source: 'desktop' }]} selected={null} onSelect={() => {}} events={[]} />);
    expect(c2.querySelector('.node.root .tsrc')!.textContent).toBe('DESKTOP');
  });
  it('a session that never started a sub-agent has no "0 Running / 0 Done" stats', () => {
    const solo: LiveSession = { ...s, agents: [ag('main', { type: 'main' })] };
    const { container } = render(<GraphView sessions={[solo]} selected={null} onSelect={() => {}} events={[]} />);
    const labels = [...container.querySelectorAll('.node.root .rk i')].map(e => e.textContent);
    expect(labels).not.toContain('Running');
    expect(labels).not.toContain('Done');
    expect(labels).toContain('Tokens');
    // with a sub-agent the counts are back
    const { container: c2 } = render(<GraphView sessions={[s]} selected={null} onSelect={() => {}} events={[]} />);
    expect([...c2.querySelectorAll('.node.root .rk i')].map(e => e.textContent)).toContain('Done');
  });
});

describe('GraphView nested tiles', () => {
  it('a tile with its own sub-agent is marked so its Hide button can show', () => {
    const n: LiveSession = { ...s, agents: [ag('main', { type: 'main' }), ag('Parent'), ag('Kid', { parentId: 'Parent' })] };
    const { container } = render(<GraphView sessions={[n]} selected={null} onSelect={() => {}} events={[]} />);
    const tile = [...container.querySelectorAll('.node.agtile')].find(e => e.textContent!.includes('Parent'))!;
    expect(tile.classList.contains('haskids')).toBe(true);
    expect(tile.querySelector('.collapse')).not.toBeNull();
  });
});

describe('GraphView branch chip', () => {
  it("hovering the card's branch names the whole branch, not the folder", () => {
    const b: LiveSession = { ...s, branch: 'feat/per-tenant-rate-limits' };
    const { container } = render(<GraphView sessions={[b]} selected={null} onSelect={() => {}} events={[]} />);
    expect(container.querySelector('.node.root .rbr')!.getAttribute('title')).toBe('feat/per-tenant-rate-limits');
  });
});

describe('GraphView tile done count', () => {
  // seen 2026-12-02: the floating "✓ 1 done" badge was cut by the tile's edge (tiles clip, and sit 8px apart)
  it("a tile says its finished sub-agents inside its first line, next to the time — no floating badge", () => {
    const four: LiveSession = { ...s, agents: [ag('main', { type: 'main' }), ag('Middle'), ag('B'), ag('C'), ag('D'), ag('Leaf', { parentId: 'Middle', status: 'done', endedAt: NOW - 1000 })] };
    const { container } = render(<GraphView sessions={[four]} selected={null} onSelect={() => {}} events={[]} />);
    const tile = [...container.querySelectorAll('.node.agtile')].find(n => n.textContent!.includes('Middle'))!;
    expect(tile.querySelector('.donebadge')).toBeNull();
    const d = tile.querySelector('.tl1 .tdone')!;
    expect(d.textContent).toBe('✓ 1');
    expect(d.getAttribute('title')).toMatch(/1 finished sub-agent/);
  });
});

describe('GraphView: scheduled jobs on a session card', () => {
  it('a session with a job that runs on its own says so, with the next run; the tooltip has each job and its prompt', () => {
    const sched: LiveSession = { ...s, status: 'idle', schedules: [{ id: 'loop', via: 'loop', recurring: true, createdAt: NOW - 3_600_000, nextAt: NOW + 3 * 60_000 + 10_000, fires: 4, lastFireAt: NOW - 30 * 60_000, prompt: '/loop watch the deploy', reason: 'waiting for the rollout' }] };
    const { container } = render(<GraphView sessions={[sched]} selected={null} onSelect={() => {}} events={[]} />);
    const chip = container.querySelector('.node.root .rmeta .rsch')!;
    // short on the card (it shares the row with the state and the mode): the next run's time; all the rest is in the tooltip
    expect(chip.textContent).toMatch(/^⏱ \d\d:\d\d$/);
    expect(chip.getAttribute('aria-label')).toMatch(/^Scheduled: \/loop · next \d\d:\d\d · in 3m$/);
    expect(chip.getAttribute('title')).toMatch(/in 3m/);
    expect(chip.getAttribute('title')).toMatch(/\/loop watch the deploy/);
    expect(chip.getAttribute('title')).toMatch(/ran 4 times/);
    expect(chip.getAttribute('title')).toMatch(/waiting for the rollout/);
    const { container: c2 } = render(<GraphView sessions={[s]} selected={null} onSelect={() => {}} events={[]} />);
    expect(c2.querySelector('.rsch')).toBeNull();
  });
});

// cards below the visible part of the canvas: a pill at the bottom says how many and what they are doing

describe('more sessions below the fold', () => {
  const card = (id: string, status: LiveSession['status']): LiveSession => ({ ...s, id, name: id, cwd: `/w/${id}`, status, agents: [ag('main', { type: 'main' })] });
  const many = [card('A', 'running'), card('B', 'running'), card('C', 'waiting'), card('D', 'running'), card('E', 'running'), card('F', 'running'), card('G', 'waiting')];
  const sized = (top: number, h: number) => {
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get() { return (this as HTMLElement).classList.contains('canvas') ? h : 0; } });
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get() { return (this as HTMLElement).classList.contains('canvas') ? 800 : 0; } });
    return () => { delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight; delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth; void top; };
  };

  it('belowFold counts the cards whose top is under the visible part, by what they are doing, and names the first', async () => {
    const { belowFold } = await import('./GraphView');
    const nodes = [{ sessionId: 'A', y: 10, h: 150 }, { sessionId: 'B', y: 400, h: 150 }, { sessionId: 'C', y: 900, h: 150 }, { sessionId: 'D', y: 1100, h: 150 }];
    const st = new Map([['A', 'working'], ['B', 'working'], ['C', 'approval'], ['D', 'working']] as const);
    expect(belowFold(nodes, 0, 600, id => st.get(id as 'A')!)).toEqual({ count: 2, working: 1, needs: 1, firstY: 900 });
    expect(belowFold(nodes, 600, 600, id => st.get(id as 'A')!)).toEqual({ count: 0, working: 0, needs: 0, firstY: null });
  });

  it('the pill shows while cards are below, says what they do, and scrolls to the next one', () => {
    const restore = sized(0, 300);
    try {
      const { container } = render(<GraphView sessions={many} selected={null} onSelect={() => {}} events={[]} />);
      const canvas = container.querySelector('.canvas') as HTMLElement;
      fireEvent.scroll(canvas);
      const pill = container.querySelector('button.gmore') as HTMLButtonElement;
      expect(pill).not.toBeNull();
      expect(pill.textContent).toMatch(/↓ \d+ more below/);
      expect(pill.textContent).toMatch(/· \d+ working$/); // the ones that need you sit in the top group
      expect(pill.getAttribute('aria-label')).toMatch(/Scroll to the next session below/);
      fireEvent.click(pill);
      expect(canvas.scrollTop).toBeGreaterThan(0);
    } finally { restore(); }
  });

  it('the window grows taller (no scroll, no width change): the pill follows at once', () => {
    let h = 300;
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get() { return (this as HTMLElement).classList.contains('canvas') ? h : 0; } });
    let fire: (() => void) | undefined;
    const RO = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class { constructor(cb: (e: { contentRect: { width: number; height: number } }[]) => void) { fire = () => cb([{ contentRect: { width: 800, height: h } }]); } observe() {} disconnect() {} unobserve() {} } as never;
    try {
      const { container } = render(<GraphView sessions={many} selected={null} onSelect={() => {}} events={[]} />);
      act(() => fire?.());
      expect(container.querySelector('button.gmore')).not.toBeNull();
      h = 5000;
      act(() => fire?.());
      expect(container.querySelector('button.gmore')).toBeNull();
    } finally { globalThis.ResizeObserver = RO; delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight; }
  });

  it('no pill when everything fits', () => {
    const restore = sized(0, 5000);
    try {
      const { container } = render(<GraphView sessions={many} selected={null} onSelect={() => {}} events={[]} />);
      fireEvent.scroll(container.querySelector('.canvas')!);
      expect(container.querySelector('button.gmore')).toBeNull();
    } finally { restore(); }
  });
});

describe('GraphView tip line', () => {
  const tip = { key: 'ctx-high:S:0', rule: 'ctx-high', level: 'tip' as const, topic: 'context' as const, sessionId: 'S', subject: 'S', title: 'Compact at this breakpoint', why: 'Context 82% full', action: { kind: 'command' as const, text: '/compact' }, docUrl: 'https://code.claude.com/docs/en/context-window', firedAt: NOW };
  it('a session card shows its tip in one line, the reason in its tooltip; a click opens the tip', () => {
    const onTip = vi.fn();
    const { container } = render(<GraphView sessions={[{ ...s, status: 'idle' }]} selected={null} onSelect={() => {}} events={[]} tips={[tip]} onTip={onTip} />);
    const line = container.querySelector('.node.root .tipline')!;
    expect(line.textContent).toContain('Compact at this breakpoint');
    expect(line.getAttribute('title')).toContain('Context 82% full');
    fireEvent.click(line);
    expect(onTip).toHaveBeenCalledWith(tip);
  });
  it('no tip line while the session needs you', () => {
    const { container } = render(<GraphView sessions={[{ ...s, status: 'waiting' }]} selected={null} onSelect={() => {}} events={[]} tips={[tip]} onTip={() => {}} />);
    expect(container.querySelector('.tipline')).toBeNull();
  });
});
