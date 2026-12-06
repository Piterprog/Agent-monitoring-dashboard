import { describe, it, expect, vi } from 'vitest';
import type { LimitWarning } from '@av/shared';
import { warningText, deliverWarnings } from './limitAlerts';

const at = (h: number, m: number) => { const d = new Date(); d.setHours(h, m, 0, 0); return d.getTime(); };
const w = (p: Partial<LimitWarning>): LimitWarning => ({ key: 'fiveHour:1:p80', window: 'fiveHour', kind: 'p80', usedPct: 82.3, resetsAt: at(18, 0), ...p });

describe('warningText', () => {
  it('80%', () => { expect(warningText(w({}), Date.now())).toEqual({ title: '5-hour session limit at 82%', body: 'resets 18:00 · Agent Monitor' }); });
  it('95%', () => { expect(warningText(w({ kind: 'p95', usedPct: 96 }), Date.now()).title).toBe('5-hour session limit at 96% — almost out'); });
  it('runs out early', () => { expect(warningText(w({ kind: 'early', usedPct: 60, runsOutAt: at(16, 40) }), Date.now()).title).toBe('5-hour session limit runs out ≈16:40, before the 18:00 reset'); });
  it('reset early: good news', () => { expect(warningText(w({ window: 'sevenDay', kind: 'reset', usedPct: 1.4 }), Date.now())).toEqual({ title: 'Weekly limit (all models) was reset early — now 1% used', body: 'next reset 18:00 · Agent Monitor' }); });
  it('a reset is told on its own, never swallowed by a warning of the same window', () => {
    const notify = vi.fn(), ack = vi.fn();
    deliverWarnings([w({ key: 'a', window: 'sevenDay', kind: 'p95', usedPct: 96 }), w({ key: 'b', window: 'sevenDay', kind: 'reset', usedPct: 1 })], { notify, ack, enabled: true, seen: new Set(), now: 0 });
    expect(notify.mock.calls.map(c => c[1].kind).sort()).toEqual(['p95', 'reset']);
  });
  it('weekly', () => { expect(warningText(w({ window: 'sevenDay' }), Date.now()).title).toBe('Weekly limit (all models) at 82%'); });
});

describe('deliverWarnings', () => {
  it('notifies and acknowledges each warning once', () => {
    const notify = vi.fn(), ack = vi.fn(), seen = new Set<string>();
    deliverWarnings([w({}), w({ key: 'k2', window: 'sevenDay', kind: 'p95', usedPct: 96 })], { notify, ack, enabled: true, seen, now: 0 });
    deliverWarnings([w({})], { notify, ack, enabled: true, seen, now: 0 });
    expect(notify).toHaveBeenCalledTimes(2);
    expect(ack.mock.calls.map(c => c[0])).toEqual(['fiveHour:1:p80', 'k2']);
  });
  it('a warning another tab already showed is not notified again', () => {
    const notify = vi.fn();
    deliverWarnings([w({ shownAt: 5 })], { notify, ack: vi.fn(), enabled: true, seen: new Set(), now: 0 });
    expect(notify).not.toHaveBeenCalled();
  });
  it('a warning whose window already reset is never notified', () => {
    const notify = vi.fn(), ack = vi.fn();
    deliverWarnings([w({ resetsAt: 1000 })], { notify, ack, enabled: true, seen: new Set(), now: 2000 });
    expect(notify).not.toHaveBeenCalled();
  });
  it('acknowledged only when it could really be shown (no permission, no sound → left for another tab or visit)', () => {
    const ack = vi.fn();
    deliverWarnings([w({})], { notify: () => false, ack, enabled: true, seen: new Set(), now: 0 });
    expect(ack).not.toHaveBeenCalled();
  });
  it('a jump: only the most severe new warning per window is shown, the lesser ones are acknowledged silently', () => {
    const notify = vi.fn(), ack = vi.fn();
    deliverWarnings([w({}), w({ key: 'fiveHour:1:p95', kind: 'p95', usedPct: 96 })], { notify, ack, enabled: true, seen: new Set(), now: 0 });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0].title).toBe('5-hour session limit at 96% — almost out');
    expect(ack.mock.calls.map(c => c[0]).sort()).toEqual(['fiveHour:1:p80', 'fiveHour:1:p95']);
  });
  it('severity is p95 > early > p80, chosen per window', () => {
    const notify = vi.fn(), ack = vi.fn();
    deliverWarnings([
      w({ key: 'f:p80' }), w({ key: 'f:early', kind: 'early', usedPct: 82, runsOutAt: at(16, 40) }),
      w({ key: 's:p80', window: 'sevenDay' }),
    ], { notify, ack, enabled: true, seen: new Set(), now: 0 });
    expect(notify.mock.calls.map(c => c[1].key)).toEqual(['f:early', 's:p80']);
    expect(ack.mock.calls.map(c => c[0]).sort()).toEqual(['f:early', 'f:p80', 's:p80']);
  });
  it('a jump that could not be shown acknowledges nothing', () => {
    const ack = vi.fn();
    deliverWarnings([w({}), w({ key: 'fiveHour:1:p95', kind: 'p95', usedPct: 96 })], { notify: () => false, ack, enabled: true, seen: new Set(), now: 0 });
    expect(ack).not.toHaveBeenCalled();
  });
  it('already-shown or reset warnings do not compete for the window', () => {
    const notify = vi.fn(), ack = vi.fn();
    deliverWarnings([w({}), w({ key: 'old', kind: 'p95', shownAt: 5 }), w({ key: 'gone', kind: 'p95', resetsAt: 1000 })], { notify, ack, enabled: true, seen: new Set(), now: 2000 });
    expect(notify.mock.calls.map(c => c[1].key)).toEqual(['fiveHour:1:p80']);
    expect(ack.mock.calls.map(c => c[0])).toEqual(['fiveHour:1:p80']);
  });
  it('switched off: nothing is shown and nothing is acknowledged', () => {
    const notify = vi.fn(), ack = vi.fn();
    deliverWarnings([w({})], { notify, ack, enabled: false, seen: new Set(), now: 0 });
    expect(notify).not.toHaveBeenCalled();
    expect(ack).not.toHaveBeenCalled();
  });
});

describe('warningText: days and a used-up limit', () => {
  const dayAt = (days: number, h: number, m: number) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(h, m, 0, 0); return d.getTime(); };
  const wd = (t: number) => new Date(t).toLocaleDateString('en-GB', { weekday: 'short' });
  it('a weekly reset and run-out on other days carry the weekday (never a bare clock days away)', () => {
    const out = dayAt(2, 9, 44), reset = dayAt(6, 18, 0);
    const t = warningText(w({ window: 'sevenDay', kind: 'early', usedPct: 60, runsOutAt: out, resetsAt: reset }), Date.now());
    expect(t.title).toBe(`Weekly limit (all models) runs out ≈${wd(out)} 09:44, before the ${wd(reset)} 18:00 reset`);
    expect(t.body).toBe(`resets ${wd(reset)} 18:00 · Agent Monitor`);
  });
  it('100% is used up, not "almost out"', () => {
    expect(warningText(w({ kind: 'p95', usedPct: 100 }), Date.now()).title).toBe('5-hour session limit used up');
  });
});

describe('warningText rounding', () => {
  it('99.6% is "at 99%", not "used up"', () => {
    expect(warningText(w({ kind: 'p95', usedPct: 99.6 }), Date.now()).title).toBe('5-hour session limit at 99% — almost out');
  });
});
