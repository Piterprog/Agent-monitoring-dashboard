import { describe, it, expect } from 'vitest';
import { dueWarnings } from '../src/live/limitWarnings.js';
import { openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import type { Limits } from '@av/shared';

const NOW = Date.parse('2026-11-30T14:00:00Z'), H = 3_600_000, RESET = NOW + 2 * H;
const lim = (usedPct: number, p: Partial<Limits> = {}): Limits => ({ ts: NOW, fiveHour: { usedPct, resetsAt: RESET }, stale: false, ...p });

describe('dueWarnings', () => {
  it('82% → 80% warning', () => { expect(dueWarnings(lim(82), NOW).map(w => w.kind)).toEqual(['p80']); });
  it('96% → 80% and 95% warnings', () => { expect(dueWarnings(lim(96), NOW).map(w => w.kind)).toEqual(['p80', 'p95']); });
  it('60% and running out before the reset → early warning', () => {
    const w = dueWarnings(lim(60, { forecast: { fiveHour: { ratePctPerHour: 40, runsOutAt: NOW + H, beforeReset: true } } }), NOW);
    expect(w).toMatchObject([{ kind: 'early', window: 'fiveHour', usedPct: 60, resetsAt: RESET, runsOutAt: NOW + H }]);
  });
  it('40% running out before the reset → nothing yet (too early to be useful)', () => {
    expect(dueWarnings(lim(40, { forecast: { fiveHour: { ratePctPerHour: 80, runsOutAt: NOW + H, beforeReset: true } } }), NOW)).toEqual([]);
  });
  it('stale readings never warn', () => { expect(dueWarnings(lim(99, { stale: true }), NOW)).toEqual([]); });
  it('the key names the window, its reset and the kind', () => { expect(dueWarnings(lim(82), NOW)[0].key).toBe(`fiveHour:${RESET}:p80`); });
});

describe('warning store', () => {
  it('stored once, pending until shown, shown twice is fine, gone after the reset', () => {
    const repo = new Repo(openDb(':memory:'));
    const [w] = dueWarnings(lim(82), NOW);
    repo.addWarning(w, NOW); repo.addWarning(w, NOW + 1000);
    expect(repo.pendingWarnings(NOW).map(x => x.key)).toEqual([w.key]);
    expect(repo.markWarningShown(w.key, NOW)).toBe(true);
    expect(repo.markWarningShown(w.key, NOW + 5)).toBe(true);
    expect(repo.pendingWarnings(NOW)).toEqual([]);
    // still active for the in-app line, now marked as shown (first ack wins)
    expect(repo.activeWarnings(NOW)).toMatchObject([{ key: w.key, shownAt: NOW }]);
    const [v] = dueWarnings(lim(96), NOW).filter(x => x.kind === 'p95');
    repo.addWarning(v, NOW);
    expect(repo.pendingWarnings(RESET + 1)).toEqual([]);
  });
});

import { trackLimits } from '../src/live/limitsTrack.js';
describe('limit warnings follow the plan', () => {
  it('a plan account: warnings from limits.json are stored and delivered', () => {
    const repo = new Repo(openDb(':memory:'));
    const out = trackLimits(repo, lim(96), NOW, { warn: true })!;
    expect(out.warnings!.map(w => w.kind)).toEqual(expect.arrayContaining(['p80', 'p95']));
  });
  it('an API key (per-token): readings are kept, but no warning is created or delivered — not even an old one', () => {
    const repo = new Repo(openDb(':memory:'));
    trackLimits(repo, lim(82), NOW - 1000, { warn: true });
    const out = trackLimits(repo, lim(96), NOW, { warn: false })!;
    expect(out.fiveHour!.usedPct).toBe(96);
    expect(out.warnings).toBeUndefined();
    expect(repo.activeWarnings(NOW).map(w => w.kind)).not.toContain('p95');
  });
  it('no limits.json → nothing, whatever the plan', () => {
    expect(trackLimits(new Repo(openDb(':memory:')), null, NOW, { warn: true })).toBeNull();
  });
});

describe('a limit reset early (Anthropic resets your limits before the scheduled time)', () => {
  // the real readings of 2026-12-06: the week at 98–99 %, then 0 % at 06:29 UTC — 9½ h before its 16:00 reset
  const WEEK_RESET = Date.parse('2026-12-06T16:00:00Z'), T = (hm: string) => Date.parse(`2026-12-06T${hm}:00Z`);
  const wk = (ts: number, usedPct: number): Limits => ({ ts, sevenDay: { usedPct, resetsAt: WEEK_RESET }, stale: false });
  const feed = (repo: Repo, list: [string, number][]) => { let out: Limits | null = null; for (const [hm, p] of list) out = trackLimits(repo, wk(T(hm), p), T(hm), { warn: true }); return out!; };
  it('the week shows its new, low %, not the 99 % from before the reset — and says it was reset early', () => {
    const repo = new Repo(openDb(':memory:'));
    const out = feed(repo, [['05:38', 85], ['06:05', 98], ['06:09', 99], ['06:29', 0], ['06:34', 1], ['06:37', 2]]);
    expect(out.sevenDay!.usedPct).toBe(2);
    expect(out.earlyReset?.sevenDay).toEqual({ at: T('06:29'), fromPct: 99 });
    // good news, said once: a "reset" warning for that window
    // the 95 % warning from before the reset no longer applies to this window
    expect(out.warnings!.filter(w => w.window === 'sevenDay' && (w.kind === 'p95' || w.kind === 'p80'))).toEqual([]);
    expect(out.warnings!.filter(w => w.kind === 'reset')).toEqual([expect.objectContaining({ window: 'sevenDay', resetsAt: WEEK_RESET })]);
  });
  it('an idle session that still reports the old 99 % after the reset does not bring it back', () => {
    const repo = new Repo(openDb(':memory:'));
    const out = feed(repo, [['06:05', 98], ['06:09', 99], ['06:29', 0], ['06:34', 1], ['06:40', 99], ['06:41', 3]]);
    expect(out.sevenDay!.usedPct).toBe(3);
    expect(feed(repo, [['06:42', 99]]).sevenDay!.usedPct).toBe(3); // the newest reading itself is the stale one
  });
  it('one low reading alone is not a reset (an idle session of the previous window): it needs a second one', () => {
    const repo = new Repo(openDb(':memory:'));
    const out = feed(repo, [['06:05', 98], ['06:09', 99], ['06:29', 0]]);
    expect(out.sevenDay!.usedPct).toBe(99);
    expect(out.earlyReset).toBeUndefined();
  });
  it('the usual jitter between sessions (86 ↔ 95) is no reset', () => {
    const repo = new Repo(openDb(':memory:'));
    const out = feed(repo, [['05:00', 95], ['05:10', 86], ['05:20', 95], ['05:30', 86]]);
    expect(out.sevenDay!.usedPct).toBe(95);
    expect(out.earlyReset).toBeUndefined();
  });
});
