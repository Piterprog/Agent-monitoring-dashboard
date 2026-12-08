import { describe, it, expect } from 'vitest';
import type { LibraryEntry } from '@av/shared';
import { openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import type { ToolkitReport } from '../src/ingest/toolkit.js';
import { habits, nextForYou, nextSignals, ownSkills } from '../src/tips/habits.js';
import { LIBRARY } from '../src/tips/catalog.js';

const NOW = Date.parse('2026-12-03T12:00:00Z');
const DAY = 86_400_000;
const toolkit = (o: Partial<ToolkitReport> = {}): ToolkitReport => ({ mcp: [], skillsUsed: [], skillsAvailable: [], plugins: [], hooks: [], hooksConfigured: [], hooksOwn: 0, skillsOwn: [], agentTypes: [], effort: [], speed: [], ...o }) as ToolkitReport;

function db() {
  const repo = new Repo(openDb(':memory:'));
  let i = 0;
  const ev = (o: Record<string, unknown>, sid = 's1', ts = NOW - DAY) => ({ id: `e${i++}`, ts: ts + i, sessionId: sid, agentId: 'main', ...o }) as never;
  const use = (model: string, n: number) => repo.insertUsage(Array.from({ length: n }, () => ({ key: `u${i++}`, ts: NOW - DAY, sessionId: 's1', agentId: 'main', model, input: 1, output: 1, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 0 })) as never);
  return { repo, ev, use };
}

describe('habits', () => {
  it('an empty DB and no toolkit: data habits are not in use, toolkit habits are unknown (absent)', () => {
    const h = habits(new Repo(openDb(':memory:')), NOW, 14, null);
    expect(h['plan-mode']).toEqual({ doing: false, evidence: expect.any(String) });
    expect(h['subagents']!.doing).toBe(false);
    expect(h['plugins']).toBeUndefined();
    expect(h['hooks']).toBeUndefined();
  });

  it('sees each habit in the user’s own data, with the evidence in words', () => {
    const { repo, ev, use } = db();
    repo.insertEvents([
      ev({ kind: 'compact', target: 'manual' }),
      ev({ kind: 'tool_call', tool: 'ExitPlanMode' }),
      ev({ kind: 'prompt', target: 'go' }),
      ev({ kind: 'agent_spawn', target: 'a' }), ev({ kind: 'agent_spawn', target: 'b' }), ev({ kind: 'agent_spawn', target: 'c' }),
      ev({ kind: 'tool_call', tool: 'Skill', target: 'tdd' }),
      ev({ kind: 'schedule', target: 'loop' }),
      ...Array.from({ length: 3 }, () => ev({ kind: 'tool_call', tool: 'Bash', target: 'npx vitest run' })),
      ...Array.from({ length: 3 }, () => ev({ kind: 'tool_call', tool: 'Bash', target: 'git commit -m x' })),
      ev({ kind: 'tool_call', tool: 'AskUserQuestion' }),
      ev({ kind: 'tool_call', tool: 'EnterWorktree' }),
    ]);
    repo.upsertAgent('s1', { id: 'a1', parentId: 'main', type: 'searcher', description: '', task: '', startedAt: NOW - DAY });
    repo.upsertSession({ id: 's2', name: 'x', cwd: '/w', branch: '', source: 'sdk', startedAt: NOW - DAY, lastEventAt: NOW - DAY });
    use('claude-opus-5-5', 8); use('claude-haiku-5-5', 2);
    const h = habits(repo, NOW, 14, toolkit({ plugins: [{ name: 'superpowers@x', enabled: true }] as never, hooksConfigured: ['PostToolUse'], hooksOwn: 1, skillsOwn: ['mine'], mcp: [{ name: 'github', status: 'connected' }] as never, skillsAvailable: ['mine', 'plug:other'] }));
    for (const id of ['compact-manual', 'plan-mode', 'subagents', 'parallel-agents', 'custom-agents', 'model-mix', 'skills', 'own-skill', 'plugins', 'mcp', 'hooks', 'schedules', 'headless', 'tests', 'ask-questions', 'git', 'worktrees'])
      expect([id, h[id]?.doing]).toEqual([id, true]);
    expect(h['model-mix']!.evidence).toMatch(/20%/);
    expect(h['parallel-agents']!.evidence).toMatch(/3 sub-agents/);
  });

  it('sub-agents one per prompt are not parallel; built-in agent types are not custom', () => {
    const { repo, ev } = db();
    repo.insertEvents([ev({ kind: 'prompt' }), ev({ kind: 'agent_spawn' }), ev({ kind: 'prompt' }), ev({ kind: 'agent_spawn' }), ev({ kind: 'prompt' }), ev({ kind: 'agent_spawn' })]);
    repo.upsertAgent('s1', { id: 'a1', parentId: 'main', type: 'Explore', description: '', task: '', startedAt: NOW - DAY });
    const h = habits(repo, NOW, 14, null);
    expect(h['subagents']!.doing).toBe(true);
    expect(h['parallel-agents']!.doing).toBe(false);
    expect(h['custom-agents']!.doing).toBe(false);
  });

  it('the basics from the commands you typed and the files Claude edited', () => {
    const { repo, ev } = db();
    const cmd = (c: string) => ev({ kind: 'command', target: c });
    repo.insertEvents([cmd('/clear'), cmd('/clear'), cmd('/context'), cmd('/rewind'), cmd('/resume'), cmd('/usage'), cmd('/code-review'),
      ev({ kind: 'tool_call', tool: 'Edit', target: '/w/app/CLAUDE.md' })]);
    repo.upsertSession({ id: 's3', name: 'x', cwd: '/w', branch: '', source: 'cli', startedAt: NOW - DAY, lastEventAt: NOW - DAY, permissionMode: 'acceptEdits' } as never);
    const h = habits(repo, NOW, 14, null);
    for (const id of ['clear', 'context', 'resume', 'claude-md', 'modes', 'usage', 'review']) expect([id, h[id]?.doing]).toEqual([id, true]);
    expect(h['clear']!.evidence).toMatch(/\/clear 2 times/);
    // a rewind (Esc Esc or /rewind) leaves no trace in the transcript: never tracked, so it never weighs on the meter
    expect(h['rewind']).toBeUndefined();
  });

  it('background: a Claude Code background session (claude --bg, also the ones the dashboard starts) or /bg', () => {
    const { repo, ev } = db();
    expect(habits(repo, NOW, 14, null)['background']).toEqual({ doing: false, evidence: expect.any(String) });
    expect(habits(repo, NOW, 14, null, 3)['background']).toEqual({ doing: true, evidence: '3 background sessions in the last 14 days' });
    repo.insertEvents([ev({ kind: 'command', target: '/bg' })]);
    expect(habits(repo, NOW, 14, null)['background']!.doing).toBe(true);
    expect(LIBRARY.find(e => e.id === 'background')!.habit).toBe('background');
  });

  it('the basics not seen yet', () => {
    const h = habits(new Repo(openDb(':memory:')), NOW, 14, null);
    for (const id of ['clear', 'context', 'resume', 'claude-md', 'modes', 'usage', 'review']) expect([id, h[id]?.doing]).toEqual([id, false]);
    expect(h['rewind']).toBeUndefined();
  });

  it('next signals: prompts per session and how often you stopped Claude', () => {
    const { repo, ev } = db();
    repo.insertEvents([...Array.from({ length: 6 }, () => ev({ kind: 'prompt', target: 'x' })), ...Array.from({ length: 2 }, () => ev({ kind: 'prompt', target: 'y' }, 's2')),
      ev({ kind: 'tool_result', interrupted: true })]);
    const s = nextSignals(repo, NOW, 14);
    expect(s.promptsPerSession).toBe(4);
    expect(s.interrupts).toBe(1);
  });

  it('only counts the retention window', () => {
    const { repo, ev } = db();
    repo.insertEvents([ev({ kind: 'tool_call', tool: 'ExitPlanMode' }, 's1', NOW - 20 * DAY)]);
    expect(habits(repo, NOW, 14, null)['plan-mode']!.doing).toBe(false);
  });
});

describe('ownSkills', () => {
  it('counts the user’s own skills (the ones in ~/.claude/skills, not bundled or plugin ones) and the unused ones', () => {
    expect(ownSkills(toolkit({ skillsAvailable: ['a', 'b', 'init', 'p:c'], skillsOwn: ['a', 'b'], skillsUsed: [{ name: 'a', n: 2, sessions: 1, last: NOW }, { name: 'p:c', n: 1, sessions: 1, last: NOW }] as never }))).toEqual({ own: 2, ownUnused: 1, used: 2 });
    expect(ownSkills(null)).toBeUndefined();
  });
});

describe('nextForYou', () => {
  const lib: LibraryEntry[] = [
    { id: 'g-basic', kind: 'guide', level: 'basics', topic: 'context', title: 'B', body: '', habit: 'compact-manual', docUrl: '', verified: '' },
    { id: 'g-daily', kind: 'guide', level: 'daily', topic: 'workflow', title: 'D', body: '', habit: 'plan-mode', docUrl: '', verified: '' },
    { id: 'g-power', kind: 'guide', level: 'power', topic: 'agents', title: 'P', body: '', habit: 'custom-agents', docUrl: '', verified: '' },
    { id: 'g-models', kind: 'guide', level: 'daily', topic: 'models', title: 'M', body: '', habit: 'model-mix', docUrl: '', verified: '' },
    { id: 'g-done', kind: 'guide', level: 'basics', topic: 'workflow', title: 'X', body: '', habit: 'git', docUrl: '', verified: '' },
    { id: 'r', kind: 'recipe', level: 'daily', topic: 'workflow', title: 'R', body: '', docUrl: '', verified: '' },
  ];
  const off = (evidence = 'not seen yet') => ({ doing: false, evidence });
  it('three not-yet-used habits; basics first; never one in use or without a habit; the user’s own signal wins', () => {
    const h = { 'compact-manual': off(), 'plan-mode': off(), 'custom-agents': off(), 'model-mix': off('97% of your requests ran on Opus'), git: { doing: true, evidence: 'x' } };
    const n = nextForYou(lib, h, { opusShare: 0.97, autoCompactions: 0, friction: 0, edits: 0, explore: 0, prompts: 0, subagents: 0, promptsPerSession: 0, interrupts: 0 });
    expect(n.map(x => x.id)).toEqual(['g-models', 'g-basic', 'g-daily']);
    expect(n[0]!.reason).toMatch(/97%/);
  });
  it('each habit has its own reason, never the same sentence twice; long sessions push /clear, interruptions push /rewind', () => {
    const basics: LibraryEntry[] = ['clear', 'rewind', 'context', 'resume'].map(h => ({ id: h, kind: 'guide', level: 'basics', topic: 'workflow', title: h, body: '', habit: h, docUrl: '', verified: '' }));
    const h = Object.fromEntries(['clear', 'rewind', 'context', 'resume'].map(x => [x, off()]));
    const plain = nextForYou(basics, h, { opusShare: 0, autoCompactions: 0, friction: 0, edits: 0, explore: 0, prompts: 0, subagents: 0, promptsPerSession: 0, interrupts: 0 });
    expect(new Set(plain.map(x => x.reason)).size).toBe(plain.length);
    const n = nextForYou(basics, h, { opusShare: 0, autoCompactions: 0, friction: 0, edits: 0, explore: 0, prompts: 0, subagents: 0, promptsPerSession: 24, interrupts: 6 });
    expect(n.map(x => x.id).slice(0, 2).sort()).toEqual(['clear', 'rewind']);
    expect(n.find(x => x.id === 'clear')!.reason).toMatch(/24 prompts/);
    expect(n.find(x => x.id === 'rewind')!.reason).toMatch(/6 times/);
  });
  it('nothing to suggest when every habit is in use', () => {
    const h = Object.fromEntries(lib.filter(e => e.habit).map(e => [e.habit!, { doing: true, evidence: '' }]));
    expect(nextForYou(lib, h, { opusShare: 0, autoCompactions: 0, friction: 0, edits: 0, explore: 0, prompts: 0, subagents: 0, promptsPerSession: 0, interrupts: 0 })).toEqual([]);
  });
});

describe('the bundled Library', () => {
  it('the basics level has habits the dashboard can see (not just one)', () => {
    expect(LIBRARY.filter(e => e.level === 'basics' && e.kind === 'guide' && e.habit).length).toBeGreaterThanOrEqual(6);
  });
  it('is big enough to teach: guides on three levels, recipes, and the Write a skill guide', () => {
    const by = (k: string) => LIBRARY.filter(e => e.kind === k);
    expect(LIBRARY.length).toBeGreaterThanOrEqual(45);
    for (const l of ['basics', 'daily', 'power']) expect(by('guide').filter(e => e.level === l).length).toBeGreaterThanOrEqual(6);
    expect(by('recipe').length).toBeGreaterThanOrEqual(12);
    expect(by('skill').length).toBeGreaterThanOrEqual(1);
  });
  it('every entry: a unique id, docs on code.claude.com, guides with steps, recipes with a prompt to send', () => {
    expect(new Set(LIBRARY.map(e => e.id)).size).toBe(LIBRARY.length);
    for (const e of LIBRARY) {
      expect(e.docUrl).toMatch(/^https:\/\/code\.claude\.com\/docs\/en\//);
      if (e.kind === 'guide' || e.kind === 'skill') expect([e.id, (e.steps ?? []).length >= 2]).toEqual([e.id, true]);
      if (e.kind === 'recipe') expect([e.id, e.action?.kind]).toEqual([e.id, 'prompt']);
    }
  });
  it('never suggests bypassing permissions', () => {
    expect(JSON.stringify(LIBRARY)).not.toMatch(/bypassPermissions|dangerously-skip-permissions/i);
  });
  it('every habit an entry names is one the dashboard can see', () => {
    const h = habits(new Repo(openDb(':memory:')), NOW, 14, toolkit());
    for (const e of LIBRARY) if (e.habit) expect([e.id, e.habit in h]).toEqual([e.id, true]);
  });

  it('what the meter credits is yours: bundled skills, Agent Monitor hooks, workflow agents and its own headless runs are not', () => {
    const { repo, ev } = db();
    repo.upsertAgent('s1', { id: 'w1', parentId: 'main', type: 'workflow', description: '', task: '', startedAt: NOW - DAY });
    repo.upsertSession({ id: 's3', name: 'x', cwd: '/Users/u/.agents-view/demo/a', branch: '', source: 'sdk', startedAt: NOW - DAY, lastEventAt: NOW - DAY });
    repo.insertEvents([ev({ kind: 'agent_spawn' })]);
    const h = habits(repo, NOW, 14, toolkit({ skillsAvailable: ['init', 'dataviz'], skillsOwn: [], hooksConfigured: ['PreCompact'], hooksOwn: 0 }));
    expect(h['own-skill']!.doing).toBe(false);
    expect(h['hooks']!.doing).toBe(false);
    expect(h['custom-agents']!.doing).toBe(false);
    expect(h['headless']!.doing).toBe(false);
  });
  it('review counts review skills and review agents too; resume counts a continued session too', () => {
    const { repo, ev } = db();
    repo.insertEvents([ev({ kind: 'tool_call', tool: 'Skill', target: 'design:design-critique' })]);
    expect(habits(repo, NOW, 14, null)['review']!.doing).toBe(true);
    const b = db();
    b.repo.upsertAgent('s1', { id: 'r1', parentId: 'main', type: 'feature-dev:code-reviewer', description: '', task: '', startedAt: NOW - DAY });
    expect(habits(b.repo, NOW, 14, null)['review']!.doing).toBe(true);
    const c = db();
    c.repo.upsertSession({ id: 's9', name: 'x', cwd: '/w', branch: '', source: 'cli', startedAt: NOW - DAY, lastEventAt: NOW - DAY, continuesFrom: 's1' } as never);
    expect(habits(c.repo, NOW, 14, null)['resume']!.doing).toBe(true);
  });
});
