import { describe, it, expect } from 'vitest';
import type { LiveSession, Limits } from '@av/shared';
import type { ToolkitReport } from '../src/ingest/toolkit.js';
import { openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import { emptyFacts, historyFacts, scaled, type TipContext, type HistoryFacts } from '../src/tips/context.js';
import { liveRules } from '../src/tips/rules/live.js';
import { historyRules } from '../src/tips/rules/history.js';
import { toolkitRules } from '../src/tips/rules/toolkit.js';
import { pluginRules } from '../src/tips/rules/plugins.js';
import { claudeCodeRules } from '../src/tips/rules/claudeCode.js';
import { RULES } from '../src/tips/catalog.js';

const NOW = Date.parse('2026-12-03T12:00:00Z');
const DAY = 86_400_000;

const agent = (id: string, type: string, model: string, status = 'done') => ({ id, parentId: 'main', type, description: '', task: '', status, startedAt: NOW - 1000, tokens: 0, toolCalls: 0, model }) as never;
const sess = (o: Partial<LiveSession> = {}): LiveSession => ({ id: 's1', name: 'Fix login', cwd: '/w/app', status: 'idle', startedAt: NOW - 3600_000, agents: [], ...o }) as LiveSession;
const toolkit = (o: Partial<ToolkitReport> = {}): ToolkitReport => ({ mcp: [], skillsUsed: [], skillsAvailable: [], plugins: [], hooks: [], hooksConfigured: [], agentTypes: [], effort: [], speed: [], ...o }) as ToolkitReport;
const facts = (o: Partial<HistoryFacts> = {}): HistoryFacts => ({ ...emptyFacts(14), ...o });
const ctx = (o: Partial<TipContext> = {}): TipContext => ({ now: NOW, sessions: [], limits: null, toolkit: null, history: null, catalog: null, asks: new Map(), sessionCount: 50, ...o });
const rules = (hits: { rule: string }[]) => hits.map(h => h.rule);

describe('scaled thresholds', () => {
  it('scale with the window that exists, never below 2', () => {
    expect(scaled(20, 14, 14)).toBe(20);
    expect(scaled(20, 14, 7)).toBe(10);
    expect(scaled(4, 7, 1)).toBe(2);
    expect(scaled(60, 1, 1)).toBe(60);
  });
});

describe('live rules', () => {
  it('ctx-high: ≤ 25% left on an open session; urgent at ≤ 10% when the turn finished', () => {
    const h = liveRules(ctx({ sessions: [sess({ contextLeftPct: 20 })] }));
    expect(h).toEqual([expect.objectContaining({ rule: 'ctx-high', sessionId: 's1', subject: 's1' })]);
    expect(h[0]!.urgent).toBeFalsy();
    expect(h[0]!.why).toMatch(/80% full/);
    expect(liveRules(ctx({ sessions: [sess({ contextLeftPct: 8, status: 'idle' })] }))[0]!.urgent).toBe(true);
    expect(liveRules(ctx({ sessions: [sess({ contextLeftPct: 8, status: 'running' })] }))[0]!.urgent).toBeFalsy();
  });
  it('ctx-high: quiet with room left, on waiting or ended sessions', () => {
    expect(liveRules(ctx({ sessions: [sess({ contextLeftPct: 60 })] }))).toEqual([]);
    expect(liveRules(ctx({ sessions: [sess({ contextLeftPct: 5, status: 'waiting' })] }))).toEqual([]);
    expect(liveRules(ctx({ sessions: [sess({ contextLeftPct: 5, status: 'ended' })] }))).toEqual([]);
  });
  it('ctx-high: a new compaction is a new episode', () => {
    const a = liveRules(ctx({ sessions: [sess({ contextLeftPct: 20, compaction: { at: 1 } })] }))[0]!;
    const b = liveRules(ctx({ sessions: [sess({ contextLeftPct: 20, compaction: { at: 2 } })] }))[0]!;
    expect(a.episode).not.toBe(b.episode);
  });
  it('agents-cheap-search: 3 Explore agents on Opus, not on Haiku', () => {
    const opus = [1, 2, 3].map(i => agent(`a${i}`, 'Explore', 'claude-opus-5-5'));
    expect(rules(liveRules(ctx({ sessions: [sess({ agents: opus })] })))).toEqual(['agents-cheap-search']);
    const haiku = [1, 2, 3].map(i => agent(`a${i}`, 'Explore', 'claude-haiku-5-5'));
    expect(liveRules(ctx({ sessions: [sess({ agents: haiku })] }))).toEqual([]);
    expect(liveRules(ctx({ sessions: [sess({ agents: opus.slice(0, 2) })] }))).toEqual([]);
  });
  it('model-limit-pressure: a window runs out before its reset while Opus does most of the work', () => {
    const limits = { ts: NOW, stale: false, fiveHour: { usedPct: 70, resetsAt: NOW + 7200_000 }, forecast: { fiveHour: { ratePctPerHour: 30, runsOutAt: NOW + 3600_000, beforeReset: true } } } as Limits;
    const h = liveRules(ctx({ limits, history: facts({ opusShare7d: 0.8 }) }));
    expect(h).toEqual([expect.objectContaining({ rule: 'model-limit-pressure', subject: '*', urgent: true })]);
    expect(h[0]!.why).toMatch(/Opus takes 80% of your usage\./);
    expect(liveRules(ctx({ limits, history: facts({ opusShare7d: 0.2 }) }))).toEqual([]);
    const fine = { ...limits, forecast: { fiveHour: { ratePctPerHour: 5, runsOutAt: null, beforeReset: false } } } as Limits;
    expect(liveRules(ctx({ limits: fine, history: facts({ opusShare7d: 0.9 }) }))).toEqual([]);
  });
  it('model-limit-pressure: not on an early, noisy forecast (under 50% used, like the limit warnings) or stale data', () => {
    const at = (usedPct: number, stale = false) => ({ ts: NOW, stale, fiveHour: { usedPct, resetsAt: NOW + 4 * 3600_000 },
      forecast: { fiveHour: { ratePctPerHour: 25, runsOutAt: NOW + 3 * 3600_000, beforeReset: true } } }) as Limits;
    const history = facts({ opusShare7d: 0.99 });
    expect(liveRules(ctx({ limits: at(5), history }))).toEqual([]);
    expect(liveRules(ctx({ limits: at(49), history }))).toEqual([]);
    expect(liveRules(ctx({ limits: at(60, true), history }))).toEqual([]);
    expect(liveRules(ctx({ limits: at(50), history }))).toEqual([expect.objectContaining({ rule: 'model-limit-pressure' })]);
  });
});

describe('history rules', () => {
  const open = [sess()];
  it('ctx-churn: 2 auto compactions in an open session', () => {
    expect(rules(historyRules(ctx({ sessions: open, history: facts({ compactions: new Map([['s1', 2]]) }) })))).toEqual(['ctx-churn']);
    expect(historyRules(ctx({ sessions: open, history: facts({ compactions: new Map([['s1', 1]]) }) }))).toEqual([]);
  });
  it('agents-parallel: 60 searches in one prompt with no sub-agents', () => {
    expect(rules(historyRules(ctx({ sessions: open, history: facts({ searchBursts: new Map([['s1', 64]]) }) })))).toEqual(['agents-parallel']);
    expect(historyRules(ctx({ sessions: open, history: facts({ searchBursts: new Map([['s1', 20]]) }) }))).toEqual([]);
  });
  it('plan-mode: interrupts or denials plus many edits', () => {
    expect(rules(historyRules(ctx({ sessions: open, history: facts({ friction: new Map([['s1', { interrupts: 1, denied: 1, edits: 12 }]]) }) })))).toEqual(['plan-mode']);
    expect(historyRules(ctx({ sessions: open, history: facts({ friction: new Map([['s1', { interrupts: 2, denied: 0, edits: 4 }]]) }) }))).toEqual([]);
  });
  it('tool-errors: the same tool failed 3 times', () => {
    const h = historyRules(ctx({ sessions: open, history: facts({ toolErrors: new Map([['s1', { tool: 'Bash', n: 4 }]]) }) }));
    expect(h).toEqual([expect.objectContaining({ rule: 'tool-errors', episode: 'Bash' })]);
    expect(h[0]!.why).toMatch(/Bash failed 4 times/);
  });
  it('history rules ignore sessions that are not open', () => {
    expect(historyRules(ctx({ sessions: [], history: facts({ compactions: new Map([['s1', 5]]) }) }))).toEqual([]);
  });
  it('model-mix: a week of almost only Opus with many short sessions', () => {
    expect(rules(historyRules(ctx({ history: facts({ opusShare7d: 0.95, shortSessions7d: 8 }) })))).toEqual(['model-mix']);
    // cost-weighted, so it says usage — never "work", which reads like the request count Next for you shows
    expect(historyRules(ctx({ history: facts({ opusShare7d: 0.95, shortSessions7d: 8 }) }))[0]!.why).toMatch(/^Opus took 95% of your usage this week \(weighted by cost\)/);
    expect(historyRules(ctx({ history: facts({ opusShare7d: 0.6, shortSessions7d: 8 }) }))).toEqual([]);
  });
  it('allow-rule: a command asked 5 times; the rule uses the space form', () => {
    const h = historyRules(ctx({ asks: new Map([['npm test', 6]]) }));
    expect(h).toEqual([expect.objectContaining({ rule: 'allow-rule', subject: 'npm test', action: { kind: 'command', text: 'Bash(npm test *)' } })]);
    expect(historyRules(ctx({ asks: new Map([['npm test', 2]]) }))).toEqual([]);
  });
  it('no history yet: only ask-based rules can fire', () => {
    expect(historyRules(ctx({ sessions: open, history: null }))).toEqual([]);
  });
});

describe('toolkit rules', () => {
  const mcp = (name: string, status: string, calls = 0) => ({ name, status, calls, errors: 0, denied: 0, source: 'user', type: null, p50ms: null, sessions: 0, lastUsed: null, statusAt: null, tools: [] });
  it('mcp-failing per server', () => {
    const h = toolkitRules(ctx({ toolkit: toolkit({ mcp: [mcp('github', 'failed', 3), mcp('notion', 'needs auth'), mcp('fs', 'connected', 9)] as never }) }));
    expect(h.filter(x => x.rule === 'mcp-failing').map(x => x.subject).sort()).toEqual(['github', 'notion']);
  });
  it('ctx-mcp-weight: 3 connected servers never used', () => {
    const tk = toolkit({ mcp: [mcp('a', 'connected'), mcp('b', 'connected'), mcp('c', 'connected'), mcp('d', 'connected', 5)] as never });
    expect(toolkitRules(ctx({ toolkit: tk })).find(x => x.rule === 'ctx-mcp-weight')!.why).toMatch(/3 connected MCP servers/);
  });
  it('hook-failing: often failing hooks', () => {
    expect(rules(toolkitRules(ctx({ toolkit: toolkit({ hooks: [{ name: 'PostToolUse', n: 10, fail: 4, avgMs: 20 }] }) })))).toContain('hook-failing');
    expect(rules(toolkitRules(ctx({ toolkit: toolkit({ hooks: [{ name: 'PostToolUse', n: 100, fail: 3, avgMs: 20 }] }) })))).not.toContain('hook-failing');
  });
  it('hook-failing names the command and says why (timeout / exit code)', () => {
    const t = toolkitRules(ctx({ toolkit: toolkit({ hooks: [{ name: 'UserPromptSubmit', n: 54, fail: 54, avgMs: 30034, timedOut: 54, timeoutMs: 30000, command: '~/.config/term/status' }] }) })).find(x => x.rule === 'hook-failing')!;
    expect(t.why).toBe('The UserPromptSubmit hook ~/.config/term/status timed out (30 s) on 54 of 54 runs lately: every prompt waits for it');
    const e = toolkitRules(ctx({ toolkit: toolkit({ hooks: [{ name: 'PreToolUse:Bash', n: 10, fail: 5, avgMs: 20, exitCode: 2, command: 'lint.sh' }] }) })).find(x => x.rule === 'hook-failing')!;
    expect(e.why).toBe('The PreToolUse:Bash hook lint.sh failed (exit 2) on 5 of 10 runs lately: every Bash call waits for it');
  });
  it('skills-none: no plugins and no skills used', () => {
    expect(rules(toolkitRules(ctx({ toolkit: toolkit() })))).toContain('skills-none');
    expect(rules(toolkitRules(ctx({ toolkit: toolkit({ skillsUsed: [{ name: 'x', n: 1, sessions: 1, last: NOW }] }) })))).not.toContain('skills-none');
    expect(rules(toolkitRules(ctx({ toolkit: toolkit(), sessionCount: 0 })))).not.toContain('skills-none'); // a fresh install: no data, no advice
  });
  it('skills-unused: 5 of your own skills never used (built-ins and plugin skills do not count)', () => {
    const own = ['deploy', 'release-notes', 'db-migrate', 'triage', 'perf-check'];
    expect(rules(toolkitRules(ctx({ toolkit: toolkit({ skillsAvailable: [...own, 'init', 'superpowers:brainstorming'], plugins: [{ name: 'p@m', version: null, enabled: true }] }) })))).toContain('skills-unused');
    expect(rules(toolkitRules(ctx({ toolkit: toolkit({ skillsAvailable: own.slice(0, 4), plugins: [{ name: 'p@m', version: null, enabled: true }] }) })))).not.toContain('skills-unused');
  });
  it('skill-adopt: an installed plugin whose skills were never used', () => {
    const tk = toolkit({ plugins: [{ name: 'superpowers@claude-plugins-official', version: '7', enabled: true, installedAt: NOW - 20 * DAY }], skillsAvailable: ['superpowers:brainstorming', 'superpowers:writing-plans'], skillsUsed: [{ name: 'other', n: 1, sessions: 1, last: NOW }] });
    expect(toolkitRules(ctx({ toolkit: tk })).filter(x => x.rule === 'skill-adopt').map(x => x.subject)).toEqual(['superpowers']);
    const fresh = { ...tk, plugins: [{ ...tk.plugins[0]!, installedAt: NOW - 2 * DAY }] };
    expect(toolkitRules(ctx({ toolkit: fresh })).filter(x => x.rule === 'skill-adopt')).toEqual([]);
    const used = { ...tk, skillsUsed: [{ name: 'superpowers:brainstorming', n: 2, sessions: 1, last: NOW }] };
    expect(toolkitRules(ctx({ toolkit: used })).filter(x => x.rule === 'skill-adopt')).toEqual([]);
  });
  it('no toolkit scan yet: nothing', () => {
    expect(toolkitRules(ctx())).toEqual([]);
  });
});

describe('plugin rules', () => {
  const catalog = [{ name: 'typescript-lsp', description: 'TypeScript/JavaScript language server', category: 'development' }, { name: 'commit-commands', description: 'Commands for git commit workflows' }];
  it('plugin-match: work that fits a plugin in the catalog, with its install command and description', () => {
    const h = pluginRules(ctx({ toolkit: toolkit({ plugins: [{ name: 'x@y', version: null, enabled: true }] }), catalog, history: facts({ work: { ...emptyFacts(14).work, ts: 140 } }) }));
    expect(h).toEqual([expect.objectContaining({ rule: 'plugin-match', subject: 'typescript-lsp',
      action: { kind: 'command', text: '/plugin install typescript-lsp@claude-plugins-official' },
      plugin: { name: 'typescript-lsp', description: 'TypeScript/JavaScript language server', category: 'development' } })]);
    expect(h[0]!.why).toMatch(/140 TypeScript/);
  });
  it('never for an installed plugin or one missing from the catalog', () => {
    const work = { ...emptyFacts(14).work, ts: 140, frontend: 90 };
    expect(pluginRules(ctx({ toolkit: toolkit({ plugins: [{ name: 'typescript-lsp@claude-plugins-official', version: '1', enabled: true }] }), catalog, history: facts({ work }) }))).toEqual([]);
  });
  it('no catalog on disk: one tip to add the official marketplace', () => {
    const h = pluginRules(ctx({ toolkit: toolkit({ plugins: [{ name: 'x@y', version: null, enabled: true }] }), catalog: null, history: facts({ work: { ...emptyFacts(14).work, ts: 140 } }) }));
    expect(h).toEqual([expect.objectContaining({ subject: 'marketplace', action: { kind: 'command', text: 'claude plugin marketplace add anthropics/claude-plugins-official' } })]);
  });
  it('a new user with no plugins gets claude-code-setup', () => {
    const h = pluginRules(ctx({ toolkit: toolkit(), catalog: [...catalog, { name: 'claude-code-setup', description: 'Recommends automations' }], history: facts(), sessionCount: 4 }));
    expect(h.map(x => x.subject)).toEqual(['claude-code-setup']);
  });
  it('a shorter window scales the threshold', () => {
    const h = pluginRules(ctx({ toolkit: toolkit({ plugins: [{ name: 'x@y', version: null, enabled: true }] }), catalog, history: facts({ windowDays: 7, work: { ...emptyFacts(7).work, ts: 30 } }) }));
    expect(h.map(x => x.subject)).toEqual(['typescript-lsp']);
  });
});

describe('historyFacts', () => {
  it('an empty DB gives zeros', () => {
    const f = historyFacts(new Repo(openDb(':memory:')), NOW, 14, ['s1']);
    expect(f).toEqual(emptyFacts(14));
  });
  it('counts edits by kind, git commands, compactions, errors and friction for open sessions', () => {
    const repo = new Repo(openDb(':memory:'));
    let i = 0;
    const ev = (o: Record<string, unknown>) => ({ id: `e${i++}`, ts: NOW - DAY, sessionId: 's1', agentId: 'main', ...o }) as never;
    repo.insertEvents([
      ev({ kind: 'prompt', target: 'go' }),
      ...Array.from({ length: 3 }, (_, k) => ev({ kind: 'tool_call', tool: 'Edit', target: `src/a${k}.tsx` })),
      ev({ kind: 'tool_call', tool: 'Write', target: 'tools/x.py' }),
      ev({ kind: 'tool_call', tool: 'Edit', target: 'src/auth/token.ts' }),
      ev({ kind: 'tool_call', tool: 'Bash', target: 'git commit -m x' }),
      ev({ kind: 'tool_call', tool: 'Bash', target: 'gh pr create --fill' }),
      ...Array.from({ length: 5 }, () => ev({ kind: 'tool_call', tool: 'Grep', target: 'foo' })),
      ev({ kind: 'compact', tool: 'Compact', target: 'auto' }),
      ev({ kind: 'compact', tool: 'Compact', target: 'manual' }),
      ev({ kind: 'tool_call', tool: 'Bash', target: 'npm test', callId: 'c1' }),
      ev({ kind: 'tool_result', ok: false, callId: 'c1' }),
      ev({ kind: 'tool_result', interrupted: true, callId: 'c1' }),
      ev({ kind: 'permission_denied', tool: 'Bash' }),
    ]);
    const f = historyFacts(repo, NOW, 14, ['s1']);
    expect(f.work).toMatchObject({ ts: 4, frontend: 3, py: 1, securityPaths: 1, commits: 2, prs: 1 });
    expect(f.compactions.get('s1')).toBe(1);
    expect(f.searchBursts.get('s1')).toBe(5);
    expect(f.toolErrors.get('s1')).toEqual({ tool: 'Bash', n: 1 });
    expect(f.friction.get('s1')).toEqual({ interrupts: 1, denied: 1, edits: 5 });
  });
  it('failing tools: the longest run of failures in a row counts, not failures spread over the session', () => {
    const repo = new Repo(openDb(':memory:'));
    let i = 0;
    const ev = (o: Record<string, unknown>) => ({ id: `e${String(i).padStart(3, '0')}`, ts: NOW - DAY + i++ * 1000, sessionId: 's1', agentId: 'main', ...o }) as never;
    const call = (id: string) => ev({ kind: 'tool_call', tool: 'Bash', target: 'x', callId: id });
    const res = (id: string, ok: boolean) => ev({ kind: 'tool_result', ok, callId: id });
    repo.insertEvents([
      call('a'), res('a', false), call('b'), res('b', true), call('c'), res('c', false), ev({ kind: 'prompt' }), call('d'), res('d', false),
      call('e'), res('e', false), call('f'), res('f', false),
    ]);
    expect(historyFacts(repo, NOW, 14, ['s1']).toolErrors.get('s1')).toEqual({ tool: 'Bash', n: 3 });
  });
});

describe('claude code news', () => {
  const news = (o: Record<string, unknown> = {}) => ({ enabled: true, installed: '2.1.334', latest: '2.1.336', behind: 2, checkedAt: NOW, error: null,
    releases: [{ version: '2.1.336', notes: ['Added search to the command lists in `/help`', 'Fixed a freeze'] }, { version: '2.1.335', notes: ['Added a line'] }], ...o });
  it('a newer Claude Code: one tip per release, with your version, how far behind and what is new', () => {
    const h = claudeCodeRules(ctx({ claudeCode: news() as never }));
    expect(h).toEqual([expect.objectContaining({ rule: 'cc-update', subject: '*', episode: '2.1.336' })]);
    expect(h[0]!.why).toMatch(/You run 2\.1\.334/);
    expect(h[0]!.why).toMatch(/2 newer releases/);
    expect(h[0]!.why).toMatch(/Added search to the command lists in \/help/);
    // plain text: no raw Markdown backticks, and no pointer to "the Tips tab" (it is read on Tips too)
    expect(h[0]!.why).not.toContain('`');
    expect(h[0]!.why).not.toMatch(/Tips tab/);
    expect(h[0]!.why).toMatch(/What’s new in Claude Code lists the rest/);
    expect(RULES['cc-update']!.action).toEqual({ kind: 'command', text: 'claude update' });
  });
  it('nothing when up to date, unknown, or the check is off', () => {
    expect(claudeCodeRules(ctx({ claudeCode: news({ behind: 0, latest: '2.1.334' }) as never }))).toEqual([]);
    expect(claudeCodeRules(ctx({ claudeCode: news({ installed: null, behind: 0 }) as never }))).toEqual([]);
    expect(claudeCodeRules(ctx({ claudeCode: news({ enabled: false }) as never }))).toEqual([]);
    expect(claudeCodeRules(ctx())).toEqual([]);
  });
});
