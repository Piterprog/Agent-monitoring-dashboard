import { describe, it, expect } from 'vitest';
import { LiveState } from '../src/live/liveState.js';
import type { UsageRec } from '@av/shared';

const NOW = Date.parse('2026-11-30T12:00:00Z'), H = 3_600_000;
const reg = (sessionId: string, status: 'idle' | 'busy', pid = 1) => ({ pid, sessionId, cwd: '/w', status, startedAt: NOW - 1e6, updatedAt: NOW - 60_000 });
const sess = (id: string, last = NOW - 1000) => ({ id, name: id, cwd: '/w', branch: 'main', source: 'cli' as const, startedAt: NOW - 1e6, lastEventAt: last });
const use = (p: Partial<UsageRec>): UsageRec => ({ key: Math.random().toString(), ts: NOW - 1000, sessionId: 'ORIG', agentId: 'main', model: 'claude-opus-5-5', input: 10, output: 100, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 890, costUsd: 0.5, ...p });

describe('cards QA', () => {
  it('a closed session continued by a dashboard chat is Completed for 2 h, then Closed again (it has no process)', () => {
    const at = (h: number) => {
      const l = new LiveState(600_000);
      l.applySession(sess('S', NOW - 5 * H));
      l.applyRegistry([]);
      l.setChat('S', true, NOW - h * H - 60_000);
      l.setChat('S', false, NOW - h * H);
      return l.snapshot(NOW).sessions[0]?.status;
    };
    expect(at(1)).toBe('idle');
    expect(at(3)).toBe('ended');
  });

  it("a card folded with its chat branch: the main agent's model is the newest part's (as the card says)", () => {
    const l = new LiveState(600_000);
    l.applySession(sess('ORIG', NOW - 30 * 60_000));
    l.applyRegistry([reg('ORIG', 'idle')]);
    l.setForkOf('COPY', 'ORIG');
    l.applySession({ ...sess('COPY', NOW - 5000), source: 'sdk', continuesFrom: 'ORIG' } as never);
    l.applyUsage([use({ sessionId: 'ORIG', ts: NOW - 60_000, speed: 'fast', effort: 'high' }), use({ sessionId: 'COPY', model: 'claude-haiku-5-5' })]);
    const s = l.snapshot(NOW).sessions[0];
    const main = s.agents.find(a => a.id === 'main')!;
    expect(s.model).toBe('claude-haiku-5-5');
    expect(main.model).toBe('claude-haiku-5-5');
    expect(main.fast).toBeUndefined();
    expect(main.effort).toBeUndefined();
  });

  it('the 1M window a long Opus conversation earned is not kept after a switch to a 200k model', () => {
    const l = new LiveState(600_000);
    l.applySession(sess('S'));
    l.applyRegistry([reg('S', 'busy')]);
    l.applyUsage([use({ sessionId: 'S', ts: NOW - 60_000, model: 'claude-opus-5-5', input: 300_000, cacheRead: 0 }), use({ sessionId: 'S', ts: NOW - 1000, model: 'claude-sonnet-4-5', input: 30_000, cacheRead: 0 })]);
    expect(Math.round(l.snapshot(NOW).sessions[0].contextPct!)).toBe(15);
  });
});
