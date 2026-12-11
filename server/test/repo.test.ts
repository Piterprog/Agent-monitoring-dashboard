import { describe, it, expect, beforeEach } from 'vitest';
import { openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import type { AvEvent, UsageRec } from '@av/shared';

const ev = (id: string, ts: number, p: Partial<AvEvent> = {}): AvEvent => ({ id, ts, sessionId: 'S1', agentId: 'main', kind: 'tool_call', tool: 'Bash', target: 'ls', ...p });
const us = (key: string, ts: number, p: Partial<UsageRec> = {}): UsageRec => ({ key, ts, sessionId: 'S1', agentId: 'main', model: 'claude-opus-5-5', input: 10, output: 20, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 100, costUsd: 0.5, ...p });

let repo: Repo;
beforeEach(() => { repo = new Repo(openDb(':memory:')); });

describe('Repo', () => {
  it('profile: null, then set and get', () => {
    expect(repo.getProfile()).toBeNull();
    const p = repo.setProfile('Alex');
    expect(p.name).toBe('Alex');
    expect(repo.getProfile()?.name).toBe('Alex');
  });

  it('settings defaults and persistence', () => {
    expect(repo.getSettings()).toEqual({ retentionDays: 14, theme: 'light', view: 'graph', sessionFilter: 'all', dailyBudgetUsd: null, notifyApproval: true, notifyFinished: true, notifySound: false, remindEveryMin: 5, alertStuckMin: 10, alertWaitMin: 5, notifyDaySummary: false, daySummaryAt: '18:00', customHost: null, plan: null, planPriceUsd: null, planConfirmed: false, notifyLimits: true, showCost: false, showBackground: false, checkUpdates: true, tips: 'on' });
    repo.updateSettings({ retentionDays: 7 });
    expect(repo.getSettings().retentionDays).toBe(7);
  });

  it('insertEvents dedupes by id', () => {
    expect(repo.insertEvents([ev('a', 1)]).map(e => e.id)).toEqual(['a']);
    expect(repo.insertEvents([ev('a', 1), ev('b', 2)]).map(e => e.id)).toEqual(['b']);
  });

  it('recostUsage re-prices stored rows with the current table (a price fix reaches old usage)', () => {
    repo.insertUsage([us('k1', 1, { costUsd: 9 }), us('k2', 2, { model: 'claude-fable-5-1', cacheRead: 1e6, input: 0, output: 0, costUsd: 1 }), us('k3', 3, { speed: 'fast', input: 0, output: 1e6, cacheRead: 0, costUsd: 20 })]);
    const n = repo.recostUsage(u => (u.model === 'claude-fable-5-1' ? u.cacheRead * 0.25 / 1e6 : u.speed === 'fast' ? u.output * 40 / 1e6 : 9));
    expect(n).toBe(2);
    const c = Object.fromEntries((repo.raw.prepare('SELECT key, cost_usd FROM usage').all() as { key: string; cost_usd: number }[]).map(r => [r.key, r.cost_usd]));
    expect(c).toEqual({ k1: 9, k2: 0.25, k3: 40 });
  });
  it('insertUsage returns only newly inserted', () => {
    expect(repo.insertUsage([us('k1', 1)])).toHaveLength(1);
    expect(repo.insertUsage([us('k1', 1)])).toEqual([]);
  });

  it('sideEvents: the whole conversation’s task list, plans and links, however old (the journal only loads the newest 500)', () => {
    const old = [
      ev('t1', 1, { tool: 'TodoWrite', target: '0/1 done', snippet: '[ ] old' }),
      ev('t2', 2, { tool: 'TodoWrite', target: '1/1 done', snippet: '[x] new' }),
      ev('c1', 3, { tool: 'TaskCreate', target: 'Research' }),
      ev('u1', 4, { tool: 'TaskUpdate', target: '1', snippet: 'completed' }),
      ev('p1', 5, { tool: 'ExitPlanMode', target: 'Plan', snippet: '# Plan' }),
      ev('n1', 6, { kind: 'narration', tool: undefined, target: undefined, snippet: 'PR: https://github.com/a/b/pull/1' }),
      ev('n2', 7, { kind: 'narration', tool: undefined, target: undefined, snippet: 'no link here' }),
      ev('w1', 8, { tool: 'WebFetch', target: 'https://example.com/x' }),
      ev('o1', 9, { sessionId: 'OTHER', tool: 'ExitPlanMode', target: 'Plan', snippet: '# Not this one' }),
    ];
    repo.insertEvents(old);
    repo.insertEvents(Array.from({ length: 600 }, (_, i) => ev(`b${i}`, 100 + i)));
    const ids = repo.sideEvents(['S1'], 'main').map(e => e.id).sort();
    expect(ids).toEqual(['c1', 'n1', 'p1', 't2', 'u1', 'w1']);
  });

  it('sideEvents: every TaskCreate of the conversation (numbering needs them all) and the failed ones’ results', () => {
    repo.insertEvents(Array.from({ length: 700 }, (_, i) => ev(`c${i}`, i + 1, { tool: 'TaskCreate', target: `T${i}`, callId: `k${i}` })));
    repo.insertEvents([ev('bad', 900, { kind: 'tool_result', tool: undefined, target: undefined, callId: 'k3', ok: false }), ev('good', 901, { kind: 'tool_result', tool: undefined, target: undefined, callId: 'k4', ok: true })]);
    const got = repo.sideEvents(['S1'], 'main');
    expect(got.filter(e => e.tool === 'TaskCreate')).toHaveLength(700);
    expect(got.filter(e => e.kind === 'tool_result').map(e => e.id)).toEqual(['bad']);
  });

  it('sideEvents: command results that made or printed a pull request', () => {
    repo.insertEvents([ev('r1', 1, { kind: 'tool_result', tool: undefined, target: undefined, callId: 'x1', ok: true, prs: [{ url: 'https://github.com/a/b/pull/9', number: 9, action: 'created' }] }),
      ev('r2', 2, { kind: 'tool_result', tool: undefined, target: undefined, callId: 'x2', ok: true })]);
    const got = repo.sideEvents(['S1'], 'main');
    expect(got.map(e => e.id)).toEqual(['r1']);
    expect(got[0].prs).toEqual([{ url: 'https://github.com/a/b/pull/9', number: 9, action: 'created' }]);
  });

  it('listEvents text filter matches tool/target, newest first', () => {
    repo.insertEvents([ev('a', 1, { target: 'edit nginx.conf' }), ev('b', 2, { target: 'ls' }), ev('c', 3, { tool: 'nginx-tool' })]);
    expect(repo.listEvents({ text: 'nginx', limit: 10 }).map(e => e.id)).toEqual(['c', 'a']);
  });

  it('a re-parsed event updates what is stored but is not reported as new', () => {
    repo.insertEvents([ev('w', 5, { kind: 'tool_result', ok: true, callId: 'tw', added: 0, removed: 0 })]);
    expect(repo.insertEvents([ev('w', 5, { kind: 'tool_result', ok: true, callId: 'tw', added: 3, removed: 0 })])).toEqual([]);
    expect(repo.listEvents({ limit: 1 })[0]).toMatchObject({ added: 3 });
  });

  it('round-trips optional outcome fields', () => {
    repo.insertEvents([ev('x', 5, { kind: 'tool_result', ok: false, exitCode: 2, durationMs: 120, added: 3, removed: 1, snippet: 'boom', callId: 'tu1' })]);
    expect(repo.listEvents({ limit: 1 })[0]).toMatchObject({ ok: false, exitCode: 2, durationMs: 120, added: 3, removed: 1, snippet: 'boom', callId: 'tu1' });
  });

  it('listSessions folds a dashboard copy into the session it was made from (unfolded: says which one)', () => {
    repo.upsertSession({ id: 'ORIG', name: 'n', cwd: '/c', branch: 'main', source: 'cli', startedAt: 1, lastEventAt: 5 });
    repo.upsertSession({ id: 'COPY', name: 'n', cwd: '/c', branch: 'main', source: 'sdk', startedAt: 1, lastEventAt: 6 });
    repo.setForkOf('COPY', 'ORIG');
    const rows = repo.listSessions({ limit: 10 });
    expect(rows.map(r => r.id)).toEqual(['ORIG']);
    expect(rows[0].branches?.map(b => b.id)).toEqual(['COPY']);
    expect(rows[0].forkOf).toBeUndefined();
    expect(repo.listSessions({ limit: 10 }, { fold: false }).find(r => r.id === 'COPY')!.forkOf).toBe('ORIG');
  });

  it('listSessions with a period: the cost inside the period too, newest activity first', () => {
    repo.upsertSession({ id: 'OLD', name: 'old', cwd: '/c', branch: '', source: 'cli', startedAt: 1, lastEventAt: 100 });
    repo.upsertSession({ id: 'NEW', name: 'new', cwd: '/c', branch: '', source: 'cli', startedAt: 50, lastEventAt: 90 });
    repo.insertUsage([us('a', 10, { sessionId: 'OLD', costUsd: 5 }), us('b', 95, { sessionId: 'OLD', costUsd: 1 }), us('c', 60, { sessionId: 'NEW', costUsd: 2 })]);
    const rows = repo.listSessions({ from: 80, limit: 10 });
    expect(rows.map(r => r.id)).toEqual(['OLD', 'NEW']); // by last activity, not by start
    expect(rows[0]).toMatchObject({ costUsd: 6, periodCostUsd: 1 });
    expect(rows[1]).toMatchObject({ costUsd: 2, periodCostUsd: 0 });
  });

  it('listSessions sums tokens and cost from usage', () => {
    repo.upsertSession({ id: 'S1', name: 'n', cwd: '/c', branch: 'main', source: 'cli', startedAt: 1, lastEventAt: 5 });
    repo.insertUsage([us('k1', 2), us('k2', 3)]);
    const [s] = repo.listSessions({ limit: 10 });
    expect(s.tokens).toBe(2 * 30); // new tokens only: cache reads are re-used context, not new work
    expect(s.cacheReadTokens).toBe(2 * 100);
    expect(s.costUsd).toBeCloseTo(1.0);
  });

  it('getSessionSummary returns the same row listSessions does for one id; null when missing or hidden', () => {
    repo.upsertSession({ id: 'ORIG', name: 'o', cwd: '/c', branch: 'main', source: 'cli', startedAt: 1, lastEventAt: 5, permissionMode: 'auto' });
    repo.upsertSession({ id: 'S1', name: 'n', cwd: '/c', branch: 'main', source: 'sdk', startedAt: 2, lastEventAt: 6 });
    repo.setForkOf('S1', 'GONE'); // a copy whose original is not stored: its own row
    repo.upsertAgent('S1', { id: 'A', parentId: 'main', type: 'Explore', description: 'd', task: '', startedAt: 3 });
    repo.insertUsage([us('k1', 3), us('k2', 4), us('k3', 4, { sessionId: 'ORIG', costUsd: 2 })]);
    const all = repo.listSessions({ limit: 10 });
    expect(repo.getSessionSummary('S1')).toEqual(all.find(r => r.id === 'S1'));
    expect(repo.getSessionSummary('ORIG')).toEqual(all.find(r => r.id === 'ORIG'));
    expect(repo.getSessionSummary('S1')).toMatchObject({ agents: 1, tokens: 60, cacheReadTokens: 200, forkOf: 'GONE' });
    expect(repo.getSessionSummary('NOPE')).toBeNull();
    repo.hideSession('S1', 10);
    expect(repo.getSessionSummary('S1')).toBeNull();
  });

  it('hideSession removes a session from history and its journal, keeps its cost; new activity brings it back', () => {
    repo.upsertSession({ id: 'S1', name: 'n', cwd: '/c', branch: 'main', source: 'cli', startedAt: 1, lastEventAt: 5 });
    repo.upsertAgent('S1', { id: 'A', parentId: 'main', type: 'Explore', description: 'd', task: '', startedAt: 2 });
    repo.insertEvents([ev('e1', 3)]); repo.insertUsage([us('k1', 3)]);
    repo.hideSession('S1', 10);
    expect(repo.listSessions({ limit: 10 })).toEqual([]);
    expect(repo.listEvents({ sessionId: 'S1', limit: 10 })).toEqual([]);
    expect(repo.getSessionAgents('S1')).toEqual([]);
    expect(repo.raw.prepare('SELECT COUNT(*) AS c FROM usage').get()).toMatchObject({ c: 1 });
    expect(repo.hiddenSessions()).toEqual([{ id: 'S1', hiddenAt: 10 }]);
    // the transcript grows again later → it is a live session again
    repo.upsertSession({ id: 'S1', name: 'n', cwd: '/c', branch: 'main', source: 'cli', startedAt: 1, lastEventAt: 20 });
    expect(repo.listSessions({ limit: 10 }).map(x => x.id)).toEqual(['S1']);
  });

  it('archived sessions are listed with when; restoring one brings it back and its transcript is read again', () => {
    repo.upsertSession({ id: 'S1', name: 'Fix login', cwd: '/c', branch: 'main', source: 'cli', startedAt: 1, lastEventAt: 5 });
    repo.upsertSession({ id: 'S2', name: 'Other', cwd: '/c', branch: 'main', source: 'cli', startedAt: 1, lastEventAt: 6 });
    repo.setOffset('/p/-c/S1.jsonl', 900, 900); repo.setOffset('/p/-c/S1/subagents/agent-a.jsonl', 50, 50); repo.setOffset('/p/-c/S2.jsonl', 70, 70);
    repo.hideSession('S1', 10);
    expect(repo.archivedSessions()).toEqual([{ id: 'S1', name: 'Fix login', cwd: '/c', branch: 'main', lastEventAt: 5, archivedAt: 10 }]);
    expect(repo.restoreSession('S1')).toBe(true);
    expect(repo.archivedSessions()).toEqual([]);
    expect(repo.listSessions({ limit: 10 }).map(x => x.id).sort()).toEqual(['S1', 'S2']);
    // its journal was dropped when archived: its files are read again from the start (the other session's are left alone)
    expect(repo.getOffset('/p/-c/S1.jsonl')).toBeNull();
    expect(repo.getOffset('/p/-c/S1/subagents/agent-a.jsonl')).toBeNull();
    expect(repo.getOffset('/p/-c/S2.jsonl')).toEqual({ offset: 70, size: 70 });
    expect(repo.restoreSession('S1')).toBe(false); // not archived
  });

  it('a session keeps the source it started with (a later chat via the SDK does not turn a CLI session into "SDK")', () => {
    repo.upsertSession({ id: 'S1', name: 'n', cwd: '/c', branch: '', source: 'cli', startedAt: 1, lastEventAt: 5 });
    repo.upsertSession({ id: 'S1', name: 'n', cwd: '/c', branch: '', source: 'sdk', startedAt: 1, lastEventAt: 9 });
    expect(repo.listSessions({ limit: 5 })[0].source).toBe('cli');
    repo.upsertSession({ id: 'S2', name: 'n', cwd: '/c', branch: '', source: 'other', startedAt: 1, lastEventAt: 5 });
    repo.upsertSession({ id: 'S2', name: 'n', cwd: '/c', branch: '', source: 'cli', startedAt: 1, lastEventAt: 9 });
    expect(repo.listSessions({ limit: 5 }).find(x => x.id === 'S2')!.source).toBe('cli');
  });

  it('removing a session without a conversation survives the retention purge (until it is older than retention)', () => {
    repo.hideSession('BGONLY', 100);
    repo.purgeBefore(50);
    expect(repo.hiddenSessions().map(h => h.id)).toEqual(['BGONLY']);
    repo.purgeBefore(200);
    expect(repo.hiddenSessions()).toEqual([]);
  });

  it('stores the permission mode and keeps it when a later upsert has none', () => {
    repo.upsertSession({ id: 'S1', name: 'n', cwd: '/c', branch: '', source: 'cli', startedAt: 1, lastEventAt: 5, permissionMode: 'auto' });
    repo.upsertSession({ id: 'S1', name: 'n', cwd: '/c', branch: '', source: 'cli', startedAt: 1, lastEventAt: 6 });
    expect(repo.listSessions({ limit: 5 })[0].permissionMode).toBe('auto');
    repo.upsertSession({ id: 'S1', name: 'n', cwd: '/c', branch: '', source: 'cli', startedAt: 1, lastEventAt: 7, permissionMode: 'plan' });
    expect(repo.listSessions({ limit: 5 })[0].permissionMode).toBe('plan');
  });

  it('purgeBefore removes old rows, keeps new', () => {
    repo.upsertSession({ id: 'S1', name: 'old', cwd: '/c', branch: 'm', source: 'cli', startedAt: 1, lastEventAt: 10 });
    repo.upsertSession({ id: 'S2', name: 'new', cwd: '/c', branch: 'm', source: 'cli', startedAt: 1, lastEventAt: 1000 });
    repo.insertEvents([ev('a', 10), ev('b', 1000)]);
    repo.insertUsage([us('k1', 10), us('k2', 1000)]);
    const r = repo.purgeBefore(500);
    expect(r).toEqual({ events: 1, usage: 1, sessions: 1 });
    expect(repo.listSessions({ limit: 10 }).map(s => s.id)).toEqual(['S2']);
  });

  it('offsets round-trip', () => {
    expect(repo.getOffset('/f')).toBeNull();
    repo.setOffset('/f', 10, 20);
    expect(repo.getOffset('/f')).toEqual({ offset: 10, size: 20 });
  });

  it('agents upsert and read back for a session', () => {
    repo.upsertAgent('S1', { id: 'A1', parentId: 'main', type: 'Explore', description: 'd', task: 't', startedAt: 1, endedAt: 5 });
    repo.upsertAgent('S1', { id: 'A2', parentId: 'A1', type: 'Plan', description: 'd2', task: 't2', startedAt: 2 });
    const ag = repo.getSessionAgents('S1');
    expect(ag.find(a => a.id === 'A1')?.status).toBe('done');
    expect(ag.find(a => a.id === 'A2')).toMatchObject({ parentId: 'A1', status: 'ended' });
  });

  it('a saved "cards" view (removed) falls back to the graph', () => {
    repo.raw.prepare("INSERT INTO settings (key, value) VALUES ('view', '\"cards\"')").run();
    expect(repo.getSettings().view).toBe('graph');
  });

  it('listEvents pages by (ts, id): events sharing one millisecond are neither skipped nor repeated', () => {
    // 1200 events, 600 of them at the very same millisecond
    repo.insertEvents(Array.from({ length: 1200 }, (_, i) => ev(`e${String(i).padStart(4, '0')}`, i < 600 ? 1000 : 1000 + i)));
    const seen: string[] = [];
    let cur: { before?: number; beforeId?: string } = {};
    for (let n = 0; n < 10; n++) {
      const page = repo.listEvents({ sessionId: 'S1', limit: 250, ...cur });
      if (!page.length) break;
      seen.push(...page.map(e => e.id));
      const last = page[page.length - 1];
      cur = { before: last.ts, beforeId: last.id };
    }
    expect(seen).toHaveLength(1200);
    expect(new Set(seen).size).toBe(1200);
  });

  it('listEvents filters by several kinds and searches answer text too', () => {
    repo.insertEvents([ev('p', 1, { kind: 'prompt', tool: undefined, target: 'fix the nginx' }), ev('n', 2, { kind: 'narration', tool: undefined, target: undefined, snippet: 'Done: the Nginx config is fixed' }),
      ev('t', 3, { tool: 'Bash', target: 'ls' }), ev('r', 4, { kind: 'tool_result', tool: undefined, target: undefined, ok: true })]);
    expect(repo.listEvents({ kinds: ['prompt', 'narration'], limit: 10 }).map(e => e.id)).toEqual(['n', 'p']);
    expect(repo.listEvents({ text: 'nginx', limit: 10 }).map(e => e.id)).toEqual(['n', 'p']);
    expect(repo.listEvents({ text: 'ok', limit: 10 }).map(e => e.id)).toEqual([]); // not the JSON keys
  });

  it('listSessions stays quick with 1000 sessions and 100k usage rows', () => {
    const rec: UsageRec[] = [];
    for (let i = 0; i < 1000; i++) {
      repo.upsertSession({ id: `S${i}`, name: `n${i}`, cwd: '/c', branch: '', source: 'cli', startedAt: i, lastEventAt: 20_000 + i });
      for (let k = 0; k < 100; k++) rec.push(us(`k${i}-${k}`, 10_000 + k, { sessionId: `S${i}` }));
    }
    repo.insertUsage(rec);
    const t = performance.now();
    const rows = repo.listSessions({ from: 10_050, limit: 1000 });
    expect(rows).toHaveLength(1000);
    expect(rows[0].periodCostUsd).toBeCloseTo(50 * 0.5);
    expect(performance.now() - t).toBeLessThan(process.env.CI ? 15_000 : 5000); // CI runners (and a busy laptop) are slower
  }, 60_000); // building 100k rows takes a while on its own
});
