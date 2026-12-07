import { describe, it, expect } from 'vitest';
import { LiveState } from '../src/live/liveState.js';
import type { AvEvent } from '@av/shared';

const NOW = Date.parse('2026-12-03T09:00:00Z');
const MIN = 60_000;
const sess = (id: string) => ({ id, name: id, cwd: '/w', branch: 'main', source: 'cli' as const, startedAt: NOW - 3_600_000, lastEventAt: NOW - MIN });
const ev = (id: string, ts: number, kind: AvEvent['kind'], sched: AvEvent['sched'], more: Partial<AvEvent> = {}): AvEvent => ({ id, ts, sessionId: 'A', agentId: 'main', kind, sched, ...more });
function mk(open = true) {
  const l = new LiveState(600_000);
  l.applySession(sess('A'));
  l.applyRegistry(open ? [{ pid: 1, sessionId: 'A', cwd: '/w', status: 'idle', startedAt: NOW - 3_600_000, updatedAt: NOW - 1000 }] : []);
  return l;
}
const of = (l: LiveState, now = NOW) => l.snapshot(now).sessions.find(s => s.id === 'A')!.schedules;

const created = [
  ev('c1', NOW - 30 * MIN, 'schedule', { via: 'cron', cron: '*/5 * * * *', recurring: true }, { callId: 'tc1', snippet: 'check the collectors' }),
  ev('c2', NOW - 30 * MIN + 500, 'schedule', { via: 'cron', id: 'j1', human: 'Every 5 minutes', recurring: true, durable: false, nextAt: NOW - 25 * MIN + 47_000, maxAgeMs: 30 * 86_400_000 }, { callId: 'tc1' }),
];

describe('LiveState: scheduled jobs', () => {
  it('a stop asked from the dashboard: the job says so until its next run, which is its last one here', () => {
    const l = mk();
    l.applyEvents(created);
    expect(l.scheduleOf('A', 'j1')?.prompt).toBe('check the collectors');
    expect(l.scheduleOf('A', 'nope')).toBeUndefined();
    expect(l.markScheduleStop('A', 'j1', NOW - 2 * MIN)).toBe(true);
    expect(l.markScheduleStop('A', 'nope', NOW)).toBe(false);
    expect(of(l)![0].stopAsked).toBe(NOW - 2 * MIN);
    l.applyEvents([ev('f1', NOW - MIN, 'schedule_fire', { via: 'cron', id: 'j1' })]);
    expect(of(l)).toBeUndefined();
  });

  it('a stop asked before a restart (the helper keeps it for the hook) still shows, and its run still removes the job', () => {
    const l = new LiveState(600_000);
    l.applyStops([{ sessionId: 'A', id: 'j1', at: NOW - 2 * MIN }]); // read at start, before the transcript is replayed
    l.applySession(sess('A'));
    l.applyRegistry([{ pid: 1, sessionId: 'A', cwd: '/w', status: 'idle', startedAt: NOW - 3_600_000, updatedAt: NOW - 1000 }]);
    l.applyEvents(created);
    expect(of(l)![0].stopAsked).toBe(NOW - 2 * MIN);
    l.applyEvents([ev('f1', NOW - MIN, 'schedule_fire', { via: 'cron', id: 'j1' })]);
    expect(of(l)).toBeUndefined();
  });

  it('a CronCreate job: its cron, words, prompt, first run and expiry; each run counts', () => {
    const l = mk();
    l.applyEvents([...created, ev('f1', NOW - 25 * MIN + 47_000, 'schedule_fire', { via: 'cron', id: 'j1' }), ev('f2', NOW - 20 * MIN + 47_000, 'schedule_fire', { via: 'cron', id: 'j1' })]);
    expect(of(l)).toEqual([{ id: 'j1', via: 'cron', cron: '*/5 * * * *', human: 'Every 5 minutes', prompt: 'check the collectors', recurring: true, durable: false,
      createdAt: NOW - 30 * MIN + 500, firstAt: NOW - 25 * MIN + 47_000, fires: 2, lastFireAt: NOW - 20 * MIN + 47_000, gapMs: 5 * MIN, expiresAt: NOW - 30 * MIN + 500 + 30 * 86_400_000 }]);
  });

  it('the gap between its last two runs is kept (Claude Code runs a job a little early each time, not on the bare cron)', () => {
    const l = mk();
    l.applyEvents([...created, ev('f1', NOW - 10 * MIN, 'schedule_fire', { via: 'cron', id: 'j1' }), ev('f2', NOW - 10 * MIN + 285_000, 'schedule_fire', { via: 'cron', id: 'j1' })]);
    expect(of(l)![0].gapMs).toBe(285_000);
  });

  it('a run of a job is no activity of its own (the turn it starts is)', () => {
    const l = mk();
    l.applyEvents([ev('f1', NOW - 10, 'schedule_fire', { via: 'cron', id: 'j1' })]);
    expect(l.snapshot(NOW).sessions.find(s => s.id === 'A')!.lastEventAt).toBe(NOW - MIN);
  });

  it('CronDelete, expiry, a one-shot that ran, or a closed session: no schedule', () => {
    const del = mk(); del.applyEvents([...created, ev('d', NOW - MIN, 'schedule', { via: 'cron', id: 'j1', stop: true })]);
    expect(of(del)).toBeUndefined();
    const old = mk(); old.applyEvents(created);
    expect(of(old, NOW + 31 * 86_400_000)).toBeUndefined();
    const once = mk();
    once.applyEvents([ev('o1', NOW - 5 * MIN, 'schedule', { via: 'cron', cron: '30 9 3 12 *', recurring: false }, { callId: 'x' }),
      ev('o2', NOW - 5 * MIN, 'schedule', { via: 'cron', id: 'j2', human: 'Once at 9:30', recurring: false, nextAt: NOW + 30 * MIN }, { callId: 'x' })]);
    expect(of(once)).toEqual([expect.objectContaining({ id: 'j2', recurring: false, nextAt: NOW + 30 * MIN, fires: 0 })]);
    once.applyEvents([ev('o3', NOW + 30 * MIN, 'schedule_fire', { via: 'cron', id: 'j2' })]);
    expect(of(once, NOW + 31 * MIN)).toBeUndefined();
    const closed = mk(false); closed.applyEvents(created);
    expect(of(closed)).toBeUndefined();
  });

  it('/loop: the next wake-up and why; a wake-up that passed long ago without a new one, or a stop, ends it', () => {
    const l = mk();
    l.applyEvents([ev('w1', NOW - 40 * MIN, 'schedule', { via: 'loop', id: 'loop', delaySec: 1800, reason: 'waiting for the deploy' }, { callId: 'tw', snippet: '/loop watch RS-1' }),
      ev('w2', NOW - 40 * MIN, 'schedule', { via: 'loop', id: 'loop', nextAt: NOW - 10 * MIN }, { callId: 'tw' }),
      ev('w3', NOW - 10 * MIN, 'schedule_fire', { via: 'loop', id: 'loop' }),
      ev('w4', NOW - 9 * MIN, 'schedule', { via: 'loop', id: 'loop', delaySec: 1200, reason: 'still rolling out' }, { callId: 'tw2', snippet: '/loop watch RS-1' }),
      ev('w5', NOW - 9 * MIN, 'schedule', { via: 'loop', id: 'loop', nextAt: NOW + 11 * MIN }, { callId: 'tw2' })]);
    expect(of(l)).toEqual([{ id: 'loop', via: 'loop', prompt: '/loop watch RS-1', reason: 'still rolling out', recurring: true, createdAt: NOW - 40 * MIN, nextAt: NOW + 11 * MIN, fires: 1, lastFireAt: NOW - 10 * MIN }]);
    expect(of(l, NOW + 30 * MIN)).toBeUndefined();
    l.applyEvents([ev('w6', NOW - 1000, 'schedule', { via: 'loop', id: 'loop', stop: true })]);
    expect(of(l)).toBeUndefined();
  });
});
