import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Ingester } from '../src/ingest/ingester.js';
import { openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import { loadConfig } from '../src/config.js';
import { FALLBACK_PRICES } from '../src/ingest/pricing.js';
import type { AvEvent } from '@av/shared';

const NOW = Date.parse('2026-11-30T12:00:00Z');
const iso = (msAgo: number) => new Date(NOW - msAgo).toISOString();
const H = 3_600_000;

let root: string, proj: string, repo: Repo, ing: Ingester, emitted: AvEvent[];

const asst = (uuid: string, msAgo: number, content: unknown[], msgId = uuid, extra: object = {}) => JSON.stringify({
  type: 'assistant', uuid, timestamp: iso(msAgo), requestId: 'r-' + msgId, cwd: '/w/proj_with_underscore', gitBranch: 'main', entrypoint: 'cli',
  message: { id: msgId, model: 'claude-opus-5-5', content, usage: { input_tokens: 10, output_tokens: 100, cache_read_input_tokens: 1000, cache_creation_input_tokens: 0 } }, ...extra,
});
const user = (uuid: string, msAgo: number, text: string) => JSON.stringify({ type: 'user', uuid, timestamp: iso(msAgo), cwd: '/w/proj_with_underscore', message: { role: 'user', content: text } });
const write = (rel: string, lines: string[]) => { const f = path.join(proj, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, lines.map(l => l + '\n').join('')); return f; };

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'av-ing-'));
  proj = path.join(root, 'projects', '-tmp-proj-with-underscore');
  fs.mkdirSync(path.join(root, 'sessions'), { recursive: true });
  fs.writeFileSync(path.join(root, 'sessions', '111.json'), JSON.stringify({ pid: 111, sessionId: 'S1', cwd: '/w/proj_with_underscore', name: 'My session', status: 'busy', startedAt: NOW - H, updatedAt: NOW - 1000 }));
  write('S1.jsonl', [
    user('p1', 30 * 60_000, 'please research'),
    asst('a1', 29 * 60_000, [{ type: 'tool_use', id: 'toolu_A1', name: 'Agent', input: { description: 'Research', prompt: 'go' } }]),
    asst('a1b', 29 * 60_000, [{ type: 'text', text: 'dup line same message' }], 'a1'),
    asst('a2', 28 * 60_000, [{ type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'curl -H "Authorization: Bearer SECRET123" x' } }]),
  ]);
  write('S1/subagents/agent-A1.jsonl', [
    user('s1', 29 * 60_000, 'Research the topic deeply'),
    asst('s2', 28 * 60_000, [{ type: 'tool_use', id: 'toolu_A2', name: 'Agent', input: { description: 'Nested' } }]),
  ]);
  write('S1/subagents/agent-A1.meta.json', [JSON.stringify({ agentType: 'general-purpose', description: 'Research', toolUseId: 'toolu_A1', finished: false })]);
  write('S1/subagents/agent-A2.jsonl', [user('n1', 27 * 60_000, 'nested task'), asst('n2', 27 * 60_000, [{ type: 'tool_use', id: 'x', name: 'Read', input: { file_path: '/a.ts' } }])]);
  write('S1/subagents/agent-A2.meta.json', [JSON.stringify({ agentType: 'Explore', description: 'Nested', toolUseId: 'toolu_A2', finished: false })]);

  const cfg = { ...loadConfig({ HOME: root }), claudeDir: root, claudeJson: path.join(root, 'none.json') };
  repo = new Repo(openDb(':memory:'));
  ing = new Ingester(cfg, repo, { prices: FALLBACK_PRICES, now: () => NOW });
  emitted = [];
  ing.on('events', (e: AvEvent[]) => emitted.push(...e));
});

describe('Ingester.scanOnce', () => {
  it("a new background run's first lines never reach the browser (its session is hidden in the same commit)", async () => {
    const bp = path.join(root, 'projects', '-tmp-eval');
    fs.mkdirSync(bp, { recursive: true });
    fs.writeFileSync(path.join(bp, 'B1.jsonl'), JSON.stringify({ type: 'user', uuid: 'b1', timestamp: iso(60_000), cwd: '/tmp/eval', message: { role: 'user', content: 'summarize' } }) + '\n');
    await ing.scanOnce();
    expect(emitted.some(e => e.sessionId === 'B1')).toBe(false);
    expect(emitted.some(e => e.sessionId === 'S1')).toBe(true);
  });
  it('creates the session using record cwd (not decoded dir name) and registry name', async () => {
    await ing.scanOnce();
    const [s] = repo.listSessions({ limit: 10 });
    expect(s).toMatchObject({ id: 'S1', name: 'My session', cwd: '/w/proj_with_underscore', branch: 'main', source: 'cli' });
  });

  it('Claude Code\'s recap (away_summary), written while you are away, is no activity: the session\'s last activity stays its turn', async () => {
    fs.appendFileSync(path.join(proj, 'S1.jsonl'), JSON.stringify({ type: 'system', subtype: 'away_summary', uuid: 'aw1', timestamp: iso(25 * 60_000), content: 'You asked me to research.' }) + '\n');
    const metas: any[] = []; ing.on('session', m => metas.push(m));
    await ing.scanOnce();
    expect(metas.filter(m => m.id === 'S1').at(-1).lastEventAt).toBe(NOW - 27 * 60_000); // its newest real line (a sub-agent's), not the recap at 25 min
  });

  it('a restored (un-archived) session is read again: its journal comes back without any new activity', async () => {
    await ing.scanOnce();
    repo.hideSession('S1', NOW);
    expect(repo.listEvents({ sessionId: 'S1', limit: 10 })).toEqual([]);
    await ing.scanOnce(); // nothing changed on disk: nothing read
    expect(repo.listEvents({ sessionId: 'S1', limit: 10 })).toEqual([]);
    repo.restoreSession('S1'); ing.reread('S1');
    await ing.scanOnce();
    expect(repo.listEvents({ sessionId: 'S1', limit: 10 }).length).toBeGreaterThan(0);
    expect(repo.getSessionAgents('S1').length).toBeGreaterThan(0);
  });

  it('a session keeps the folder it started in when it later cd\'s into a subfolder (the project heading does not move)', async () => {
    await ing.scanOnce();
    fs.appendFileSync(path.join(proj, 'S1.jsonl'), JSON.stringify({ type: 'user', uuid: 'cd1', timestamp: iso(10_000), cwd: '/w/proj_with_underscore/helm/deep/collector', message: { role: 'user', content: 'go on' } }) + '\n');
    const again = new Ingester({ ...loadConfig({ HOME: root }), claudeDir: root, claudeJson: path.join(root, 'none.json') }, repo, { prices: FALLBACK_PRICES, now: () => NOW });
    await again.scanOnce();
    expect(repo.listSessions({ limit: 10 })[0].cwd).toBe('/w/proj_with_underscore');
  });

  it('a re-index from the start repairs a folder that drifted before (the first line of the transcript wins)', async () => {
    await ing.scanOnce();
    repo.upsertSession({ ...repo.listSessions({ limit: 10 })[0], cwd: '/w/proj_with_underscore/helm/deep' } as never);
    for (const f of fs.readdirSync(proj, { recursive: true }) as string[]) if (f.endsWith('.jsonl')) repo.setOffset(path.join(proj, f), 0, 0);
    const again = new Ingester({ ...loadConfig({ HOME: root }), claudeDir: root, claudeJson: path.join(root, 'none.json') }, repo, { prices: FALLBACK_PRICES, now: () => NOW });
    await again.scanOnce();
    expect(repo.listSessions({ limit: 10 })[0].cwd).toBe('/w/proj_with_underscore');
  });

  it('a sub-agent working in its own git worktree never moves the session to that folder or branch', async () => {
    await ing.scanOnce();
    const wt = '/w/proj_with_underscore/.claude/worktrees/agent-x';
    const sub = (uuid: string, msAgo: number) => JSON.stringify({ type: 'assistant', uuid, timestamp: iso(msAgo), requestId: 'r-' + uuid, cwd: wt, gitBranch: 'worktree-agent-x', isSidechain: true,
      message: { id: uuid, model: 'claude-opus-5-5', content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } });
    write('S1/subagents/agent-W1.jsonl', [sub('w1', 60_000), sub('w2', 30_000)]);
    write('S1/subagents/agent-W1.meta.json', [JSON.stringify({ agentType: 'general-purpose', description: 'Isolated', finished: false })]);
    // a restart: only the new sub-agent file is unread
    const again = new Ingester({ ...loadConfig({ HOME: root }), claudeDir: root, claudeJson: path.join(root, 'none.json') }, repo, { prices: FALLBACK_PRICES, now: () => NOW });
    await again.scanOnce();
    await ing.scanOnce();
    const [s] = repo.listSessions({ limit: 10 });
    expect(s).toMatchObject({ cwd: '/w/proj_with_underscore', branch: 'main' });
  });

  it('the session carries the latest permission mode (auto mode, plan, …)', async () => {
    fs.appendFileSync(path.join(proj, 'S1.jsonl'), JSON.stringify({ type: 'permission-mode', permissionMode: 'plan', sessionId: 'S1' }) + '\n' + JSON.stringify({ type: 'permission-mode', permissionMode: 'auto', sessionId: 'S1' }) + '\n');
    const metas: any[] = []; ing.on('session', m => metas.push(m));
    await ing.scanOnce();
    expect(repo.listSessions({ limit: 10 })[0].permissionMode).toBe('auto');
    expect(metas.at(-1).permissionMode).toBe('auto');
  });

  it('an open session whose mode line was read before this feature still gets its mode (tail scan once)', async () => {
    const f = path.join(proj, 'S1.jsonl');
    fs.appendFileSync(f, JSON.stringify({ type: 'permission-mode', permissionMode: 'acceptEdits', sessionId: 'S1' }) + '\n');
    await ing.scanOnce(); // reads everything incl. the mode
    // a fresh process with an old database: offsets say "already read", the mode column is empty
    repo.raw.prepare('UPDATE sessions SET permission_mode = NULL').run();
    const ing2 = new Ingester({ ...loadConfig({ HOME: root }), claudeDir: root, claudeJson: path.join(root, 'none.json') }, repo, { prices: FALLBACK_PRICES, now: () => NOW });
    await ing2.scanOnce();
    expect(repo.listSessions({ limit: 10 })[0].permissionMode).toBe('acceptEdits');
  });

  it('dedupes split assistant lines for tokens', async () => {
    await ing.scanOnce();
    const [s] = repo.listSessions({ limit: 10 });
    // main: a1 (deduped with a1b) + a2 = 2 msgs; A1: s2 = 1; A2: n2 = 1 → 4 × 110 new tokens (+ 4 × 1000 cache reads)
    expect(s.tokens).toBe(4 * 110);
    expect(s.cacheReadTokens).toBe(4 * 1000);
    expect(s.costUsd).toBeGreaterThan(0);
  });

  it('links sub-agents to their parent via toolUseId, including nesting', async () => {
    await ing.scanOnce();
    const ag = repo.getSessionAgents('S1');
    expect(ag.find(a => a.id === 'A1')).toMatchObject({ parentId: 'main', type: 'general-purpose', task: 'Research the topic deeply' });
    expect(ag.find(a => a.id === 'A2')).toMatchObject({ parentId: 'A1', type: 'Explore' });
  });

  it('keeps parent links across restarts', async () => {
    await ing.scanOnce();
    const ing2 = new Ingester({ ...loadConfig({ HOME: root }), claudeDir: root, claudeJson: path.join(root, 'none.json') }, repo, { prices: FALLBACK_PRICES, now: () => NOW });
    fs.utimesSync(path.join(proj, 'S1/subagents/agent-A2.meta.json'), new Date(), new Date());
    await ing2.scanOnce();
    expect(repo.getSessionAgents('S1').find(a => a.id === 'A2')?.parentId).toBe('A1');
  });

  it('never stores secrets', async () => {
    await ing.scanOnce();
    const all = JSON.stringify(repo.listEvents({ limit: 1000 }));
    expect(all).not.toContain('SECRET123');
  });

  it('respects retention cutoff on backfill', async () => {
    repo.updateSettings({ retentionDays: 1 });
    write('OLD.jsonl', [user('o1', 3 * 24 * H, 'old prompt'), user('o2', 1 * H, 'recent prompt')]);
    await ing.scanOnce();
    const prompts = repo.listEvents({ kind: 'prompt', limit: 50 }).map(e => e.target);
    expect(prompts).toContain('recent prompt');
    expect(prompts).not.toContain('old prompt');
  });

  it('emits only new events on append, nothing for a partial line', async () => {
    await ing.scanOnce();
    emitted = [];
    const f = path.join(proj, 'S1.jsonl');
    fs.appendFileSync(f, asst('a9', 1000, [{ type: 'tool_use', id: 't9', name: 'Read', input: { file_path: '/new.ts' } }]) + '\n');
    await ing.scanOnce();
    expect(emitted.map(e => e.target)).toEqual(['/new.ts']);
    emitted = [];
    fs.appendFileSync(f, '{"type":"assistant","uuid":"part');
    await ing.scanOnce();
    expect(emitted).toEqual([]);
  });

  it('a background agent still at work stays unfinished across scans and restarts (no stop, no finished flag)', async () => {
    await ing.scanOnce();
    fs.appendFileSync(path.join(proj, 'S1/subagents/agent-A2.jsonl'), JSON.stringify({ type: 'assistant', uuid: 'n3', timestamp: iso(30_000), requestId: 'r-n3', message: { id: 'n3', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'still going' }], usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } }) + '\n');
    await ing.scanOnce();
    const again = new Ingester({ ...loadConfig({ HOME: root }), claudeDir: root, claudeJson: path.join(root, 'none.json') }, repo, { prices: FALLBACK_PRICES, now: () => NOW });
    const seen: { id: string; finished: boolean }[] = [];
    again.on('agent', (_s: string, a: { id: string; finished: boolean }) => seen.push(a));
    await again.scanOnce();
    const a2 = repo.getAgentRow('S1', 'A2')!;
    expect(a2.endedAt ?? undefined).toBeUndefined();
    expect(seen.filter(a => a.id === 'A2').map(a => a.finished)).toEqual([false]);
  });

  it('a background agent stopped with TaskStop counts as finished at once (no 10-minute wait for "no response")', async () => {
    await ing.scanOnce();
    fs.appendFileSync(path.join(proj, 'S1.jsonl'), JSON.stringify({ type: 'queue-operation', operation: 'enqueue', timestamp: iso(60_000), sessionId: 'S1', content: '<task-notification>\n<task-id>A2</task-id>\n<status>killed</status>\n</task-notification>' }) + '\n');
    await ing.scanOnce();
    const a2 = repo.getAgentRow('S1', 'A2')!;
    expect(a2.endedAt).toBe(NOW - 60_000);
    expect(emitted.filter(e => e.kind === 'agent_done').map(e => e.agentId)).toContain('A2');
    // a restart keeps it ended (the stop was read before)
    const again = new Ingester({ ...loadConfig({ HOME: root }), claudeDir: root, claudeJson: path.join(root, 'none.json') }, repo, { prices: FALLBACK_PRICES, now: () => NOW });
    await again.scanOnce();
    expect(repo.getAgentRow('S1', 'A2')!.endedAt).toBe(NOW - 60_000);
  });

  it('emits agent_done once when meta.finished flips', async () => {
    await ing.scanOnce();
    write('S1/subagents/agent-A2.meta.json', [JSON.stringify({ agentType: 'Explore', description: 'Nested', toolUseId: 'toolu_A2', finished: true })]);
    emitted = [];
    await ing.scanOnce();
    await ing.scanOnce();
    expect(emitted.filter(e => e.kind === 'agent_done').map(e => e.agentId)).toEqual(['A2']);
    expect(repo.getSessionAgents('S1').find(a => a.id === 'A2')?.status).toBe('done');
  });

  it('a sub-agent resumed after it finished (SendMessage) ends at its latest hand-back, not its first', async () => {
    const hb = (uuid: string, msAgo: number, id: string) => asst(uuid, msAgo, [{ type: 'tool_use', id, name: 'SubagentHandback', input: { message: 'report' } }]);
    const res = (uuid: string, msAgo: number, id: string) => JSON.stringify({ type: 'user', uuid, timestamp: iso(msAgo), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'delivered' }] } });
    const f = write('S1/subagents/agent-A3.jsonl', [user('q1', 20 * 60_000, 'do QA'), hb('q2', 10 * 60_000, 'hb1'), res('q3', 10 * 60_000 - 400, 'hb1')]);
    write('S1/subagents/agent-A3.meta.json', [JSON.stringify({ agentType: 'general-purpose', description: 'QA', finished: true })]);
    await ing.scanOnce();
    const ended = () => repo.getSessionAgents('S1').find(a => a.id === 'A3')!.endedAt;
    expect(ended()).toBe(NOW - 10 * 60_000 + 400);
    const got: { endedAt?: number }[] = [];
    ing.on('agent', (_s: string, a: { id: string; endedAt?: number }) => { if (a.id === 'A3') got.push(a); });
    // woken by a message: still working — the end stays where it was
    fs.appendFileSync(f, user('q4', 5 * 60_000, 'one more item') + '\n' + asst('q5', 4 * 60_000, [{ type: 'tool_use', id: 'e1', name: 'Edit', input: { file_path: '/a.ts' } }]) + '\n');
    await ing.scanOnce();
    expect(ended()).toBe(NOW - 10 * 60_000 + 400);
    // finished again: the end moves to the second hand-back
    fs.appendFileSync(f, hb('q6', 60_000, 'hb2') + '\n' + res('q7', 60_000 - 300, 'hb2') + '\n');
    await ing.scanOnce();
    expect(ended()).toBe(NOW - 60_000 + 300);
    expect(got.at(-1)?.endedAt).toBe(NOW - 60_000 + 300);
  });

  it('after a restart, re-emitted agents keep their original start time', async () => {
    await ing.scanOnce();
    const before = repo.getSessionAgents('S1').find(a => a.id === 'A1')!.startedAt;
    const ing2 = new Ingester({ ...loadConfig({ HOME: root }), claudeDir: root, claudeJson: path.join(root, 'none.json') }, repo, { prices: FALLBACK_PRICES, now: () => NOW + 3_600_000 });
    const got: { startedAt: number }[] = [];
    ing2.on('agent', (_s: string, a: { id: string; startedAt: number }) => { if (a.id === 'A1') got.push(a); });
    await ing2.scanOnce();
    expect(got[0]?.startedAt).toBe(before);
  });

  it('does not lose lines if saving fails mid-scan (offsets commit with the data)', async () => {
    const orig = repo.insertUsage.bind(repo);
    repo.insertUsage = () => { throw new Error('disk full'); };
    await expect(ing.scanOnce()).rejects.toThrow('disk full');
    repo.insertUsage = orig;
    const ing2 = new Ingester({ ...loadConfig({ HOME: root }), claudeDir: root, claudeJson: path.join(root, 'none.json') }, repo, { prices: FALLBACK_PRICES, now: () => NOW });
    await ing2.scanOnce();
    expect(repo.listEvents({ kind: 'prompt', limit: 10 }).map(e => e.target)).toContain('please research');
    expect(repo.listSessions({ limit: 5 })[0].tokens).toBe(4 * 110);
  });

  it('old untouched files are re-checked at most once a minute, yet picked up after they change', async () => {
    let now = NOW;
    repo.updateSettings({ retentionDays: 1 });
    const f = write('OLD2.jsonl', [user('o1', 3 * 24 * H, 'ancient')]);
    const old = new Date(NOW - 3 * 24 * H);
    fs.utimesSync(f, old, old);
    const ing3 = new Ingester({ ...loadConfig({ HOME: root }), claudeDir: root, claudeJson: path.join(root, 'none.json') }, repo, { prices: FALLBACK_PRICES, now: () => now });
    await ing3.scanOnce();
    const statSpy = vi.spyOn(fs.promises, 'stat');
    await ing3.scanOnce();
    expect(statSpy.mock.calls.some(c => String(c[0]).endsWith('OLD2.jsonl'))).toBe(false);
    statSpy.mockRestore();
    fs.appendFileSync(f, user('o2', 0, 'fresh again') + '\n');
    now += 61_000;
    await ing3.scanOnce();
    expect(repo.listEvents({ kind: 'prompt', limit: 50 }).map(e => e.target)).toContain('fresh again');
  });

  it('a name the user set in the transcript beats the derived registry name', async () => {
    fs.writeFileSync(path.join(root, 'sessions', '111.json'), JSON.stringify({ pid: 111, sessionId: 'S1', cwd: '/w/proj_with_underscore', name: 'derived-name', nameSource: 'derived', status: 'idle', startedAt: NOW - H, updatedAt: NOW - 1000 }));
    fs.appendFileSync(path.join(proj, 'S1.jsonl'), JSON.stringify({ type: 'ai-title', aiTitle: 'AI title', timestamp: iso(2000) }) + '\n' + JSON.stringify({ type: 'custom-title', customTitle: 'My own name', timestamp: iso(1000) }) + '\n');
    const names: string[] = [];
    ing.on('session', (m: { name: string }) => names.push(m.name));
    await ing.scanOnce();
    expect(repo.listSessions({ limit: 5 })[0].name).toBe('My own name');
    expect(names.at(-1)).toBe('My own name');
  });

  it('an automatic (derived) registry name is not used once the transcript gives a name', async () => {
    fs.writeFileSync(path.join(root, 'sessions', '111.json'), JSON.stringify({ pid: 111, sessionId: 'S1', cwd: '/w/proj_with_underscore', name: 'proj-1e', nameSource: 'derived', status: 'busy', startedAt: NOW - H, updatedAt: NOW - 1000 }));
    await ing.scanOnce();
    expect(repo.listSessions({ limit: 5 })[0].name).toBe('proj_with_underscore');
  });

  it('a sub-agent task is kept in full (long briefs are not cut at 500 chars)', async () => {
    const brief = 'Step one.\n\n' + 'x'.repeat(3000) + '\n\nLast line.';
    write('S1/subagents/agent-A3.jsonl', [user('t1', 26 * 60_000, brief), asst('t2', 26 * 60_000, [{ type: 'text', text: 'ok' }])]);
    write('S1/subagents/agent-A3.meta.json', [JSON.stringify({ agentType: 'general-purpose', description: 'Long brief', finished: false })]);
    await ing.scanOnce();
    expect(repo.getSessionAgents('S1').find(a => a.id === 'A3')!.task).toContain('Last line.');
  });

  it('a rename already read before a restart is still honoured', async () => {
    fs.appendFileSync(path.join(proj, 'S1.jsonl'), JSON.stringify({ type: 'custom-title', customTitle: 'Renamed earlier', timestamp: iso(1000) }) + '\n');
    await ing.scanOnce();
    const ing2 = new Ingester({ ...loadConfig({ HOME: root }), claudeDir: root, claudeJson: path.join(root, 'none.json') }, repo, { prices: FALLBACK_PRICES, now: () => NOW });
    fs.appendFileSync(path.join(proj, 'S1.jsonl'), asst('late', 500, [{ type: 'text', text: 'more' }]) + '\n');
    await ing2.scanOnce();
    expect(repo.listSessions({ limit: 5 })[0].name).toBe('Renamed earlier');
  });
});

describe('re-index when the transcript parser changes', () => {
  it('a new parser version re-reads every transcript once, without emitting events twice', async () => {
    await ing.scanOnce();
    const first = emitted.length;
    expect(first).toBeGreaterThan(0);
    // simulate data ingested by an older parser: offsets are stored, results were never extracted
    repo.raw.prepare("DELETE FROM events WHERE kind = 'tool_call' AND tool = 'Read'").run();
    repo.raw.prepare("UPDATE settings SET value = '0' WHERE key = 'parserVersion'").run();
    emitted = [];
    const ing2 = new Ingester({ ...loadConfig({ HOME: root }), claudeDir: root, claudeJson: path.join(root, 'none.json') }, repo, { prices: FALLBACK_PRICES, now: () => NOW });
    ing2.on('events', (e: AvEvent[]) => emitted.push(...e));
    await ing2.start(); ing2.stop();
    // only what was missing comes back, and only it is emitted (live counters must not double)
    expect(emitted.map(e => e.tool)).toEqual(['Read']);
    expect(repo.listEvents({ kind: 'tool_call', limit: 50 }).some(e => e.tool === 'Read')).toBe(true);
  });

  it('the re-index does not bring back the journal of a session removed from the dashboard', async () => {
    await ing.scanOnce();
    repo.hideSession('S1', NOW);
    repo.raw.prepare("UPDATE settings SET value = '0' WHERE key = 'parserVersion'").run();
    const ing2 = new Ingester({ ...loadConfig({ HOME: root }), claudeDir: root, claudeJson: path.join(root, 'none.json') }, repo, { prices: FALLBACK_PRICES, now: () => NOW });
    await ing2.start(); ing2.stop();
    expect(repo.listEvents({ sessionId: 'S1', limit: 50 })).toEqual([]);
  });
});

describe('session start time', () => {
  const stub = (msAgo: number) => [
    JSON.stringify({ type: 'system', subtype: 'informational', uuid: 'sys', timestamp: iso(msAgo), cwd: '/w/x', entrypoint: 'cli', content: 'Your organization may apply…' }),
    JSON.stringify({ type: 'user', uuid: 'cmd', timestamp: iso(msAgo), cwd: '/w/x', message: { role: 'user', content: '<command-name>/resume</command-name>' } }),
  ];
  const mk = () => { const i = new Ingester({ ...loadConfig({ HOME: root }), claudeDir: root, claudeJson: path.join(root, 'none.json') }, repo, { prices: FALLBACK_PRICES, now: () => NOW }); return i; };

  it('is the first real exchange, not a /resume stub written days earlier', async () => {
    write('S9.jsonl', [...stub(5 * 24 * H), user('p9', 2 * H, 'real work starts'), asst('a9', 2 * H - 1000, [{ type: 'text', text: 'ok' }])]);
    await mk().scanOnce();
    expect(repo.listSessions({ limit: 50 }).find(s => s.id === 'S9')!.startedAt).toBe(NOW - 2 * H);
  });

  it('a stub-only start is provisional: the first real exchange later replaces it, also after a restart', async () => {
    const f = write('S8.jsonl', stub(5 * 24 * H));
    await mk().scanOnce();
    expect(repo.listSessions({ limit: 50 }).find(s => s.id === 'S8')!.startedAt).toBe(NOW - 5 * 24 * H);
    fs.appendFileSync(f, [user('p8', H, 'now for real'), asst('a8', H - 1000, [{ type: 'text', text: 'ok' }])].map(l => l + '\n').join(''));
    const metas: any[] = [];
    const i2 = mk(); i2.on('session', m => metas.push(m));
    await i2.scanOnce();
    expect(repo.listSessions({ limit: 50 }).find(s => s.id === 'S8')!.startedAt).toBe(NOW - H);
    expect(metas.find(m => m.id === 'S8')).toMatchObject({ startedAt: NOW - H });
  });
});

describe('Workflow runs (Claude Code\'s Workflow tool)', () => {
  const RUN = 'wf_aa11bb22-c33';
  const wfAgent = (aid: string) => write(`S1/subagents/workflows/${RUN}/agent-${aid}.jsonl`, [user(`${aid}u`, 20 * 60_000, 'PRIVATE BRIEF'), asst(`${aid}a`, 19 * 60_000, [{ type: 'tool_use', id: `${aid}t`, name: 'Read', input: { file_path: '/x.ts' } }])]);
  const wfMeta = (aid: string, label: string, phase: string) => write(`S1/subagents/workflows/${RUN}/agent-${aid}.meta.json`, [JSON.stringify({ agentType: 'workflow-subagent', description: label, workflowPhase: phase, model: 'claude-opus-5-5', inWorkflowRun: true, spawnDepth: 1 })]);
  const jl = (lines: object[]) => write(`S1/subagents/workflows/${RUN}/journal.jsonl`, lines.map(l => JSON.stringify(l)));

  it('their agents are read like sub-agents (tokens count), tagged with their run and phase, and end when the journal has their result', async () => {
    wfAgent('W1'); wfMeta('W1', 'find:graph', 'Find');
    wfAgent('W2'); wfMeta('W2', 'find:chats', 'Find');
    jl([{ type: 'launched' }, { type: 'started', agentId: 'W1', label: 'find:graph', phase: 'Find' }, { type: 'started', agentId: 'W2', label: 'find:chats', phase: 'Find' }, { type: 'result', agentId: 'W1', result: 'PRIVATE RESULT' }]);
    write(`S1/workflows/scripts/audit-${RUN}.js`, ["export const meta = {", "  name: 'audit',", "  phases: [{ title: 'Find' }, { title: 'Verify' }],", "}"]);
    const agents: { sid: string; a: { id: string; finished: boolean; workflowRun?: string; workflowPhase?: string; type: string } }[] = [];
    const runs: { sid: string; run: { id: string; name: string; phases: string[] } }[] = [];
    ing.on('agent', (sid, a) => agents.push({ sid, a }));
    ing.on('workflow', (sid, run) => runs.push({ sid, run }));
    await ing.scanOnce();
    const w1 = agents.filter(x => x.a.id === 'W1').at(-1)!.a, w2 = agents.filter(x => x.a.id === 'W2').at(-1)!.a;
    expect(w1).toMatchObject({ finished: true, workflowRun: RUN, workflowPhase: 'Find', type: 'workflow' });
    expect(w2).toMatchObject({ finished: false, workflowRun: RUN });
    expect(runs.at(-1)).toMatchObject({ sid: 'S1', run: { id: RUN, name: 'audit', phases: ['Find', 'Verify'] } });
    expect(emitted.some(e => e.agentId === 'W2' && e.kind === 'tool_call')).toBe(true); // its activity reaches the session (no false "No response")
    // the second agent hands back later: the next scan ends it
    fs.appendFileSync(path.join(proj, `S1/subagents/workflows/${RUN}/journal.jsonl`), JSON.stringify({ type: 'result', agentId: 'W2' }) + '\n');
    await ing.scanOnce();
    expect(agents.filter(x => x.a.id === 'W2').at(-1)!.a.finished).toBe(true);
    expect(JSON.stringify(runs)).not.toContain('PRIVATE');
  });
  it('a killed run ends its agents, but one that never handed back gets no "Done" in the journal', async () => {
    wfAgent('W1'); wfMeta('W1', 'fix:backend', 'Backend');
    jl([{ type: 'started', agentId: 'W1', label: 'fix:backend', phase: 'Backend' }]);
    write(`S1/workflows/${RUN}.json`, [JSON.stringify({ workflowName: 'fix', status: 'killed', startTime: NOW - 20 * 60_000, durationMs: 6800, phases: [{ title: 'Backend' }],
      workflowProgress: [{ type: 'workflow_agent', agentId: 'W1', label: 'fix:backend', phaseTitle: 'Backend', state: 'progress' }] })]);
    const agents: { a: { id: string; finished: boolean } }[] = [];
    ing.on('agent', (_sid, a) => agents.push({ a }));
    await ing.scanOnce();
    expect(agents.filter(x => x.a.id === 'W1').at(-1)!.a.finished).toBe(true);
    expect(emitted.some(e => e.agentId === 'W1' && e.kind === 'agent_done')).toBe(false);
  });
  it('a run with no script of its own (resumed from another) is named by the Workflow call that started it', async () => {
    fs.appendFileSync(path.join(proj, 'S1.jsonl'), asst('wfc', 25 * 60_000, [{ type: 'tool_use', id: 'toolu_wf', name: 'Workflow', input: { scriptPath: '/h/.claude/projects/x/S1/workflows/scripts/fix-all-wf_old00000-000.js', resumeFromRunId: 'wf_old00000-000' } }]) + '\n');
    wfAgent('W1'); wfMeta('W1', 'fix:a', 'Areas');
    jl([{ type: 'started', agentId: 'W1', label: 'fix:a', phase: 'Areas' }]);
    const runs: { run: { name: string } }[] = [];
    ing.on('workflow', (_sid, run) => runs.push({ run }));
    await ing.scanOnce();
    await ing.scanOnce();
    expect(runs.at(-1)!.run.name).toBe('fix-all');
  });
});

