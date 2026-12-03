import { describe, it, expect } from 'vitest';
import { hydrate } from '../src/index.js';
import { openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import { LiveState } from '../src/live/liveState.js';

const NOW = Date.parse('2026-11-30T12:00:00Z');
const DAY = 86_400_000;

describe('hydrate', () => {
  it('a session idle for days but still open in a terminal keeps its tokens, cost, model and last action after a restart', () => {
    const repo = new Repo(openDb(':memory:'));
    repo.upsertSession({ id: 'OLD', name: 'old but open', cwd: '/w', branch: '', source: 'cli', startedAt: NOW - 5 * DAY, lastEventAt: NOW - 4 * DAY });
    repo.insertUsage([{ key: 'k', ts: NOW - 4 * DAY, sessionId: 'OLD', agentId: 'main', model: 'claude-opus-5-5', input: 10, output: 20, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 970, costUsd: 1.5 }]);
    repo.insertEvents([{ id: 'e', ts: NOW - 4 * DAY, sessionId: 'OLD', agentId: 'main', kind: 'tool_call', tool: 'Bash', target: 'ls' }]);
    const live = new LiveState(600_000);
    hydrate(repo, live, NOW, 14);
    live.applyRegistry([{ pid: 9, sessionId: 'OLD', cwd: '/w', status: 'idle', startedAt: NOW - 5 * DAY, updatedAt: NOW - 4 * DAY }]);
    const s = live.snapshot(NOW).sessions.find(x => x.id === 'OLD')!;
    expect(s).toMatchObject({ tokens: 30, cacheReadTokens: 970, costUsd: 1.5, model: 'claude-opus-5-5' });
    expect(s.agents.find(a => a.id === 'main')!.last).toMatchObject({ tool: 'Bash' });
  });

  it('tool-call counts come from the whole DB, not only the replayed tail of events', () => {
    const repo = new Repo(openDb(':memory:'));
    repo.upsertSession({ id: 'S', name: 's', cwd: '/w', branch: '', source: 'cli', startedAt: NOW - DAY, lastEventAt: NOW - 1000 });
    repo.upsertAgent('S', { id: 'X', parentId: 'main', type: 'general-purpose', description: 'old helper', task: '', startedAt: NOW - DAY });
    const evs = [];
    for (let i = 0; i < 20; i++) evs.push({ id: 'x' + i, ts: NOW - DAY + i, sessionId: 'S', agentId: 'X', kind: 'tool_call' as const, tool: 'Bash' });
    for (let i = 0; i < 1100; i++) evs.push({ id: 'm' + i, ts: NOW - 50_000 + i, sessionId: 'S', agentId: 'main', kind: 'tool_call' as const, tool: 'Read' });
    repo.insertEvents(evs);
    const live = new LiveState(600_000);
    hydrate(repo, live, NOW, 14);
    const s = live.snapshot(NOW).sessions.find(x => x.id === 'S')!;
    expect(s.agents.find(a => a.id === 'X')!.toolCalls).toBe(20);
    expect(s.agents.find(a => a.id === 'main')!.toolCalls).toBe(1100);
  });

  it('a stored compaction newer than the last main request shows as compacted after a restart, even under a long event tail', () => {
    const repo = new Repo(openDb(':memory:'));
    repo.upsertSession({ id: 'S', name: 's', cwd: '/w', branch: '', source: 'cli', startedAt: NOW - DAY, lastEventAt: NOW - 1000 });
    repo.insertUsage([{ key: 'k', ts: NOW - 3 * DAY, sessionId: 'S', agentId: 'main', model: 'claude-opus-5-5', input: 0, output: 20, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 970_000, costUsd: 1 }]);
    const evs = [{ id: 'cb:compact', ts: NOW - 2 * DAY, sessionId: 'S', agentId: 'main', kind: 'compact' as const, tool: 'Compact', target: 'manual', snippet: 'manual' }];
    for (let i = 0; i < 1100; i++) evs.push({ id: 'x' + i, ts: NOW - DAY + i, sessionId: 'S', agentId: 'X', kind: 'tool_call' as never, tool: 'Read', target: '', snippet: '' });
    repo.insertEvents(evs);
    const live = new LiveState(600_000);
    hydrate(repo, live, NOW, 14);
    const s = live.snapshot(NOW).sessions.find(x => x.id === 'S')!;
    expect(s.contextPct).toBeUndefined();
    expect(s.compaction).toEqual({ at: NOW - 2 * DAY, trigger: 'manual', pending: true });
  });

  it('a start time stored before it could be checked is provisional: the re-read real start replaces it live', () => {
    const repo = new Repo(openDb(':memory:'));
    repo.upsertSession({ id: 'S', name: 's', cwd: '/w', branch: '', source: 'cli', startedAt: NOW - 29 * DAY, lastEventAt: NOW - 1000 });
    repo.raw.prepare('UPDATE sessions SET started_provisional = NULL').run(); // a row from before the column existed
    const live = new LiveState(600_000);
    hydrate(repo, live, NOW, 30);
    live.applySession({ id: 'S', name: 's', cwd: '/w', branch: '', source: 'cli', startedAt: NOW - 7 * DAY, lastEventAt: NOW - 1000 });
    expect(live.snapshot(NOW).sessions.find(x => x.id === 'S')!.startedAt).toBe(NOW - 7 * DAY);
  });

  it('scheduled jobs and their runs come back after a restart, even under a long event tail, each run counted once', () => {
    const repo = new Repo(openDb(':memory:'));
    repo.upsertSession({ id: 'S', name: 's', cwd: '/w', branch: '', source: 'cli', startedAt: NOW - DAY, lastEventAt: NOW - 1000 });
    const evs: any[] = [
      { id: 'c1', ts: NOW - DAY, sessionId: 'S', agentId: 'main', kind: 'schedule', callId: 't', snippet: 'check it', sched: { via: 'cron', cron: '*/10 * * * *', recurring: true } },
      { id: 'c2', ts: NOW - DAY + 1, sessionId: 'S', agentId: 'main', kind: 'schedule', callId: 't', sched: { via: 'cron', id: 'j1', human: 'Every 10 minutes', recurring: true, nextAt: NOW - DAY + 600_000 } },
      { id: 'f1', ts: NOW - DAY + 600_000, sessionId: 'S', agentId: 'main', kind: 'schedule_fire', sched: { via: 'cron', id: 'j1' } },
      { id: 'f2', ts: NOW - 2000, sessionId: 'S', agentId: 'main', kind: 'schedule_fire', sched: { via: 'cron', id: 'j1' } },
    ];
    for (let i = 0; i < 1100; i++) evs.push({ id: 'm' + i, ts: NOW - 50_000 + i, sessionId: 'S', agentId: 'main', kind: 'tool_call', tool: 'Read' });
    repo.insertEvents(evs);
    const live = new LiveState(600_000);
    hydrate(repo, live, NOW, 14);
    live.applyRegistry([{ pid: 9, sessionId: 'S', cwd: '/w', status: 'idle', startedAt: NOW - DAY, updatedAt: NOW - 1000 }]);
    expect(live.snapshot(NOW).sessions.find(x => x.id === 'S')!.schedules).toEqual([expect.objectContaining({ id: 'j1', cron: '*/10 * * * *', prompt: 'check it', fires: 2, lastFireAt: NOW - 2000 })]);
  });
});

