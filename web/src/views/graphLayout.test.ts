import { describe, it, expect } from 'vitest';
import type { LiveAgent, LiveSession } from '@av/shared';
import { layoutSessions, subAgentCounts, isCollapsed, RH, NH, RW, NW, TH, TW, BADGE_LINE, TITLE_LINE } from './graphLayout';

const ag = (id: string, parentId: string | null, p: Partial<LiveAgent> = {}): LiveAgent => ({ id, parentId, type: 'Explore', description: '', task: '', status: 'running', startedAt: 1, tokens: 0, toolCalls: 0, children: 0, ...p });
const ses = (agents: LiveAgent[]): LiveSession => ({ id: 'S', name: 'S', cwd: '/w', branch: 'main', source: 'cli', status: 'running', startedAt: 0, lastEventAt: 0, tokens: 0, costUsd: 0, agents });

describe('layoutSessions', () => {
  it('leaves room under the last card for the floating Activity log tab', () => {
    const L = layoutSessions([ses([ag('main', null)])], new Set());
    const bottom = Math.max(...L.nodes.map(n => n.y + n.h));
    expect(L.H - bottom).toBeGreaterThanOrEqual(56);
  });

  it('a Workflow run\'s agents are not drawn one by one: a running run is one tile with a cord; other sub-agents still are', () => {
    const run = { id: 'wf_1', name: 'audit', status: 'running' as const, startedAt: 5, phases: [{ title: 'Find', total: 12, done: 0, running: 12 }], agents: 12, agentsDone: 0, tokens: 0, toolCalls: 0 };
    const L = layoutSessions([{ ...ses([ag('main', null, { type: 'main' }), ag('A', 'main'), ...Array.from({ length: 12 }, (_, i) => ag(`w${i}`, 'main', { workflowRun: 'wf_1', workflowPhase: 'Find' }))]), workflows: [run] }], new Set());
    expect(L.nodes.map(n => n.id)).toEqual(['S/main', 'S/A', 'S/wf:wf_1']);
    const tile = L.nodes.find(n => n.id === 'S/wf:wf_1')!;
    expect(tile).toMatchObject({ kind: 'workflow', compact: true, w: TW, h: TH });
    expect(tile.run?.name).toBe('audit');
    expect(L.edges.map(e => [e.to, e.status])).toContainEqual(['S/wf:wf_1', 'running']);
    // a finished run is no tile (the card's chip says ✓ for a while)
    const done = layoutSessions([{ ...ses([ag('main', null, { type: 'main' })]), workflows: [{ ...run, status: 'completed' as const, endedAt: 9 }] }], new Set());
    expect(done.nodes.map(n => n.id)).toEqual(['S/main']);
  });
  it('skill and MCP chips take the lines they really need (measured), not a rough guess', () => {
    const s = { ...ses([ag('main', null)]), skills: ['superpowers:test-driven-development', 'commit-commands:commit'], mcpServers: ['context7'] };
    const plain = layoutSessions([ses([ag('main', null)])], new Set());
    // real widths: three chips fit on one line of the card
    const one = layoutSessions([s], new Set(), new Set(), (t, kind) => (kind === 'chip' ? t.length * 6.2 : t.length * 9.2));
    expect(one.nodes[0].h - plain.nodes[0].h).toBe(24);
    const two = layoutSessions([s], new Set(), new Set(), (t, kind) => (kind === 'chip' ? t.length * 9 : t.length * 9.2));
    expect(two.nodes[0].h - plain.nodes[0].h).toBe(48);
  });

  it('main → A → B: 3 nodes, 2 edges, left to right', () => {
    const L = layoutSessions([ses([ag('main', null, { type: 'main' }), ag('A', 'main'), ag('B', 'A')])], new Set());
    expect(L.nodes).toHaveLength(3);
    expect(L.edges).toHaveLength(2);
    const x = (id: string) => L.nodes.find(n => n.id === `S/${id}`)!.x;
    expect(x('B')).toBeGreaterThan(x('A'));
    expect(x('A')).toBeGreaterThan(x('main'));
  });

  it('a collapsed card keeps the count of what it hides, so it can be expanded again', () => {
    const L = layoutSessions([ses([ag('main', null), ag('A', 'main')])], new Set(['S/main']));
    expect(L.nodes.map(n => n.id)).toEqual(['S/main']);
    expect(L.nodes[0].collapsedCount).toBe(1);
    // the finished count does not change when a card is collapsed
    const D = layoutSessions([ses([ag('main', null), ag('A', 'main'), ag('d', 'main', { status: 'done', endedAt: 1 })])], new Set(['S/main']));
    expect(D.nodes[0].doneCount).toBe(1);
    expect(D.nodes[0].collapsedCount).toBe(1);
  });

  it('collapsing A hides B', () => {
    const L = layoutSessions([ses([ag('main', null), ag('A', 'main'), ag('B', 'A')])], new Set(['S/A']));
    expect(L.nodes.map(n => n.id)).not.toContain('S/B');
  });

  it('a sub-agent leaves the graph as soon as it finishes; the parent counts it as done', () => {
    const NOW = 10_000_000;
    const L = layoutSessions([ses([ag('main', null), ag('d', 'main', { status: 'done', endedAt: NOW - 1000 })])], new Set(), new Set(), undefined, NOW);
    expect(L.nodes.some(n => n.id === 'S/d')).toBe(false);
    expect(L.nodes.find(n => n.id === 'S/main')!.doneCount).toBe(1);
  });

  it('finished sub-agents are not drawn; the parent node carries their count', () => {
    const kids = Array.from({ length: 3 }, (_, i) => ag('d' + i, 'main', { status: 'done', startedAt: i }));
    const L = layoutSessions([ses([ag('main', null), ...kids, ag('live', 'main')])], new Set());
    expect(L.nodes.map(n => n.id)).toEqual(expect.arrayContaining(['S/main', 'S/live']));
    expect(L.nodes.some(n => n.id === 'S/d0')).toBe(false);
    expect(L.nodes.find(n => n.id === 'S/main')!.doneCount).toBe(3);
  });

  it('a finished agent that still has a running child stays visible', () => {
    const L = layoutSessions([ses([ag('main', null), ag('P', 'main', { status: 'done' }), ag('C', 'P')])], new Set());
    expect(L.nodes.some(n => n.id === 'S/P')).toBe(true);
  });

  it('orphans (unknown parent) hang under main', () => {
    const L = layoutSessions([ses([ag('main', null), ag('X', 'ghost')])], new Set());
    expect(L.edges.some(e => e.from === 'S/main' && e.to === 'S/X')).toBe(true);
  });


  it('visibleChildren counts only drawn children (collapse pill must not count hidden finished ones)', () => {
    const L = layoutSessions([ses([ag('main', null), ag('d1', 'main', { status: 'done' }), ag('d2', 'main', { status: 'done' })])], new Set());
    expect(L.nodes.find(n => n.id === 'S/main')!.visibleChildren).toBe(0);
  });
  it('leaves room between the folder label and the first node for badges', () => {
    const L = layoutSessions([ses([ag('main', null)])], new Set());
    expect(L.nodes[0].y - L.labels[0].y).toBeGreaterThanOrEqual(30);
  });
  it('sessions are big cards, sub-agents are compact; edges join vertical centres; siblings never overlap', () => {
    expect(RH).toBeGreaterThan(NH * 1.35);
    // a sub-agent card has room for a 2-line name (12px × 1.25 line height) plus its action and stats rows
    expect(NH).toBeGreaterThanOrEqual(96);
    expect(RW).toBeGreaterThan(NW * 1.25);
    // wide enough for the agent type, tool calls and tokens on one row
    expect(NW).toBeGreaterThanOrEqual(280);
    const L = layoutSessions([ses([ag('main', null), ag('A', 'main'), ag('B', 'main'), ag('C', 'main')])], new Set());
    const n = (id: string) => L.nodes.find(x => x.id === `S/${id}`)!;
    expect(n('main').h).toBe(RH); expect(n('A').h).toBe(TH);
    expect(n('main').w).toBe(RW); expect(n('A').w).toBe(TW);
    expect(n('B').y).toBeGreaterThanOrEqual(n('A').y + TH);
    expect(n('C').y).toBeGreaterThanOrEqual(n('B').y + TH);
    // the session card stays put at the top of its block; its sub-agents line up from its top edge down
    expect(n('main').y).toBe(n('A').y);
    const e = L.edges.find(x => x.to === 'S/A')!;
    expect(e.d.startsWith(`M${RW + n('main').x},${n('main').y + RH / 2}`)).toBe(true);
    const L3 = layoutSessions([ses([ag('main', null), ag('A', 'main')])], new Set());
    const m3 = L3.nodes.find(x => x.id === 'S/main')!, a3 = L3.nodes.find(x => x.id === 'S/A')!;
    expect(a3.y).toBe(m3.y);
    // two lone sessions never overlap (side by side in the grid, or one below the other)
    const L2 = layoutSessions([ses([ag('main', null)]), { ...ses([ag('main', null)]), id: 'T' }], new Set());
    const [p, q] = L2.nodes;
    expect(q.x >= p.x + p.w || q.y >= p.y + p.h).toBe(true);
  });
  it('a long session name gets a taller card (two-line title), short names stay compact', () => {
    const short = layoutSessions([{ ...ses([ag('main', null)]), name: 'short' }], new Set());
    const long = layoutSessions([{ ...ses([ag('main', null)]), name: 'check the all services with out pods in production' }], new Set());
    expect(short.nodes[0].h).toBe(RH);
    expect(long.nodes[0].h).toBeGreaterThan(RH);
  });
  it('groups sessions under three status headers, in order: needs you, working, quiet; empty groups are skipped', () => {
    const mk = (id: string, status: LiveSession['status'], since: number) => ({ ...ses([ag('main', null)]), id, name: id, status, statusSince: since, lastEventAt: since });
    const now = Date.now();
    const L = layoutSessions([mk('W', 'running', now), mk('T', 'waiting', now - 60_000), mk('Q', 'idle', now - 5 * 3_600_000)], new Set(), new Set(), undefined, now);
    expect(L.groups.map(g => [g.key, g.count])).toEqual([['you', 1], ['work', 1], ['idle', 1]]);
    const y = (id: string) => L.nodes.find(n => n.id === `${id}/main`)!.y;
    expect(L.groups[0].y).toBeLessThan(y('T'));
    expect(y('T')).toBeLessThan(L.groups[1].y);
    expect(L.groups[1].y).toBeLessThan(y('W'));
    expect(y('W')).toBeLessThan(L.groups[2].y);
    const only = layoutSessions([mk('W', 'running', now)], new Set(), new Set(), undefined, now);
    expect(only.groups.map(g => g.key)).toEqual(['work']);
  });
  it('status groups carry their own class', () => {
    const now = Date.now();
    const L = layoutSessions([{ ...ses([ag('main', null)]), id: 'W', status: 'running', statusSince: now, lastEventAt: now }], new Set(), new Set(), undefined, now);
    expect(L.groups[0].cls).toBe('g-work');
  });
  it('a background job card gets one more line only for a question (its running commentary is not shown)', () => {
    const last = { tool: 'Bash', ts: 1 };
    const plain = layoutSessions([{ ...ses([ag('main', null, { last })]), name: 'x' }], new Set());
    const job = layoutSessions([{ ...ses([ag('main', null, { last })]), name: 'x', job: { state: 'blocked', needs: 'Proceed?' } }], new Set());
    const commentary = layoutSessions([{ ...ses([ag('main', null, { last })]), name: 'x', job: { state: 'working', detail: 'checking deletion' } }], new Set());
    expect(commentary.nodes[0].h).toBe(plain.nodes[0].h);
    // with no activity line to show, the job line takes its place: no extra height
    const quiet = layoutSessions([{ ...ses([ag('main', null)]), name: 'x', job: { state: 'blocked', needs: 'Proceed?' } }], new Set());
    expect(quiet.nodes[0].h).toBe(plain.nodes[0].h);
    expect(job.nodes[0].h).toBeGreaterThan(plain.nodes[0].h);
    // no activity but a recap: the card shows the question and the recap line, so it gets the room for both
    const recap = layoutSessions([{ ...ses([ag('main', null)]), name: 'x', recap: { text: 'You asked…', ts: 1 }, job: { state: 'blocked', needs: 'Proceed?' } }], new Set());
    expect(recap.nodes[0].h).toBe(job.nodes[0].h);
  });
  it('completed sessions are split into open, idle (open 2h+) and closed — each under its own header', () => {
    const now = Date.now();
    const mk = (id: string, status: LiveSession['status'], ago: number) => ({ ...ses([ag('main', null)]), id, name: id, status, statusSince: now - ago, lastEventAt: now - ago });
    const L = layoutSessions([mk('C', 'ended', 60_000), mk('I', 'idle', 5 * 3_600_000), mk('R', 'idle', 60_000), mk('W', 'running', 0)], new Set(), new Set(), undefined, now);
    expect(L.groups.map(g => [g.key, g.count])).toEqual([['work', 1], ['ready', 1], ['idle', 1], ['closed', 1]]);
    expect(L.groups.map(g => g.label)).toEqual(['Working', 'Completed · open', 'Idle · open 2h+', 'Closed']);
  });
  it('sessions without visible agents are laid out in a grid across the width (no endless single column)', () => {
    const now = Date.now();
    const many = Array.from({ length: 6 }, (_, i) => ({ ...ses([ag('main', null)]), id: `S${i}`, name: `s${i}`, status: 'idle' as const, statusSince: now - 5 * 3_600_000, lastEventAt: now - 5 * 3_600_000 }));
    const L = layoutSessions(many, new Set(), new Set(), undefined, now, 1300);
    const roots = L.nodes.filter(n => n.root);
    expect(new Set(roots.map(n => n.x)).size).toBe(3);   // three columns fit in 1300px
    expect(new Set(roots.map(n => n.y)).size).toBe(2);   // two rows
    const lab = L.labels.find(l => l.sessionId === 'S1')!;
    expect(lab.x).toBe(roots.find(n => n.sessionId === 'S1')!.x); // the folder label sits above its own card
    // a session with a running agent keeps its tree
    const tree = layoutSessions([{ ...ses([ag('main', null), ag('A', 'main')]), status: 'running' as const }], new Set(), new Set(), undefined, now, 1300);
    expect(tree.nodes.find(n => n.id === 'S/A')!.x).toBeGreaterThan(tree.nodes.find(n => n.id === 'S/main')!.x);
  });
  it('a card grows by one line per row of skill / MCP chips, so none are hidden', () => {
    const none = layoutSessions([{ ...ses([ag('main', null)]), name: 'x' }], new Set());
    const few = layoutSessions([{ ...ses([ag('main', null)]), name: 'x', mcpServers: ['jenkins'] }], new Set());
    const many = layoutSessions([{ ...ses([ag('main', null)]), name: 'x', skills: ['superpowers:systematic-debugging', 'superpowers:brainstorming', 'dataviz'], mcpServers: ['plugin_atlassian_atlassian', 'claude-in-chrome', 'jenkins', 'acme-logs'] }], new Set());
    expect(few.nodes[0].h).toBeGreaterThan(none.nodes[0].h);
    expect(many.nodes[0].h).toBeGreaterThan(few.nodes[0].h);
  });
  it('a session that starts agents keeps its place in the order: cards before it do not move', () => {
    const now = Date.now();
    const mk = (id: string, kids: boolean) => ({ ...ses(kids ? [ag('main', null), ag('A', 'main')] : [ag('main', null)]), id, name: id, status: 'running' as const, statusSince: now, lastEventAt: now });
    const before = layoutSessions([mk('S0', false), mk('S1', false), mk('S2', false), mk('S3', false)], new Set(), new Set(), undefined, now, 1300);
    const after = layoutSessions([mk('S0', false), mk('S1', false), mk('S2', true), mk('S3', false)], new Set(), new Set(), undefined, now, 1300);
    const pos = (L: typeof before, id: string) => { const n = L.nodes.find(x => x.id === `${id}/main`)!; return [n.x, n.y]; };
    expect(pos(after, 'S0')).toEqual(pos(before, 'S0'));
    expect(pos(after, 'S1')).toEqual(pos(before, 'S1'));
    // S2 starts its own row right after S0/S1, S3 follows it — nothing jumps to the top
    expect(pos(after, 'S2')[1]).toBeGreaterThan(pos(after, 'S1')[1]);
    expect(pos(after, 'S3')[1]).toBeGreaterThan(pos(after, 'S2')[1]);
  });
  it('cards in one grid row all have the same size', () => {
    const now = Date.now();
    const mk = (id: string, extra: object) => ({ ...ses([ag('main', null)]), id, name: id, status: 'idle' as const, statusSince: now - 5 * 3_600_000, lastEventAt: now - 5 * 3_600_000, ...extra });
    const L = layoutSessions([mk('A', {}), mk('B', { name: 'a much longer session name that wraps onto two lines' }), mk('C', { mcpServers: ['jenkins', 'plugin_atlassian_atlassian', 'claude_ai_Atlassian', 'plugin_design_atlassian'] })], new Set(), new Set(), undefined, now, 1300);
    expect(new Set(L.nodes.filter(n => n.root).map(n => n.h)).size).toBe(1);
    // (across groups each card keeps its own height — see 'card heights')
  });
});

describe('layoutSessions — keyboard order and big fan-outs', () => {
  it('a card comes before its sub-agents (Tab reaches the session first, then its agents top to bottom)', () => {
    const L = layoutSessions([ses([ag('main', null), ag('A', 'main', { startedAt: 1 }), ag('A1', 'A'), ag('B', 'main', { startedAt: 2 })])], new Set());
    expect(L.nodes.map(n => n.id)).toEqual(['S/main', 'S/A', 'S/A1', 'S/B']);
  });
  it('the session card stays put at the top of its block (30 sub-agents or none), its folder label right above it', () => {
    const kids = Array.from({ length: 30 }, (_, i) => ag('k' + i, 'main', { startedAt: i }));
    const L = layoutSessions([ses([ag('main', null), ...kids])], new Set());
    const root = L.nodes.find(n => n.root)!, first = L.nodes.find(n => n.id === 'S/k0')!;
    expect(root.y).toBe(first.y);
    expect(root.y - L.labels[0].y).toBe(32);
    // the session card never moves when sub-agents come and go: same y with 1, 3 or 10 of them
    const yWith = (k: number) => layoutSessions([ses([ag('main', null), ...Array.from({ length: k }, (_, i) => ag('x' + i, 'main', { startedAt: i }))])], new Set()).nodes.find(n => n.root)!.y;
    expect(new Set([yWith(0), yWith(1), yWith(3), yWith(10)]).size).toBe(1);
  });
  it('a closed session with unfinished sub-agents is folded into its card (+N), and opens on demand', () => {
    const closed: LiveSession = { ...ses([ag('main', null, { status: 'ended' }), ag('A', 'main', { status: 'ended' }), ag('B', 'main', { status: 'ended' })]), status: 'ended' };
    expect(isCollapsed(closed, 'main', new Set())).toBe(true);
    expect(isCollapsed(closed, 'main', new Set(['S/main']))).toBe(false);
    expect(isCollapsed(ses([ag('main', null)]), 'main', new Set())).toBe(false);
    const L = layoutSessions([closed], new Set());
    expect(L.nodes.map(n => n.id)).toEqual(['S/main']);
    expect(L.nodes[0].collapsedCount).toBe(2);
    expect(layoutSessions([closed], new Set(['S/main'])).nodes).toHaveLength(3);
    // a closed session whose sub-agents all finished has nothing to unfold: no +N button, just its done count
    const tidy: LiveSession = { ...ses([ag('main', null, { status: 'ended' }), ag('A', 'main', { status: 'done' })]), status: 'ended' };
    const T = layoutSessions([tidy], new Set());
    expect(T.nodes[0].collapsedCount).toBeUndefined();
    expect(T.nodes[0].doneCount).toBe(1);
  });
});

describe('subAgentCounts', () => {
  it('counts every depth; open + done equals all sub-agents; breakdown names the open states', () => {
    const c = subAgentCounts([ag('main', null), ag('A', 'main'), ag('B', 'A', { status: 'done' }), ag('C', 'main', { status: 'stale' }), ag('D', 'main', { status: 'done' }), ag('E', 'C', { status: 'running' }), ag('F', 'main', { status: 'ended' })]);
    expect(c).toEqual({ open: 4, active: 2, done: 2, breakdown: '2 running · 1 no response · 1 ended' });
  });
  it('no sub-agents → zeros and an empty breakdown', () => {
    expect(subAgentCounts([ag('main', null)])).toEqual({ open: 0, active: 0, done: 0, breakdown: '' });
  });
});

describe('layoutSessions — chat branch chip', () => {
  it('the "⑂ N chat" chip takes room from the title: a title that just fit wraps to a second line', () => {
    const base = ses([ag('main', null)]);
    const measure = () => 250; // fits next to the status dot alone, not next to the chip as well
    const h = (s: typeof base) => layoutSessions([s], new Set(), new Set(), measure).nodes.find(n => n.root)!.h;
    const plain = h(base);
    const withChip = h({ ...base, branches: [{ id: 'B', startedAt: 0, lastEventAt: 0, tokens: 0, costUsd: 0 }] });
    expect(withChip).toBeGreaterThan(plain);
  });
});

describe('card height budget with the live trace', () => {
  it('the card is 156px: title, status row, now line and stats need ~152px in the browser (136 and 148 clipped the stats); each chip row adds 24', () => {
    expect(RH).toBe(156);
  });
});

describe('many parallel sub-agents', () => {
  const ten = () => ses([ag('main', null, { type: 'main' }), ...Array.from({ length: 10 }, (_, i) => ag(`A${i}`, 'main', { startedAt: i }))]);
  it('4+ leaf sub-agents become small tiles in one column, each with its own cord from the session', () => {
    const L = layoutSessions([ten()], new Set(), new Set(), undefined, Date.now(), 1800);
    const kids = L.nodes.filter(n => !n.root);
    expect(kids.every(n => n.compact && n.h === TH && n.w === TW)).toBe(true);
    expect(new Set(kids.map(n => n.x)).size).toBe(1);
    expect(L.edges).toHaveLength(10);
    expect(kids.map(n => n.id).slice(0, 3)).toEqual(['S/A0', 'S/A1', 'S/A2']);
    const span = Math.max(...kids.map(n => n.y + n.h)) - Math.min(...kids.map(n => n.y));
    expect(span).toBeLessThan(10 * (NH + 12) * 0.7); // much shorter than full cards
    for (const a of kids) for (const b of kids) if (a !== b) expect(a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
  });
  // design review: a sibling with its own sub-agents turned every sibling into a big card — two looks for one thing
  it('every sub-agent is a tile, at every level, also one with its own sub-agents', () => {
    const one = layoutSessions([ses([ag('main', null), ag('A', 'main')])], new Set());
    expect(one.nodes.filter(n => !n.root).every(n => n.compact && n.h === TH)).toBe(true);
    const nested = layoutSessions([ses([ag('main', null), ag('A', 'main'), ag('B', 'main'), ag('E', 'A')])], new Set());
    for (const id of ['A', 'B', 'E']) expect(nested.nodes.find(n => n.id === `S/${id}`)!.compact, id).toBe(true);
    // E sits to the right of its parent tile A
    const a = nested.nodes.find(n => n.id === 'S/A')!, e = nested.nodes.find(n => n.id === 'S/E')!;
    expect(e.x).toBeGreaterThanOrEqual(a.x + a.w);
  });
});

describe('tiles stay tiles', () => {
  it('when some of 4+ parallel sub-agents finish, the ones still running stay tiles (no jump back to big cards)', () => {
    const L = layoutSessions([ses([ag('main', null), ag('A', 'main'), ag('B', 'main'), ag('C', 'main', { status: 'done', endedAt: 1 }), ag('D', 'main', { status: 'done', endedAt: 1 })])], new Set());
    const kids = L.nodes.filter(n => !n.root);
    expect(kids.map(n => n.id)).toEqual(['S/A', 'S/B']);
    expect(kids.every(n => n.compact)).toBe(true);
  });
});

describe('several sessions with agents', () => {
  const withKids = (id: string, k: number) => ({ ...ses([ag('main', null), ...Array.from({ length: k }, (_, i) => ag(`${id}${i}`, 'main', { startedAt: i }))]), id });
  it('on a wide screen they sit side by side (same top), each block with its own cords; on a narrow one they stack', () => {
    const W = layoutSessions([withKids('A', 6), withKids('B', 6)], new Set(), new Set(), undefined, Date.now(), 1900);
    const [ra, rb] = W.nodes.filter(n => n.root);
    expect(ra.y).toBe(rb.y);
    expect(rb.x).toBeGreaterThan(ra.x + RW);
    const right = Math.max(...W.nodes.filter(n => n.sessionId === 'A').map(n => n.x + n.w));
    expect(rb.x).toBeGreaterThan(right); // B's block starts after all of A's tiles
    const N = layoutSessions([withKids('A', 6), withKids('B', 6)], new Set(), new Set(), undefined, Date.now(), 900);
    const [na, nb] = N.nodes.filter(n => n.root);
    expect(na.x).toBe(nb.x);
    expect(nb.y).toBeGreaterThan(na.y);
  });
});

describe('card heights', () => {
  // design review: one height for every card left a dead band on short cards (the approval card) and changed a card's
  // height when the filter changed; now a card is as tall as its own content, and cards side by side in a grid row match
  it('a session card is as tall as its own content; cards in one grid row share the row\'s height', () => {
    const plain = (id: string, p: Partial<LiveSession> = {}) => ({ ...ses([ag('main', null)]), id, ...p });
    const long = 'A very long session title that certainly wraps onto a second line of the card for sure';
    const withKids = { ...ses([ag('main', null), ag('k1', 'main'), ag('k2', 'main')]), id: 'T' };
    const tall = plain('B', { status: 'ended', name: long, mcpServers: ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'] } as never);
    const L = layoutSessions([withKids, tall], new Set(), new Set(), undefined, Date.now(), 900);
    const h = (id: string) => L.nodes.find(n => n.root && n.sessionId === id)!.h;
    expect(h('T')).toBe(RH);
    expect(h('B')).toBeGreaterThan(RH);
    // two closed cards side by side: one row, one height
    const G = layoutSessions([plain('C', { status: 'ended' } as never), tall], new Set(), new Set(), undefined, Date.now(), 1400);
    const c = G.nodes.find(n => n.sessionId === 'C')!, b = G.nodes.find(n => n.sessionId === 'B')!;
    expect(c.y).toBe(b.y);
    expect(c.h).toBe(b.h);
  });
});

describe('narrow windows', () => {
  it('one direction for the whole view: if one session has to stack its sub-agents under the card, every session does', () => {
    const deep = { ...ses([ag('main', null, { type: 'main' }), ag('A', 'main'), ag('B', 'A'), ag('C', 'B')]), id: 'D' };
    const flat = { ...ses([ag('main', null, { type: 'main' }), ag('X', 'main')]), id: 'F' };
    // wide enough for the flat tree beside its card, not for the deep one
    const L = layoutSessions([deep, flat], new Set(), new Set(), undefined, Date.now(), 1000);
    const down = (sid: string) => L.edges.filter(e => e.from === `${sid}/main`).every(e => e.down);
    expect(down('D')).toBe(true);
    expect(down('F')).toBe(true);
  });
  it('when the sub-agents do not fit beside the card they stack under it, joined by an elbow from its bottom', () => {
    const s = ses([ag('main', null, { type: 'main' }), ag('A', 'main'), ag('B', 'main'), ag('C', 'main')]);
    const L = layoutSessions([s], new Set(), new Set(), undefined, Date.now(), 700);
    const root = L.nodes.find(n => n.root)!, kids = L.nodes.filter(n => !n.root);
    for (const k of kids) { expect(k.x).toBe(root.x + 24); expect(k.y).toBeGreaterThan(root.y + root.h); }
    expect(L.W).toBeLessThanOrEqual(700);
    const e = L.edges[0];
    expect(e.d.startsWith(`M${root.x + 12},${root.y + root.h}`)).toBe(true);
    // wide enough: beside the card, as before
    const W = layoutSessions([s], new Set(), new Set(), undefined, Date.now(), 1400);
    expect(W.nodes.filter(n => !n.root).every(n => n.x > W.nodes.find(r => r.root)!.x + RW)).toBe(true);
  });
});

describe('sub-agents of a sub-agent in a narrow view', () => {
  // the open side panel leaves ~640px: a sub-agent with its own sub-agents put them past the right edge (sideways scroll)
  it('they stack under their sub-agent too when they do not fit beside it', () => {
    const s = ses([ag('main', null, { type: 'main' }), ag('A', 'main'), ag('A1', 'A'), ag('A2', 'A'), ag('A3', 'A'), ag('B', 'main')]);
    for (const width of [640, 520]) {
      const L = layoutSessions([s], new Set(), new Set(), undefined, Date.now(), width);
      for (const n of L.nodes) expect(n.x + n.w).toBeLessThanOrEqual(width);
      expect(L.W).toBeLessThanOrEqual(width);
      const a = L.nodes.find(n => n.id === 'S/A')!;
      for (const k of L.nodes.filter(n => n.agent?.parentId === 'A')) { expect(k.x).toBeGreaterThan(a.x); expect(k.y).toBeGreaterThan(a.y); }
    }
    // wide: still beside their sub-agent
    const W = layoutSessions([s], new Set(), new Set(), undefined, Date.now(), 1400);
    const a = W.nodes.find(n => n.id === 'S/A')!;
    expect(W.nodes.filter(n => n.agent?.parentId === 'A').every(k => k.x >= a.x + a.w)).toBe(true);
  });
});

describe('phone width', () => {
  it('below 520px the cards start 12px from the edge, so a 360px card fits a 390px screen', () => {
    const s = ses([ag('main', null), ag('A', 'main'), ag('B', 'main')]);
    const L = layoutSessions([s], new Set(), new Set(), undefined, Date.now(), 390);
    const right = Math.max(...L.nodes.map(n => n.x + n.w));
    expect(Math.min(...L.nodes.map(n => n.x))).toBe(12);
    expect(right).toBeLessThanOrEqual(390);
    expect(L.nodes.find(n => n.root)!.w).toBe(RW);
  });
  it('a wide screen keeps its 40px margin', () => {
    const L = layoutSessions([ses([ag('main', null)])], new Set(), new Set(), undefined, Date.now(), 1400);
    expect(L.nodes[0].x).toBe(40);
  });
});

describe('many sessions beside the side panel', () => {
  // ten working sessions, some with sub-agents, in the width left next to an open panel: nothing past the right edge
  const many = Array.from({ length: 10 }, (_, i): LiveSession => ({ ...ses([ag('main', null, { type: 'main' }), ...(i % 3 === 0 ? [ag(`a${i}`, 'main'), ag(`b${i}`, 'main')] : [])]), id: `S${i}`, name: `Session ${i}`, cwd: `/w/p${i % 4}` }));
  for (const width of [560, 760, 1100]) {
    it(`width ${width}: every card fits, rows grow downwards`, () => {
      const L = layoutSessions(many, new Set(), new Set(), undefined, Date.now(), width);
      expect(L.nodes.filter(n => n.root)).toHaveLength(10);
      for (const n of L.nodes) expect(n.x + n.w).toBeLessThanOrEqual(width);
      expect(L.W).toBeLessThanOrEqual(width);
    });
  }
});


describe('a title that does not fit beside its badges: the badges move to a line of their own, the title keeps one line', () => {
  const base = { ...ses([ag('main', null, { type: 'main', effort: 'high' })]), name: 'Per-tenant rate limits', model: 'claude-opus-5-5', remoteUrl: 'https://claude.ai/code/session_01TestRemoteSession0000' };
  const h = (s: LiveSession, w: number) => layoutSessions([s], new Set(), new Set(), (t, kind) => (kind === 'title' ? w : t.length * 6.6)).nodes.find(n => n.root)!.h;
  it('fits beside the badges: no extra line', () => { expect(h(base, 100)).toBe(RH); });
  it('too wide beside them but fits the whole row: one badge line, the title stays on one', () => { expect(h(base, 178)).toBe(RH + BADGE_LINE); });
  it('wider than the whole row: two title lines and the badge line', () => { expect(h(base, 400)).toBe(RH + BADGE_LINE + TITLE_LINE); });
  it('no badges at all: a long title wraps as before (one extra line)', () => {
    const bare = { ...ses([ag('main', null, { type: 'main' })]), name: 'x' };
    expect(h(bare, 400)).toBe(RH + TITLE_LINE);
    expect(h(bare, 200)).toBe(RH);
  });
});

describe('the Remote badge takes title room', () => {
  it('a title that fits beside the model badge wraps beside Remote too, and the card grows a line', () => {
    const base = { ...ses([ag('main', null, { type: 'main' })]), name: 'Per-tenant rate limits', model: 'claude-opus-5-5' };
    const h = (s: LiveSession) => layoutSessions([s], new Set(), new Set()).nodes.find(n => n.id.endsWith('main') || n.root)!.h;
    expect(h({ ...base, remoteUrl: 'https://claude.ai/code/session_01TestRemoteSession0000' })).toBeGreaterThan(h(base));
  });
  it('so does the effort in the model badge ("Opus 5.5 · high"), with Remote beside it', () => {
    const base = { ...ses([ag('main', null, { type: 'main', effort: 'high' })]), name: 'Per-tenant rate limits', model: 'claude-opus-5-5', remoteUrl: 'https://claude.ai/code/session_01TestRemoteSession0000' };
    const measure = (t: string, kind?: string) => (kind === 'title' ? 178 : t.length * 6.6); // the real title's width at 16px
    const h = (s: LiveSession) => layoutSessions([s], new Set(), new Set(), measure).nodes.find(n => n.root)!.h;
    const noEffort = { ...base, agents: [ag('main', null, { type: 'main' })] };
    expect(h(base)).toBeGreaterThan(h(noEffort));
  });
});
