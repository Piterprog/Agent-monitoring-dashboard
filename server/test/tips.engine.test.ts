import { describe, it, expect } from 'vitest';
import type { LiveSession, Limits, Settings } from '@av/shared';
import { openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import { LiveState } from '../src/live/liveState.js';
import { TipEngine } from '../src/tips/engine.js';
import type { ToolkitReport } from '../src/ingest/toolkit.js';

const NOW = Date.parse('2026-12-03T12:00:00Z');
const MIN = 60_000, DAY = 86_400_000;
const sess = (o: Partial<LiveSession> = {}): LiveSession => ({ id: 's1', name: 'Fix login', cwd: '/w/app', status: 'idle', startedAt: NOW - 3600_000, agents: [], ...o }) as LiveSession;
const tk = (o: Partial<ToolkitReport> = {}): ToolkitReport => ({ mcp: [], skillsUsed: [{ name: 'x', n: 1, sessions: 1, last: NOW }], skillsAvailable: [], plugins: [], hooks: [], hooksConfigured: [], agentTypes: [], effort: [], speed: [], ...o }) as ToolkitReport;

function setup(o: { settings?: Partial<Settings>; toolkit?: ToolkitReport | null } = {}) {
  const repo = new Repo(openDb(':memory:'));
  if (o.settings) repo.updateSettings(o.settings);
  const engine = new TipEngine({ repo, claudeDir: '/nowhere' });
  engine.setToolkit(() => (o.toolkit === undefined ? null : o.toolkit));
  return { repo, engine };
}
const full = (o: Partial<LiveSession> = {}) => sess({ contextLeftPct: 20, ...o });
const urgentCtx = (o: Partial<LiveSession> = {}) => sess({ contextLeftPct: 8, status: 'idle', ...o });

describe('TipEngine', () => {
  it('the toolkit scan is still running at the first refresh: the habits are counted again as soon as it ends (not 10 minutes later)', async () => {
    const repo = new Repo(openDb(':memory:'));
    const engine = new TipEngine({ repo, claudeDir: '/nowhere' });
    let report: ToolkitReport | null = null;
    let done!: () => void;
    const scan = new Promise<void>(r => { done = r; });
    engine.setToolkit(() => report, () => scan.then(() => { report = tk(); }));
    engine.refreshHistory(NOW);
    const before = engine.library().habits;
    expect(before.plugins).toBeUndefined(); // never guessed without a scan
    done(); await scan; await new Promise(r => setTimeout(r, 0));
    expect(engine.library().habits.plugins).toBeDefined();
  });

  it('engine with empty context: no tips', () => {
    const { engine } = setup();
    expect(engine.evaluate([], null, NOW)).toEqual([]);
  });

  it('turns a hit into a tip with the catalog wording and a stable key', () => {
    const { engine } = setup();
    const [t] = engine.evaluate([full()], null, NOW);
    expect(t).toMatchObject({ rule: 'ctx-high', level: 'tip', topic: 'context', sessionId: 's1', subject: 's1', key: 'ctx-high:s1:0', title: 'Compact at this breakpoint' });
    expect(t!.docUrl).toMatch(/^https:\/\/code\.claude\.com\/docs\//);
    expect(t!.why).toMatch(/80% full/);
  });

  it('dismissed key gone; snooze returns after 24 h', () => {
    const { engine } = setup();
    engine.act('ctx-high:s1:0', 'dismiss', NOW);
    expect(engine.evaluate([full()], null, NOW)).toEqual([]);
    const b = setup();
    b.engine.act('ctx-high:s1:0', 'snooze', NOW);
    expect(b.engine.evaluate([full()], null, NOW + 23 * 3600_000)).toEqual([]);
    expect(b.engine.evaluate([full()], null, NOW + 25 * 3600_000)).toHaveLength(1);
  });

  it('mute hides every key of a rule; unmute restores', () => {
    const { engine } = setup();
    engine.mute('ctx-high');
    expect(engine.evaluate([full(), full({ id: 's2' })], null, NOW)).toEqual([]);
    engine.unmute('ctx-high');
    expect(engine.evaluate([full(), full({ id: 's2' })], null, NOW)).toHaveLength(2);
  });

  it('acted rests that subject only, for 7 days', () => {
    const { engine } = setup();
    engine.evaluate([full(), full({ id: 's2' })], null, NOW);
    engine.act('ctx-high:s1:0', 'acted', NOW);
    expect(engine.evaluate([full(), full({ id: 's2' })], null, NOW).map(t => t.sessionId)).toEqual(['s2']);
    expect(engine.evaluate([full({ compaction: { at: 5 } })], null, NOW + DAY)).toEqual([]); // a new episode still rests
    expect(engine.evaluate([full({ compaction: { at: 5 } })], null, NOW + 8 * DAY)).toHaveLength(1);
  });

  it('urgent ignores an acted rest but not a dismiss', () => {
    const { engine } = setup();
    engine.evaluate([full()], null, NOW);
    engine.act('ctx-high:s1:0', 'acted', NOW);
    expect(engine.evaluate([urgentCtx()], null, NOW).map(t => t.level)).toEqual(['urgent']);
    engine.act('ctx-high:s1:0', 'dismiss', NOW);
    expect(engine.evaluate([urgentCtx()], null, NOW)).toEqual([]);
  });

  it('popup only until shown', () => {
    const { engine } = setup();
    expect(engine.evaluate([urgentCtx()], null, NOW)[0]!.popup).toBe(true);
    engine.act('ctx-high:s1:0', 'shown', NOW);
    const [t] = engine.evaluate([urgentCtx()], null, NOW + 1000);
    expect(t!.popup).toBeFalsy();
    expect(t!.level).toBe('urgent');
  });

  it('toasts: at least 30 minutes apart and at most 3 a day', () => {
    const { engine } = setup();
    engine.act('x:a:0', 'shown', NOW - 10 * MIN);
    expect(engine.evaluate([urgentCtx()], null, NOW)[0]!.popup).toBeFalsy();
    const b = setup();
    for (const [i, t] of [[1, NOW - 5 * 3600_000], [2, NOW - 4 * 3600_000], [3, NOW - 3 * 3600_000]] as const) b.engine.act(`x:${i}:0`, 'shown', t);
    expect(b.engine.evaluate([urgentCtx()], null, NOW)[0]!.popup).toBeFalsy();
  });

  it('no toast within 30 minutes of a limit warning pop-up', () => {
    const { engine } = setup();
    const limits = { ts: NOW, stale: false, warnings: [{ key: 'w', window: 'fiveHour', kind: 'p80', usedPct: 81, resetsAt: NOW + 3600_000, shownAt: NOW - 5 * MIN }] } as unknown as Limits;
    expect(engine.evaluate([urgentCtx()], limits, NOW)[0]!.popup).toBeFalsy();
  });

  it('settings off: nothing; quiet: no pop-up', () => {
    expect(setup({ settings: { tips: 'off' } }).engine.evaluate([urgentCtx()], null, NOW)).toEqual([]);
    const [t] = setup({ settings: { tips: 'quiet' } }).engine.evaluate([urgentCtx()], null, NOW);
    expect(t!.popup).toBeFalsy();
  });

  it('ended and waiting sessions drop their tips', () => {
    const { engine } = setup();
    expect(engine.evaluate([full({ status: 'ended' })], null, NOW)).toEqual([]);
    expect(engine.evaluate([full({ status: 'waiting' })], null, NOW)).toEqual([]);
  });

  it('urgent first, then newest; isNew for fresh tips, at most 5 new non-urgent a day', () => {
    const { engine } = setup();
    const many = Array.from({ length: 7 }, (_, i) => full({ id: `s${i}` }));
    const tips = engine.evaluate([urgentCtx({ id: 'u' }), ...many], null, NOW);
    expect(tips[0]!.level).toBe('urgent');
    expect(tips.filter(t => t.level !== 'urgent' && t.isNew)).toHaveLength(5);
    expect(engine.evaluate([full({ id: 's0' })], null, NOW + 2 * DAY)[0]!.isNew).toBeFalsy();
  });

  it('adopted: a manual compaction rests ctx-high for that session for 30 days', () => {
    const { engine, repo } = setup();
    engine.evaluate([full()], null, NOW);
    expect(engine.evaluate([full({ compaction: { at: NOW, trigger: 'manual' } })], null, NOW + MIN)).toEqual([]);
    expect(repo.tipRests()).toEqual([expect.objectContaining({ rule: 'ctx-high', subject: 's1', reason: 'adopted' })]);
    expect(engine.picked(NOW + MIN)).toEqual([expect.objectContaining({ rule: 'ctx-high' })]);
  });

  it('toolkit rules join in once a scan exists', () => {
    const { engine } = setup({ toolkit: tk({ mcp: [{ name: 'github', status: 'failed', calls: 2, errors: 0, denied: 0, source: 'user', type: null, p50ms: null, sessions: 1, lastUsed: null, statusAt: null, tools: [] }] as never }) });
    engine.refreshHistory(NOW);
    expect(engine.evaluate([], null, NOW).map(t => t.rule)).toEqual(['mcp-failing']);
  });

  it('asks: the same Bash prefix 5 times in 7 days gives allow-rule; older asks drop out', () => {
    const { engine } = setup();
    for (let i = 0; i < 5; i++) engine.noteAsk('Bash', `npm test -- --run t${i}`, NOW - i * MIN);
    engine.noteAsk('Bash', 'npm test -- --run t0', NOW); // the same ask read twice counts once
    engine.noteAsk('Edit', 'src/a.ts', NOW);
    const t = engine.evaluate([], null, NOW).find(x => x.rule === 'allow-rule')!;
    expect(t.action).toEqual({ kind: 'command', text: 'Bash(npm test *)' });
    expect(engine.evaluate([], null, NOW + 8 * DAY).find(x => x.rule === 'allow-rule')).toBeUndefined();
  });
});

describe('TipEngine fixes from review', () => {
  it('never suggests an allow rule for shells, interpreters, sudo, rm, network or chained commands', () => {
    const { engine } = setup();
    const risky = ['rm -rf build', 'bash -c "x"', 'sh script.sh', 'python3 -c "print(1)"', 'node -e 1', 'npx something', 'sudo apt install x', 'curl https://x', 'wget x', 'git push origin main', 'env FOO=1 make', 'eval x', 'npm test && rm -rf x', 'cat a | sh', 'make; rm x', 'cd /tmp'];
    for (const cmd of risky) for (let i = 0; i < 6; i++) engine.noteAsk('Bash', `${cmd} ${i}`, NOW - i * MIN);
    expect(engine.evaluate([], null, NOW).filter(x => x.rule === 'allow-rule')).toEqual([]);
  });
  it('evaluate never runs the DB refresh itself (it runs on its own timer)', () => {
    const { engine } = setup({ toolkit: tk({ mcp: [{ name: 'github', status: 'failed', calls: 2, errors: 0, denied: 0, source: 'user', type: null, p50ms: null, sessions: 1, lastUsed: null, statusAt: null, tools: [] }] as never }) });
    expect(engine.evaluate([], null, NOW)).toEqual([]);
    engine.refreshHistory(NOW);
    expect(engine.evaluate([], null, NOW).map(t => t.rule)).toEqual(['mcp-failing']);
  });
  it('claim: only the first tab to say shown wins the pop-up', () => {
    const { engine } = setup();
    expect(engine.claim('ctx-high:s1:0', NOW)).toBe(true);
    expect(engine.claim('ctx-high:s1:0', NOW + 10)).toBe(false);
    expect(engine.evaluate([urgentCtx()], null, NOW + 20)[0]!.popup).toBeFalsy();
  });
  it('an acted key with a colon in its subject rests that subject', () => {
    const { engine, repo } = setup();
    engine.act('mcp-failing:plugin:x:y:0', 'acted', NOW);
    expect(repo.tipRests()).toEqual([expect.objectContaining({ rule: 'mcp-failing', subject: 'plugin:x:y' })]);
  });
});

describe('TipEngine and the Library', () => {
  it('a tip names the Library entry that teaches it', () => {
    const { engine } = setup();
    const [t] = engine.evaluate([full()], null, NOW);
    expect(t!.learn).toBe('compact');
  });
  it('every rule that names an entry names one that exists', async () => {
    const { RULES, LIBRARY } = await import('../src/tips/catalog.js');
    const ids = new Set(LIBRARY.map(e => e.id));
    for (const r of Object.values(RULES)) if (r.learn) expect([r.rule, ids.has(r.learn)]).toEqual([r.rule, true]);
  });
});

describe('TipEngine housekeeping', () => {
  it('liveKeys are the keys the last evaluation returned', () => {
    const { engine } = setup();
    engine.evaluate([full()], null, NOW);
    expect(engine.liveKeys()).toEqual(['ctx-high:s1:0']);
  });
  it('forgets keys that have not fired for a day (memory stays bounded)', () => {
    const { engine } = setup();
    engine.evaluate([full(), full({ id: 's2' })], null, NOW);
    expect(engine.trackedKeys()).toBe(2);
    engine.evaluate([full()], null, NOW + 2 * DAY);
    expect(engine.trackedKeys()).toBe(1);
  });
  it('the allow-rule tip says the command was asked for, not approved (a denial counts too)', () => {
    const { engine } = setup();
    for (let i = 0; i < 5; i++) engine.noteAsk('Bash', `npm test ${i}`, NOW - i * MIN);
    expect(engine.evaluate([], null, NOW).find(x => x.rule === 'allow-rule')!.why).toMatch(/asked for approval 5 times/);
  });
});

describe('the snapshot', () => {
  it('carries tips when an engine is attached', () => {
    const live = new LiveState(600_000);
    expect(live.snapshot(NOW).tips).toBeUndefined();
    live.tipsFor = () => [{ key: 'k', rule: 'r', level: 'tip', topic: 'context', subject: '*', title: 't', why: 'w', action: { kind: 'command', text: '/x' }, docUrl: 'https://code.claude.com/docs/en/x', firedAt: NOW }];
    expect(live.snapshot(NOW).tips).toHaveLength(1);
  });
});

describe('your Claude Code level in the Library report', () => {
  it('is computed on refresh, recorded once a day, and comes with its history', () => {
    const repo = new Repo(openDb(':memory:'));
    repo.recordSkill('2026-11-30', 10, 2, 20);
    const engine = new TipEngine({ repo, claudeDir: '/nowhere' });
    engine.refreshHistory(NOW);
    const s = engine.library().skill!;
    expect(s.score).toBeGreaterThanOrEqual(0);
    expect(s.rank).toBe('beginner');
    expect(s.history).toEqual([{ day: '2026-11-30', score: 10 }, { day: '2026-12-03', score: s.score }]);
    engine.refreshHistory(NOW + 600_000);
    expect(engine.library().skill!.history).toHaveLength(2);
  });
});
